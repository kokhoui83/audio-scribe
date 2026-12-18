// Use cases behind the web page — the TypeScript port of
// scribe/application/management.py. The web edition has no worker registry,
// no database and no output folders: the engine's own state is the worker
// state (QR-13), transcripts live on the job (IndexedDB) and are rendered on
// demand, and originals are kept where they were staged (plan, Out of scope).

import { Draft } from "../domain/draft.ts";
import { Job, JobOptions, JobStatus, RECORDING } from "../domain/job.ts";
import { render } from "../domain/rendering.ts";
import type { Clock, FileStore, JobRepository } from "./ports.ts";

export class JobNotFound extends Error {
  constructor() {
    super("no such job");
    this.name = "JobNotFound";
  }
}

export class TranscriptNotReady extends Error {
  constructor(job: Job) {
    super(`job is ${job.status}`);
    this.name = "TranscriptNotReady";
  }
}

export class OriginalMissing extends Error {
  constructor() {
    super("the original audio file is no longer available");
    this.name = "OriginalMissing";
  }
}

export class EmptyUpload extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmptyUpload";
  }
}

// The file is not something audio can be decoded from, by its extension: the
// web edition has no inbox watcher, so the intake filter (FR-03's rule) lives
// here. The server's list of audio extensions, as settings carries it.
const AUDIO_EXTENSIONS = new Set(
  "mp3,wav,m4a,m4b,aac,flac,ogg,oga,opus,wma,aiff,aif,amr,3gp,ac3,mka,weba,webm,mp4,mov,mkv,avi,m4v,wmv".split(","),
);

export class NotAudio extends Error {
  constructor(filename: string) {
    super(`the file is not audio: ${filename}`);
    this.name = "NotAudio";
  }
}

export interface TextSoFar {
  text: string;
  seconds: number; // how much of the recording this covers
}

export interface ServiceDeps {
  jobs: JobRepository;
  files: FileStore;
  clock: Clock;
  new_id: () => string;
  max_attempts: number;
}

// The per-job lock, the counterpart of the server's job lock held inside
// JobRepository.update. The web edition's stores are async and a transaction
// cannot span an await, so the lock lives here, in the service, and is held
// across the whole check → append → record sequence.
//
// It is re-entrant by owner identity: the service mints one token per call
// chain that first takes a lock (`#owner`) and remembers which jobs that chain
// holds (`#held_by_owner`). A nested call made by the same chain — a cleanup in
// a catch, say — re-enters on that token instead of waiting on itself; a call
// from a different chain waits for the holder to let go, so no two operations
// on a job ever run at once.
interface Lock {
  owner: object;
  depth: number;
  waiters: Array<() => void>;
}

export class JobService {
  #jobs: JobRepository;
  #files: FileStore;
  #clock: Clock;
  #new_id: () => string;
  #max_attempts: number;
  #owner: object | null = null; // the token of the chain currently holding the locks
  #locks = new Map<string, Lock>();

  constructor(deps: ServiceDeps) {
    this.#jobs = deps.jobs;
    this.#files = deps.files;
    this.#clock = deps.clock;
    this.#new_id = deps.new_id;
    this.#max_attempts = deps.max_attempts;
  }

