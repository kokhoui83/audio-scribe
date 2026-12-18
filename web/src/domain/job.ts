// The Job entity: one audio file on its way to a transcript — the TypeScript
// port of scribe/domain/job.py. All rules about what may happen to a job, and
// when, live here. Persistence adapters only load a job, call one of these
// methods, and save it again.
//
// Instants are plain numbers: seconds since the epoch (the counterpart of
// Python's timezone-aware datetime; the domain only adds and compares them).

import { Draft } from "./draft.ts";
import { Transcript } from "./transcript.ts";

export const RECORDING = "recording"; // the `source` of a job whose audio is recorded live

export const JobStatus = {
  QUEUED: "queued",
  PROCESSING: "processing",
  DONE: "done",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

export class JobError extends Error {}

// The job is not in a state that allows the requested action.
export class InvalidTransition extends JobError {}

// The worker no longer holds this job (cancelled, deleted or re-queued).
export class NotOwner extends JobError {}

export class RetryPolicy {
  readonly max_attempts: number;
  readonly backoff_seconds: number;

  constructor(max_attempts = 3, backoff_seconds = 30.0) {
    this.max_attempts = max_attempts;
    this.backoff_seconds = backoff_seconds;
  }

  // Wait before the retry that follows failed attempt number `attempt`.
  delay(attempt: number): number {
    return this.backoff_seconds * 2 ** Math.max(attempt - 1, 0);
  }
}

// How a recording that is still going on is handled.
export class RecordingPolicy {
  // Wait between two passes over the same recording.
  readonly pass_seconds: number;
  // A recording that received no audio for this long is taken to have ended.
  readonly idle_seconds: number;
  // The newest audio whose words are not kept yet (see Draft).
  readonly margin_seconds: number;

  constructor(pass_seconds = 30.0, idle_seconds = 120.0, margin_seconds = 5.0) {
    this.pass_seconds = pass_seconds;
    this.idle_seconds = idle_seconds;
    this.margin_seconds = margin_seconds;
  }
}

// Per-file wishes. `null` means "use the system default".
export class JobOptions {
  readonly language: string | null;
  readonly diarize: boolean | null;
  readonly num_speakers: number | null;
  readonly min_speakers: number | null;
  readonly max_speakers: number | null;

  constructor(options: {
    language?: string | null;
    diarize?: boolean | null;
    num_speakers?: number | null;
    min_speakers?: number | null;
    max_speakers?: number | null;
  } = {}) {
    this.language = options.language ?? null;
    this.diarize = options.diarize ?? null;
    this.num_speakers = options.num_speakers ?? null;
    this.min_speakers = options.min_speakers ?? null;
    this.max_speakers = options.max_speakers ?? null;
  }

  to_dict(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this)) {
      if (value !== null && value !== undefined) out[key] = value;
    }
    return out;
  }

  static from_dict(data: Record<string, unknown> | null | undefined): JobOptions {
    const dict = data ?? {};
    const pick = (key: string) => (dict[key] === null || dict[key] === undefined ? undefined : (dict[key] as never));
    return new JobOptions({
      language: pick("language") as string | null | undefined,
      diarize: pick("diarize") as boolean | null | undefined,
      num_speakers: pick("num_speakers") as number | null | undefined,
      min_speakers: pick("min_speakers") as number | null | undefined,
      max_speakers: pick("max_speakers") as number | null | undefined,
    });
  }
}

export interface SubmitOptions {
  job_id: string;
  filename: string;
  source: string; // "folder", "upload" or RECORDING
  stored_path: string; // relative to the data folder
  size_bytes: number;
  now: number;
  rel_dir?: string;
  options?: JobOptions | null;
  max_attempts?: number;
  audio_complete?: boolean;
}

// The fields of a Job, as the dataclass constructor takes them: the identity
// and intake fields are required, everything else has its Python default.
export interface JobFields {
  id: string;
  filename: string;
  source: string;
  stored_path: string;
  size_bytes: number;
  created_at: number;
  run_after: number;
  rel_dir?: string;
  options?: JobOptions;
  max_attempts?: number;
  status?: JobStatus;
  stage?: string | null;
  progress?: number;
  attempts?: number;
  locked_by?: string | null;
  heartbeat_at?: number | null;
  error?: string | null;
  speaker_names?: Record<string, string>;
  outputs?: string[];
  duration_s?: number | null;
  language?: string | null;
  num_speakers?: number | null;
  started_at?: number | null;
  finished_at?: number | null;
  audio_complete?: boolean;
  audio_at?: number | null;
  archived_at?: number | null;
  transcript?: Transcript | null;
  draft?: Draft | null;
}

