// Use case: take the next job from the queue and turn it into a transcript —
// the TypeScript port of scribe/application/processing.py. The web edition
// has one context and one worker (QR-13), so there are no leases, no
// heartbeats and no housekeeper; what remains is the domain's own rules:
// status, attempts with backoff, run_after, the draft, audio_complete.
//
// There are also no output folders: the transcript lives on the job (in
// IndexedDB) and is rendered on demand, and the original is kept where it was
// staged (plan, Out of scope).

import { Draft } from "../domain/draft.ts";
import { Job, JobStatus, NotOwner, RecordingPolicy, RetryPolicy } from "../domain/job.ts";
import { Transcript, build_transcript } from "../domain/transcript.ts";
import type { AudioDecoder, Clock, Diarizer, FileStore, JobRepository, Progress, SpeechRecognizer } from "./ports.ts";
import { UnreadableAudio } from "./ports.ts";

function iso_seconds(unix_seconds: number): string {
  return new Date(unix_seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/Z$/, "+00:00");
}

// The loaded speech models. `diarizer` is null when speaker identification is
// turned off.
export interface Engines {
  decoder: AudioDecoder;
  recognizer: SpeechRecognizer;
  diarizer: Diarizer | null;
  device: string;
  speech_model: string;
  speaker_model: string;
}

// Stop working on the current job: we were asked to stop, or lost it.
class Abandon extends Error {
  constructor() {
    super("abandoned");
    this.name = "Abandon";
  }
}

export interface ProcessorDeps {
  worker_id: string;
  jobs: JobRepository;
  files: FileStore;
  engines: Engines;
  clock: Clock;
  policy: RetryPolicy;
  default_language: string | null;
  recording?: RecordingPolicy | null;
}

export class JobProcessor {
  #deps: ProcessorDeps;
  #stop_requested = false;
  #current: string | null = null;
  #lost = false;
  // The renewal the progress callback fired, if any. The repository's update is
  // async and the callback is synchronous, so the failure cannot be raised where
  // it happens; it is tracked here and settled before the next step that needs
  // the lock, so a lost owner surfaces before the result is used.
  #pending: Promise<void> | null = null;

  constructor(deps: ProcessorDeps) {
    this.#deps = deps;
  }

  get recording(): RecordingPolicy {
    return this.#deps.recording ?? new RecordingPolicy();
  }

  // Give the current job back to the queue at the next opportunity.
  request_stop(): void {
    this.#stop_requested = true;
  }

  // Process one job, or make one pass over a recording that is still going on.
  // Returns the job in its new state, or null if the queue had nothing to do.
  async process_next(): Promise<Job | null> {
    const job = await this.#deps.jobs.claim_next(this.#deps.worker_id, this.#deps.clock.now());
    if (job === null) return null;
    this.#current = job.id;
    this.#lost = false;
    try {
      const transcript = await this.#transcribe(job);
      if (transcript !== null) {
        await this.#enter(job, "writing", 0.97);
        await this.#finish(job, transcript);
      }
    } catch (error) {
      if (error instanceof Abandon) {
        await this.#abandon(job);
      } else if (error instanceof NotOwner) {
        // No longer ours; result discarded.
      } else if (error instanceof UnreadableAudio) {
        await this.#fail(job, String(error.message ?? error), false);
      } else {
        // The job's error says what; the console keeps the cause, as the server's worker log does (QR-14).
        console.error("scribe:", `job ${job.id}: attempt failed`, error);
        await this.#fail(job, error instanceof Error ? error.message : String(error), true);
      }
    } finally {
      this.#current = null;
    }
    return this.#deps.jobs.get(job.id);
  }

  // --------------------------------------------------------------- steps

  // The transcript, or null after a pass over a recording that is still going
  // on: the job is then back in the queue.
  //
  // A recording is transcribed from where its draft ends. For any other file
  // the draft is empty and this is one pass over all of it.
  async #transcribe(job: Job): Promise<Transcript | null> {
    const diarizer = job.options.diarize !== false ? this.#deps.engines.diarizer : null;
    const recognition_share = diarizer ? 0.6 : 0.9;

    await this.#enter(job, "decoding", 0.0);
    let draft = new Draft();
    if (job.is_recording) {
      job = await this.#close_if_abandoned(job);
      draft = await this.#draft(job);
    }
    const final = job.audio_complete;
    let unheard;
    try {
      unheard = await this.#deps.engines.decoder.decode(job.stored_path, draft.position);
    } catch (error) {
      if (error instanceof UnreadableAudio && final) throw error;
      if (error instanceof UnreadableAudio) {
        // Too little has arrived to be decoded; look again later.
        await this.#pause(job, draft, draft.position);
        return null;
      }
      throw error;
    }