  // Run `work` with `job_id`'s lock held. The chain's token is minted on its
  // first acquisition; a call made while that same chain already holds a lock
  // (a nested cleanup, say) re-enters on the token rather than waiting on
  // itself. A call from a different chain waits for the holder to let go.
  async #with_lock<T>(job_id: string, work: () => Promise<T>): Promise<T> {
    // Re-entrant only when the *same* chain already holds this job's lock: the
    // holder's token must be the one this call is running under.
    const holder = this.#owner;
    const lock = this.#locks.get(job_id);
    if (holder !== null && lock !== undefined && lock.owner === holder) {
      lock.depth += 1;
      try {
        return await work();
      } finally {
        this.#release(job_id, lock);
      }
    }
    // Held by another chain? Wait for it to let go, then re-check: it may have
    // changed hands while we waited.
    if (lock !== undefined && lock.depth > 0) {
      await new Promise<void>((resolve) => lock.waiters.push(resolve));
      return this.#with_lock(job_id, work);
    }
    const taken: Lock = { owner: holder ?? {}, depth: 1, waiters: [] };
    this.#owner = taken.owner;
    this.#locks.set(job_id, taken);
    try {
      return await work();
    } finally {
      this.#release(job_id, taken);
    }
  }

  #release(job_id: string, lock: Lock): void {
    lock.depth -= 1;
    if (lock.depth > 0) return;
    this.#locks.delete(job_id);
    if (this.#owner === lock.owner) this.#owner = null;
    const next = lock.waiters.shift();
    if (next) next();
  }

  async submit_upload(filename: string, content: Uint8Array, options?: JobOptions | null): Promise<Job> {
    const dot = filename.lastIndexOf(".");
    const extension = dot >= 0 ? filename.slice(dot + 1) : "";
    if (!AUDIO_EXTENSIONS.has(extension.toLowerCase())) throw new NotAudio(filename);
    return this.#queue(filename, content, "upload", options ?? null, true);
  }

  // A job for audio that is still to arrive, piece by piece. It is queued at
  // once, so that it is transcribed while it is recorded.
  async start_recording(filename: string, options?: JobOptions | null): Promise<Job> {
    return this.#queue(filename, new Uint8Array(0), RECORDING, options ?? null, false);
  }

  async #queue(
    filename: string,
    content: Uint8Array,
    source: string,
    options: JobOptions | null,
    audio_complete: boolean,
  ): Promise<Job> {
    const job_id = this.#new_id();
    const { stored_path, size } = await this.#files.stage_upload(job_id, filename, content);
    const job = Job.submit({
      job_id,
      filename: stored_path.split("/").pop()!,
      source,
      stored_path,
      size_bytes: size,
      now: this.#clock.now(),
      options: options ?? undefined,
      max_attempts: this.#max_attempts,
      audio_complete,
    });
    try {
      if (size === 0 && audio_complete) throw new EmptyUpload("the uploaded file is empty");
      await this.#jobs.add(job);
    } catch (error) {
      await this.#files.discard(job);
      throw error;
    }
    return job;
  }

  // Store the piece of a recording that belongs at `offset` bytes. Throws
  // OutOfSequence if audio before it is missing.
  //
  // The server stores the piece under the job's lock, in one step; the
  // browser's stores are async and a transaction cannot span an await, so the
  // whole check → append → record runs under the job's lock here. One page, one
  // user (QR-13): pieces arrive one at a time, so the steps cannot interleave.
  async add_audio(job_id: string, offset: number, content: Uint8Array): Promise<Job> {
    return this.#with_lock(job_id, async () => {
      // The job's state first, so a closed or cancelled recording is refused
      // before any bytes are stored.
      await this.#jobs.update(job_id, (job) => {
        job.expect_audio();
      });
      const size = await this.#files.append_audio((await this.#jobs.get(job_id))!.stored_path, offset, content);
      return this.#found(
        await this.#jobs.update(job_id, (job) => {
          job.expect_audio();
          job.receive_audio(this.#clock.now(), size);
        }),
      );
    });
  }

  // No more audio will come. A recording without any audio is dropped.
  async finish_recording(job_id: string): Promise<Job> {
    return this.#with_lock(job_id, async () => {
      try {
        return this.#found(
          await this.#jobs.update(job_id, (job) => {
            job.finish_recording(this.#clock.now());
            // Decided under the job's lock, before the end is saved: once saved,
            // a worker could pick the job up and leave a transcript of nothing.
            if (job.size_bytes === 0) throw new EmptyUpload("nothing was recorded");
          }),
        );
      } catch (error) {
        if (error instanceof EmptyUpload) await this.delete(job_id);
        throw error;
      }
    });
  }

  async text_so_far(job_id: string): Promise<TextSoFar> {
    const job = this.#found(await this.#jobs.get(job_id, true));
    const draft = job.draft ?? new Draft();
    return { text: draft.text, seconds: draft.position };
  }

  async list(options: { status?: JobStatus | null; limit?: number; offset?: number; archived?: boolean } = {}): Promise<Job[]> {
    return this.#jobs.list(options);
  }

  // Job id -> place in the queue, 1 being the job a worker takes next. Only
  // jobs that wait have one.
  async queue_positions(): Promise<Record<string, number>> {
    const positions: Record<string, number> = {};
    (await this.#jobs.waiting_ids()).forEach((job_id, index) => {
      positions[job_id] = index + 1;
    });
    return positions;
  }

  async get(job_id: string): Promise<Job> {
    return this.#found(await this.#jobs.get(job_id));
  }

  // Throws for an unknown format (render does) and while the job is not done.
  async transcript_text(job_id: string, fmt: string): Promise<string> {
    const job = this.#found(await this.#jobs.get(job_id, true));
    if (job.status !== JobStatus.DONE || job.transcript === null) throw new TranscriptNotReady(job);
    return render(job.transcript, fmt, job.speaker_names);
  }

  async retry(job_id: string): Promise<Job> {
    return this.#with_lock(job_id, async () => {
      const job = await this.get(job_id);
      if (!(await this.#files.exists(job.stored_path))) throw new OriginalMissing();
      return this.#found(await this.#jobs.update(job_id, (j) => j.retry(this.#clock.now())));
    });
  }

  async cancel(job_id: string): Promise<Job> {
    return this.#with_lock(job_id, async () => this.#found(await this.#jobs.update(job_id, (j) => j.cancel(this.#clock.now()))));
  }

  // Take a job that has ended out of the list; its files stay.
  async archive(job_id: string): Promise<Job> {
    return this.#with_lock(job_id, async () => this.#found(await this.#jobs.update(job_id, (j) => j.archive(this.#clock.now()))));
  }

  async restore(job_id: string): Promise<Job> {
    return this.#with_lock(job_id, async () => this.#found(await this.#jobs.update(job_id, (j) => j.restore())));
  }

  // Delete the job for good: its record, its audio and its transcripts.
  async delete(job_id: string): Promise<void> {
    await this.#with_lock(job_id, async () => {
      const job = this.#found(await this.#jobs.delete(job_id));
      await this.#files.erase(job);
    });
  }

  async rename_speakers(job_id: string, names: Record<string, string>): Promise<Job> {
    return this.#with_lock(job_id, async () => {
      await this.#jobs.update(job_id, (j) => j.rename_speakers(names));
      // The transcript is rendered on demand, so the new names apply at once;
      // there are no output files to rewrite.
      return this.#found(await this.#jobs.get(job_id, true));
    });
  }

  #found(job: Job | null): Job {
    if (job === null) throw new JobNotFound();
    return job;
  }
}