export class Job {
  id: string;
  filename: string;
  source: string;
  stored_path: string;
  size_bytes: number;
  created_at: number;
  run_after: number;
  rel_dir: string;
  options: JobOptions;
  max_attempts: number;
  status: JobStatus;
  stage: string | null;
  progress: number;
  attempts: number;
  locked_by: string | null;
  heartbeat_at: number | null;
  error: string | null;
  speaker_names: Record<string, string>;
  outputs: string[];
  duration_s: number | null;
  language: string | null;
  num_speakers: number | null;
  started_at: number | null;
  finished_at: number | null;
  // False while a recording is still going on: more audio will arrive.
  audio_complete: boolean;
  audio_at: number | null; // when audio last arrived
  // Set while the job is in the archive: out of the list, with its files kept.
  archived_at: number | null;
  // Only loaded when asked for; null in listings.
  transcript: Transcript | null;
  // What has been transcribed of a recording so far. Loaded like the
  // transcript; null also means "leave what is stored as it is".
  draft: Draft | null;

  constructor(fields: JobFields) {
    this.id = fields.id;
    this.filename = fields.filename;
    this.source = fields.source;
    this.stored_path = fields.stored_path;
    this.size_bytes = fields.size_bytes;
    this.created_at = fields.created_at;
    this.run_after = fields.run_after;
    this.rel_dir = fields.rel_dir ?? "";
    this.options = fields.options ?? new JobOptions();
    this.max_attempts = fields.max_attempts ?? 3;
    this.status = fields.status ?? JobStatus.QUEUED;
    this.stage = fields.stage ?? null;
    this.progress = fields.progress ?? 0.0;
    this.attempts = fields.attempts ?? 0;
    this.locked_by = fields.locked_by ?? null;
    this.heartbeat_at = fields.heartbeat_at ?? null;
    this.error = fields.error ?? null;
    this.speaker_names = fields.speaker_names ?? {};
    this.outputs = fields.outputs ?? [];
    this.duration_s = fields.duration_s ?? null;
    this.language = fields.language ?? null;
    this.num_speakers = fields.num_speakers ?? null;
    this.started_at = fields.started_at ?? null;
    this.finished_at = fields.finished_at ?? null;
    this.audio_complete = fields.audio_complete ?? true;
    this.audio_at = fields.audio_at ?? null;
    this.archived_at = fields.archived_at ?? null;
    this.transcript = fields.transcript ?? null;
    this.draft = fields.draft ?? null;
  }

  static submit(options: SubmitOptions): Job {
    const audio_complete = options.audio_complete ?? true;
    return new Job({
      id: options.job_id,
      filename: options.filename,
      source: options.source,
      stored_path: options.stored_path,
      size_bytes: options.size_bytes,
      created_at: options.now,
      run_after: options.now,
      rel_dir: options.rel_dir,
      options: options.options ?? undefined,
      max_attempts: options.max_attempts,
      audio_complete,
      audio_at: audio_complete ? null : options.now,
    });
  }

  // ------------------------------------------------------------ queries

  // Recorded live, whether or not the recording is still going on.
  get is_recording(): boolean {
    return this.source === RECORDING;
  }

  // A recording that is still going on: more audio may arrive. One that
  // failed or was cancelled before it ended is not.
  get is_live(): boolean {
    return !this.audio_complete && (this.status === JobStatus.QUEUED || this.status === JobStatus.PROCESSING);
  }

  // More audio is expected, but none has arrived for too long.
  audio_stalled(now: number, idle: number): boolean {
    return !this.audio_complete && this.audio_at !== null && now - this.audio_at > idle;
  }

  is_runnable(now: number): boolean {
    return this.status === JobStatus.QUEUED && this.run_after <= now;
  }

  lease_expired(now: number, lease: number): boolean {
    return this.status === JobStatus.PROCESSING && this.heartbeat_at !== null && now - this.heartbeat_at > lease;
  }

  is_owned_by(worker_id: string): boolean {
    return this.status === JobStatus.PROCESSING && this.locked_by === worker_id;
  }

  // ------------------------------------------------------- worker actions

  start(worker_id: string, now: number): void {
    this._require([JobStatus.QUEUED], "start");
    this.status = JobStatus.PROCESSING;
    this.locked_by = worker_id;
    this.heartbeat_at = this.started_at = now;
    this.finished_at = null;
    this.attempts += 1;
    this.stage = "starting";
    this.progress = 0.0;
    this.error = null;
  }

  renew(worker_id: string, now: number, stage?: string | null, progress?: number | null): void {
    this._require_owner(worker_id);
    this.heartbeat_at = now;
    if (stage !== null && stage !== undefined) this.stage = stage;
    if (progress !== null && progress !== undefined) this.progress = Math.min(Math.max(progress, 0.0), 1.0);
  }

  complete(
    worker_id: string,
    now: number,
    completion: {
      outputs: string[];
      stored_path: string;
      duration_s: number | null;
      language: string | null;
      num_speakers: number;
      transcript?: Transcript | null;
    },
  ): void {
    this._require_owner(worker_id);
    this.status = JobStatus.DONE;
    this.outputs = [...completion.outputs];
    this.stored_path = completion.stored_path;
    this.duration_s = completion.duration_s;
    this.language = completion.language;
    this.num_speakers = completion.num_speakers;
    this.transcript = completion.transcript ?? null;
    if (this.is_recording) this.draft = new Draft();
    this.error = null;
    this.progress = 1.0;
    this._close(now);
  }

