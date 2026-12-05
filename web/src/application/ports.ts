// The interfaces the use cases need from the outside world — the TypeScript
// port of scribe/application/ports.py. Use cases depend only on these; the
// adapters implement them. Names mirror the Python (mapping table: the design
// document); instants are plain numbers (seconds since the epoch), the
// counterpart of Python's datetime, and the store ports are async because the
// browser's stores are.

import { Job, JobOptions, JobStatus } from "../domain/job.ts";
import { SpeakerTurn, Word } from "../domain/transcript.ts";

// Called with a fraction 0..1. May throw to abort the running step.
export type Progress = (fraction: number) => void;

export interface Clock {
  now(): number;
}

// The job store that doubles as the work queue.
export interface JobRepository {
  add(job: Job): Promise<void>;

  // `with_transcript` also loads the draft of a recording.
  get(job_id: string, with_transcript?: boolean): Promise<Job | null>;

  // Newest first, without transcripts and drafts. Archived jobs are only
  // listed when asked for, and then they are the only ones.
  list(options?: { status?: JobStatus | null; limit?: number; offset?: number; archived?: boolean }): Promise<Job[]>;

  ids(): Promise<Set<string>>;

  // Number of jobs per status (every status present); archived jobs are not counted.
  counts(): Promise<Record<string, number>>;

  // Ids of the jobs that wait for a worker, in the order workers will take
  // them. A recording that is still going on is not among them: it does not
  // occupy a worker.
  waiting_ids(): Promise<string[]>;

  // Atomically start the oldest runnable job. No two callers ever get the
  // same job.
  claim_next(worker_id: string, now: number): Promise<Job | null>;

  // Atomically load the job, apply `mutate` and save it. Returns null if the
  // job does not exist. If `mutate` throws, nothing is saved and the error
  // propagates.
  update(job_id: string, mutate: (job: Job) => void): Promise<Job | null>;

  delete(job_id: string): Promise<Job | null>;
}

// A piece of a recording does not follow on what is stored.
export class OutOfSequence extends Error {
  readonly expected: number;
  constructor(expected: number) {
    super(`audio is missing before this piece; the next piece must start at byte ${expected}`);
    this.expected = expected;
    this.name = "OutOfSequence";
  }
}

// The file is not something audio can be decoded from. Not worth retrying.
export class UnreadableAudio extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableAudio";
  }
}

// Decoded audio; opaque to the use cases apart from its length.
export interface Audio {
  readonly duration: number;
}

export interface Recognition {
  language: string | null;
  words: readonly Word[];
}

export interface AudioDecoder {
  // The audio from `start` seconds on; empty if the file is shorter than
  // that. A file that is still being written is decoded as far as it goes.
  // Throws UnreadableAudio.
  decode(stored_path: string, start?: number): Promise<Audio>;
}

export interface SpeechRecognizer {
  recognize(audio: Audio, language: string | null, progress: Progress): Promise<Recognition>;
}

export interface Diarizer {
  diarize(audio: Audio, options: JobOptions, progress: Progress): Promise<readonly SpeakerTurn[]>;
}

// Where the edition keeps its files: the browser's origin-private file
// system, or an in-memory map in the tests. The server's FileStore also
// writes output and archive folders and watches an inbox; the web edition
// has none of those (plan, Out of scope), so the port is what it needs.
export interface FileStore {
  // Save an upload; returns (stored path, size in bytes).
  stage_upload(job_id: string, filename: string, content: Uint8Array): Promise<{ stored_path: string; size: number }>;

  // Store a piece of a recording at `offset` bytes; returns the new size.
  // Storing the same piece again changes nothing. Throws OutOfSequence if
  // audio before `offset` is missing.
  append_audio(stored_path: string, offset: number, content: Uint8Array): Promise<number>;

  exists(stored_path: string): Promise<boolean>;

  // The bytes of a stored file, for the decoder and for downloading an
  // original.
  read(stored_path: string): Promise<Uint8Array>;

  // Remove whatever is still staged for the job.
  discard(job: Job): Promise<void>;

  // Remove everything the job has: its audio, wherever it is now. Missing
  // files are no error.
  erase(job: Job): Promise<void>;
}