    await this.#enter(job, "transcribing", 0.05);
    let heard: readonly import("../domain/transcript.ts").Word[] = [];
    let language: string | null = null;
    if (unheard.duration > 0) {
      const recognition = await this.#deps.engines.recognizer.recognize(
        unheard,
        job.options.language || this.#deps.default_language || draft.language,
        this.#progress(job, 0.05, 0.05 + recognition_share),
      );
      heard = recognition.words;
      language = recognition.language;
    }
    const whole = draft.position + unheard.duration;
    draft = draft.extended(heard, {
      seconds: unheard.duration,
      language,
      final,
      margin: this.recording.margin_seconds,
    });
    if (!final) {
      await this.#pause(job, draft, whole);
      return null;
    }

    let turns = null;
    if (diarizer && draft.words.length) {
      await this.#enter(job, "identifying speakers", 0.05 + recognition_share);
      // Speakers are told apart by comparing all of the recording.
      const audio = unheard.duration === whole ? unheard : await this.#deps.engines.decoder.decode(job.stored_path);
      turns = await diarizer.diarize(audio, job.options, this.#progress(job, 0.05 + recognition_share, 0.95));
    }

    return build_transcript(draft.words, turns, {
      file: job.filename,
      language: draft.language,
      duration: whole,
      created: iso_seconds(this.#deps.clock.now()),
    });
  }

  async #draft(job: Job): Promise<Draft> {
    const stored = await this.#deps.jobs.get(job.id, true);
    return stored?.draft ?? new Draft();
  }

  // End a recording whose source has gone quiet (say, a closed browser tab),
  // so that what did arrive is transcribed.
  async #close_if_abandoned(job: Job): Promise<Job> {
    const now = this.#deps.clock.now();
    const idle = this.recording.idle_seconds;
    if (!job.audio_stalled(now, idle)) return job;
    return this.#update(job.id, (current) => {
      // Checked again under the lock: audio may just have arrived.
      if (current.audio_stalled(now, idle)) current.finish_recording(now);
    });
  }

  async #pause(job: Job, draft: Draft, heard: number): Promise<void> {
    const now = this.#deps.clock.now();
    const resume_at = now + this.recording.pass_seconds;
    this.#check();
    await this.#update(job.id, (current) => {
      current.checkpoint(this.#deps.worker_id, draft, heard);
      current.pause(this.#deps.worker_id, now, resume_at);
    });
  }

  async #finish(job: Job, transcript: Transcript): Promise<void> {
    // The transcript lives on the job; the formats are rendered on demand.
    await this.#update(job.id, (current) =>
      current.complete(this.#deps.worker_id, this.#deps.clock.now(), {
        outputs: [],
        stored_path: current.stored_path,
        duration_s: transcript.duration,
        language: transcript.language,
        num_speakers: transcript.speakers.length,
        transcript,
      }),
    );
  }

  async #abandon(job: Job): Promise<void> {
    if (this.#lost) return; // cancelled or taken over; stopping
    try {
      await this.#update(job.id, (current) => current.release(this.#deps.worker_id, this.#deps.clock.now()));
    } catch (error) {
      if (!(error instanceof NotOwner)) throw error;
    }
  }

  async #fail(job: Job, error: string, retryable: boolean): Promise<void> {
    let failed: Job;
    try {
      failed = await this.#update(job.id, (current) =>
        current.fail(this.#deps.worker_id, this.#deps.clock.now(), error, retryable, this.#deps.policy),
      );
    } catch (updateError) {
      if (updateError instanceof NotOwner) return;
      throw updateError;
    }
    if (failed.status === JobStatus.FAILED) {
      // The original stays where it is: the web edition has no failed folder;
      // the job's error says why (FR-79's rule, as on the server).
    }
  }

  // --------------------------------------------------------------- lease

  // Start a new stage; always confirms we still hold the job.
  async #enter(job: Job, stage: string, progress: number): Promise<void> {
    this.#check();
    try {
      await this.#update(job.id, (current) =>
        current.renew(this.#deps.worker_id, this.#deps.clock.now(), stage, progress),
      );
    } catch (error) {
      if (error instanceof NotOwner) {
        this.#lost = true;
        throw new Abandon();
      }
      throw error;
    }
  }

  #progress(job: Job, low: number, high: number): Progress {
    return (fraction: number) => {
      this.#check();
      // The recogniser calls this synchronously, so the renewal cannot be
      // awaited here. It is tracked and settled before the next step that needs
      // the lock, so a lost owner surfaces before the result is used.
      this.#pending = this.#deps.jobs
        .update(job.id, (current) =>
          current.renew(this.#deps.worker_id, this.#deps.clock.now(), null, low + (high - low) * Math.min(Math.max(fraction, 0.0), 1.0)),
        )
        .then(
          () => {},
          (error: unknown) => {
            if (error instanceof NotOwner) this.#lost = true;
          },
        );
    };
  }

  // Settle the renewal the progress callback fired, then confirm we still hold
  // the job. Called before any step that needs the lock, so a renewal that failed
  // surfaces here rather than being swallowed.
  async #settle(): Promise<void> {
    if (this.#pending) {
      await this.#pending;
      this.#pending = null;
    }
    this.#check();
  }

  #check(): void {
    if (this.#stop_requested || this.#lost) throw new Abandon();
  }

  async #update(job_id: string, mutate: (job: Job) => void): Promise<Job> {
    await this.#settle();
    const job = await this.#deps.jobs.update(job_id, mutate);
    if (job === null) throw new NotOwner(`job ${job_id} no longer exists`);
    return job;
  }
}
