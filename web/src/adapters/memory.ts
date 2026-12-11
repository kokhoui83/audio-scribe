// The in-memory job store — the TypeScript counterpart of
// scribe/adapters/memory.py. Used by the test suite (it passes the same
// contract tests as the IndexedDB adapter) and as the queue of the web
// edition's tests; nothing survives a reload.

import { Job, JobStatus } from "../domain/job.ts";
import type { JobFields } from "../domain/job.ts";
import type { JobRepository } from "../application/ports.ts";
import { OutOfSequence } from "../application/ports.ts";
import type { FileStore } from "../application/ports.ts";

// A copy of a job with its own mutable containers, the counterpart of the
// server's copy.deepcopy. The immutable value objects (options, transcript,
// draft) are shared: nothing mutates them in place.
const copy = (job: Job, with_transcript: boolean): Job => {
  const fields: JobFields = {
    id: job.id,
    filename: job.filename,
    source: job.source,
    stored_path: job.stored_path,
    size_bytes: job.size_bytes,
    created_at: job.created_at,
    run_after: job.run_after,
    rel_dir: job.rel_dir,
    options: job.options,
    max_attempts: job.max_attempts,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    attempts: job.attempts,
    locked_by: job.locked_by,
    heartbeat_at: job.heartbeat_at,
    error: job.error,
    speaker_names: { ...job.speaker_names },
    outputs: [...job.outputs],
    duration_s: job.duration_s,
    language: job.language,
    num_speakers: job.num_speakers,
    started_at: job.started_at,
    finished_at: job.finished_at,
    audio_complete: job.audio_complete,
    audio_at: job.audio_at,
    archived_at: job.archived_at,
    transcript: with_transcript ? job.transcript : null,
    draft: with_transcript ? job.draft : null,
  };
  return new Job(fields);
};

const by_created = (a: Job, b: Job): number => (a.created_at - b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export class InMemoryJobRepository implements JobRepository {
  #jobs = new Map<string, Job>();

  async add(job: Job): Promise<void> {
    if (this.#jobs.has(job.id)) throw new Error(`job ${job.id} already exists`);
    this.#jobs.set(job.id, copy(job, true));
  }

  async get(job_id: string, with_transcript = false): Promise<Job | null> {
    const job = this.#jobs.get(job_id);
    return job ? copy(job, with_transcript) : null;
  }

  async list(options: { status?: JobStatus | null; limit?: number; offset?: number; archived?: boolean } = {}): Promise<Job[]> {
    const { status = null, limit = 100, offset = 0, archived = false } = options;
    const jobs = [...this.#jobs.values()]
      .sort((a, b) => by_created(b, a)) // newest first
      .filter((job) => (job.archived_at !== null) === archived)
      .filter((job) => status === null || job.status === status);
    return jobs.slice(offset, offset + limit).map((job) => copy(job, false));
  }

  async ids(): Promise<Set<string>> {
    return new Set(this.#jobs.keys());
  }

  async counts(): Promise<Record<string, number>> {
    const result: Record<string, number> = {};
    for (const status of Object.values(JobStatus)) result[status] = 0;
    for (const job of this.#jobs.values()) {
      if (job.archived_at === null) result[job.status] += 1;
    }
    return result;
  }

  async waiting_ids(): Promise<string[]> {
    const waiting = [...this.#jobs.values()].filter((job) => job.status === JobStatus.QUEUED && job.audio_complete);
    return waiting.sort(by_created).map((job) => job.id);
  }

  async claim_next(worker_id: string, now: number): Promise<Job | null> {
    const runnable = [...this.#jobs.values()].filter((job) => job.is_runnable(now));
    if (!runnable.length) return null;
    const job = runnable.sort(by_created)[0];
    job.start(worker_id, now);
    return copy(job, false);
  }

  async update(job_id: string, mutate: (job: Job) => void): Promise<Job | null> {
    const stored = this.#jobs.get(job_id);
    if (!stored) return null;
    const job = copy(stored, false);
    mutate(job);
    // A mutation that does not touch the transcript or the draft leaves the
    // stored ones alone (the server's rule, to the letter).
    const saved = copy(job, true);
    if (saved.transcript === null) saved.transcript = stored.transcript;
    if (saved.draft === null) saved.draft = stored.draft;
    this.#jobs.set(job_id, saved);
    return job;
  }

  async delete(job_id: string): Promise<Job | null> {
    const job = this.#jobs.get(job_id);
    if (!job) return null;
    this.#jobs.delete(job_id);
    return copy(job, false);
  }
}

// The in-memory file store: the web edition's OPFS store, in memory. Used by
// the test suite and as the fallback where a browser has no OPFS. Semantics
// mirror scribe/adapters/filesystem.py for the parts the web edition uses.
export class InMemoryFileStore implements FileStore {
  #files = new Map<string, Uint8Array>();

  async stage_upload(job_id: string, filename: string, content: Uint8Array): Promise<{ stored_path: string; size: number }> {
    const stored_path = `.work/${job_id}/${filename}`;
    this.#files.set(stored_path, content.slice());
    return { stored_path, size: content.length };
  }

  async append_audio(stored_path: string, offset: number, content: Uint8Array): Promise<number> {
    const current = this.#files.get(stored_path);
    const size = current ? current.length : 0;
    if (offset > size) throw new OutOfSequence(size);
    // Writing at the stated offset, rather than at the end, is what makes a
    // piece that is sent twice harmless.
    const next = new Uint8Array(Math.max(size, offset + content.length));
    if (current) next.set(current, 0);
    next.set(content, offset);
    this.#files.set(stored_path, next);
    return next.length;
  }

  async exists(stored_path: string): Promise<boolean> {
    return this.#files.has(stored_path);
  }

  async read(stored_path: string): Promise<Uint8Array> {
    const content = this.#files.get(stored_path);
    if (!content) throw new Error(`${stored_path} does not exist`);
    return content.slice();
  }

  async discard(job: Job): Promise<void> {
    for (const path of [...this.#files.keys()]) {
      if (path.startsWith(`.work/${job.id}/`)) this.#files.delete(path);
    }
  }

  async erase(job: Job): Promise<void> {
    for (const path of [job.stored_path, ...job.outputs]) this.#files.delete(path);
    await this.discard(job);
  }
}