  fail(worker_id: string, now: number, error: string, retryable: boolean, policy: RetryPolicy): void {
    this._require_owner(worker_id);
    this.error = error;
    if (retryable && this.attempts < this.max_attempts) {
      this._requeue(now + policy.delay(this.attempts));
    } else {
      this.status = JobStatus.FAILED;
      this._close(now);
    }
  }

  // Hand the job back untouched; the attempt does not count.
  release(worker_id: string, now: number): void {
    this._require_owner(worker_id);
    this.attempts = Math.max(this.attempts - 1, 0);
    this._requeue(now);
  }

  // Save what a pass over a recording has transcribed.
  checkpoint(worker_id: string, draft: Draft, duration_s: number): void {
    this._require_owner(worker_id);
    this.draft = draft;
    this.duration_s = duration_s;
  }

  // Hand a recording back until more audio has arrived. Like a release, this
  // is not an attempt: waiting for audio is not a failure.
  pause(worker_id: string, now: number, resume_at: number): void {
    this._require_owner(worker_id);
    this.attempts = Math.max(this.attempts - 1, 0);
    this._requeue(this.audio_complete ? now : resume_at);
  }

  // ---------------------------------------------------- recording actions

  // More of the recording has been stored; it is now `size_bytes` long.
  receive_audio(now: number, size_bytes: number): void {
    this.expect_audio();
    this.size_bytes = size_bytes;
    this.audio_at = now;
  }

  expect_audio(): void {
    if (this.audio_complete) throw new InvalidTransition("this recording has ended and accepts no more audio");
    this._require([JobStatus.QUEUED, JobStatus.PROCESSING], "add audio to");
  }

  finish_recording(now: number): void {
    if (this.audio_complete) throw new InvalidTransition("this recording has already ended");
    this.audio_complete = true;
    if (this.status === JobStatus.QUEUED) {
      this.run_after = Math.min(this.run_after, now); // no need to wait for more audio
    }
  }

  // ------------------------------------------------------ system actions

  expire_lease(now: number): void {
    this._require([JobStatus.PROCESSING], "expire the lease of");
    this.error =
      `The worker stopped responding while processing this file (attempt ${this.attempts} of ${this.max_attempts}).`;
    if (this.attempts < this.max_attempts) {
      this._requeue(now);
    } else {
      this.status = JobStatus.FAILED;
      this._close(now);
    }
  }

  // ---------------------------------------------------- operator actions

  cancel(now: number): void {
    this._require([JobStatus.QUEUED, JobStatus.PROCESSING], "cancel");
    this.status = JobStatus.CANCELLED;
    this._close(now);
  }

  retry(now: number): void {
    this._require([JobStatus.FAILED, JobStatus.CANCELLED, JobStatus.DONE], "retry");
    if (this.archived_at !== null) throw new InvalidTransition("cannot run an archived job again; put it back first");
    this.attempts = 0;
    this.error = null;
    this.finished_at = null;
    if (this.is_recording) {
      // Whatever was recorded is the recording; transcribe it afresh.
      this.audio_complete = true;
      this.draft = new Draft();
    }
    this._requeue(now);
  }

  // Take a job that has ended out of the list. Nothing is deleted.
  archive(now: number): void {
    this._require([JobStatus.DONE, JobStatus.FAILED, JobStatus.CANCELLED], "archive");
    if (this.archived_at === null) this.archived_at = now;
  }

  restore(): void {
    this.archived_at = null;
  }

  // The original file was moved (archived, or set aside as failed).
  relocate(stored_path: string): void {
    this.stored_path = stored_path;
  }

  rename_speakers(names: Record<string, string>): void {
    const clean: Record<string, string> = {};
    for (const [label, name] of Object.entries(names)) {
      if (name && name.trim()) clean[label] = name.trim();
    }
    this.speaker_names = clean;
  }

  // ------------------------------------------------------------ helpers

  private _requeue(run_after: number): void {
    this.status = JobStatus.QUEUED;
    this.run_after = run_after;
    this.locked_by = null;
    this.stage = null;
    this.progress = 0.0;
  }

  private _close(now: number): void {
    this.locked_by = null;
    this.stage = null;
    this.finished_at = now;
  }

  private _require(allowed: readonly JobStatus[], action: string): void {
    if (!allowed.includes(this.status)) {
      throw new InvalidTransition(`cannot ${action} a job that is ${this.status}`);
    }
  }

  private _require_owner(worker_id: string): void {
    if (!this.is_owned_by(worker_id)) {
      throw new NotOwner(`job ${this.id} is not held by ${worker_id}`);
    }
  }
}
