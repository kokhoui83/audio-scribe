// The IndexedDB job store — the web edition's durable queue (plan, decision
// 5): one context, one worker, written at every transition. Jobs are stored
// as plain records; the repository rehydrates domain objects on the way out,
// so the store never holds a Job's behaviour, only its data.
//
// The reload rule (FR-76) lives here: a store opened by a new page finds the
// jobs the previous page was processing and hands them back to the queue
// without using an attempt — the server's "worker stopped" rule (FR-36) in
// the form a tab gives it.
//
// IndexedDB transactions commit as soon as no request is pending, and an
// exception thrown inside a request callback never reaches the caller's
// promise; so every method runs inside one transaction, issues its requests
// from callbacks (never across an await), and reports a domain refusal by
// aborting the transaction and rejecting with the error.

import { Job, JobOptions, JobStatus } from "../domain/job.ts";
import type { JobFields } from "../domain/job.ts";
import { Draft } from "../domain/draft.ts";
import { Transcript } from "../domain/transcript.ts";
import type { Clock, JobRepository } from "../application/ports.ts";

const SYSTEM_CLOCK: Clock = { now: () => Date.now() / 1000 };

// A job as the store holds it: plain data, no behaviour.
interface JobRecord {
  id: string;
  filename: string;
  source: string;
  stored_path: string;
  size_bytes: number;
  created_at: number;
  run_after: number;
  rel_dir: string;
  options: Record<string, unknown>;
  max_attempts: number;
  status: string;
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
  audio_complete: boolean;
  audio_at: number | null;
  archived_at: number | null;
  transcript: Record<string, unknown> | null;
  draft: Record<string, unknown> | null;
}

const to_record = (job: Job): JobRecord => ({
  id: job.id,
  filename: job.filename,
  source: job.source,
  stored_path: job.stored_path,
  size_bytes: job.size_bytes,
  created_at: job.created_at,
  run_after: job.run_after,
  rel_dir: job.rel_dir,
  options: job.options.to_dict(),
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
  transcript: job.transcript ? job.transcript.to_dict() : null,
  draft: job.draft ? job.draft.to_dict() : null,
});

const to_job = (record: JobRecord, with_transcript: boolean): Job => {
  const fields: JobFields = {
    id: record.id,
    filename: record.filename,
    source: record.source,
    stored_path: record.stored_path,
    size_bytes: record.size_bytes,
    created_at: record.created_at,
    run_after: record.run_after,
    rel_dir: record.rel_dir,
    options: JobOptions.from_dict(record.options),
    max_attempts: record.max_attempts,
    status: record.status as JobStatus,
    stage: record.stage,
    progress: record.progress,
    attempts: record.attempts,
    locked_by: record.locked_by,
    heartbeat_at: record.heartbeat_at,
    error: record.error,
    speaker_names: { ...record.speaker_names },
    outputs: [...record.outputs],
    duration_s: record.duration_s,
    language: record.language,
    num_speakers: record.num_speakers,
    started_at: record.started_at,
    finished_at: record.finished_at,
    audio_complete: record.audio_complete,
    audio_at: record.audio_at,
    archived_at: record.archived_at,
    transcript: with_transcript && record.transcript ? Transcript.from_dict(record.transcript) : null,
    draft: with_transcript && record.draft ? Draft.from_dict(record.draft) : null,
  };
  return new Job(fields);
};

const by_created = (a: Job, b: Job): number =>
  a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// One transaction per operation. `run` works inside it; when it throws — a
// domain rule refusing a mutation, a duplicate add — `fail` aborts the
// transaction and the error reaches the caller.
const with_store = <T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, fail: (error: unknown) => void) => T,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let result: T;
    let failure: unknown = null;
    const transaction = db.transaction("jobs", mode);
    transaction.oncomplete = () => (failure ? reject(failure) : resolve(result));
    transaction.onerror = () => reject(failure ?? transaction.error);
    transaction.onabort = () => reject(failure ?? transaction.error);
    try {
      result = run(transaction.objectStore("jobs"), (error) => {
        failure = error;
        transaction.abort();
      });
    } catch (error) {
      failure = error;
      transaction.abort();
    }
  });

export class IndexedDbJobRepository implements JobRepository {
  #clock: Clock;
  #db: Promise<IDBDatabase>;

  constructor(clock: Clock = SYSTEM_CLOCK, name = "audio-scribe-jobs") {
    this.#clock = clock;
    this.#db = new Promise((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains("jobs")) db.createObjectStore("jobs", { keyPath: "id" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }

  // The store a new page opens: jobs the previous page was processing go back
  // to the queue without using an attempt (FR-76).
  async open(): Promise<void> {
    const db = await this.#db;
    const now = this.#clock.now();
    await with_store(db, "readwrite", (store, fail) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const released: JobRecord[] = [];
        for (const record of request.result as JobRecord[]) {
          if (record.status !== JobStatus.PROCESSING) continue;
          const job = to_job(record, false);
          try {
            // The job's own locked_by names the worker that stopped: the
            // hand-back is that worker's release, so the attempt does not count.
            job.release(job.locked_by ?? "", now);
          } catch (error) {
            fail(error);
            return;
          }
          // Releasing a job does not touch its transcript or the draft, so the
          // stored ones are left alone (the server's rule, to the letter) —
          // otherwise the hand-back would erase them with the nulls of the
          // unloaded record.
          if (job.transcript === null && record.transcript) job.transcript = Transcript.from_dict(record.transcript);
          if (job.draft === null && record.draft) job.draft = Draft.from_dict(record.draft);
          released.push(to_record(job));
        }
        for (const record of released) store.put(record);
      };
    });
  }

  async add(job: Job): Promise<void> {
    const db = await this.#db;
    await with_store(db, "readwrite", (store, fail) => {
      const count = store.count(job.id);
      count.onsuccess = () => {
        if ((count.result as number) > 0) {
          fail(new Error(`job ${job.id} already exists`));
          return;
        }
        store.put(to_record(job));
      };
    });
  }

  async get(job_id: string, with_transcript = false): Promise<Job | null> {
    const db = await this.#db;
    let record: JobRecord | undefined;
    await with_store(db, "readonly", (store) => {
      const request = store.get(job_id);
      request.onsuccess = () => {
        record = request.result as JobRecord | undefined;
      };
    });
    return record ? to_job(record, with_transcript) : null;
  }

  async list(options: { status?: JobStatus | null; limit?: number; offset?: number; archived?: boolean } = {}): Promise<Job[]> {
    const { status = null, limit = 100, offset = 0, archived = false } = options;
    const db = await this.#db;
    const records = await with_store(db, "readonly", (store) => {
      const found: JobRecord[] = [];
      const request = store.getAll();
      request.onsuccess = () => found.push(...(request.result as JobRecord[]));
      return found;
    });
    return records
      .map((record) => to_job(record, false))
      .sort((a, b) => by_created(b, a)) // newest first
      .filter((job) => (job.archived_at !== null) === archived)
      .filter((job) => status === null || job.status === status)
      .slice(offset, offset + limit);
  }

  async ids(): Promise<Set<string>> {
    const db = await this.#db;
    const keys = await with_store(db, "readonly", (store) => {
      const found: string[] = [];
      const request = store.getAllKeys();
      request.onsuccess = () => found.push(...(request.result as string[]));
      return found;
    });
    return new Set(keys);
  }

  async counts(): Promise<Record<string, number>> {
    const db = await this.#db;
    const result: Record<string, number> = {};
    for (const status of Object.values(JobStatus)) result[status] = 0;
    const records = await with_store(db, "readonly", (store) => {
      const found: JobRecord[] = [];
      const request = store.getAll();
      request.onsuccess = () => found.push(...(request.result as JobRecord[]));
      return found;
    });
    for (const record of records) {
      if (record.archived_at === null) result[record.status] += 1;
    }
    return result;
  }

  async waiting_ids(): Promise<string[]> {
    const db = await this.#db;
    const records = await with_store(db, "readonly", (store) => {
      const found: JobRecord[] = [];
      const request = store.getAll();
      request.onsuccess = () => found.push(...(request.result as JobRecord[]));
      return found;
    });
    return records
      .filter((record) => record.status === JobStatus.QUEUED && record.audio_complete)
      .map((record) => to_job(record, false))
      .sort(by_created)
      .map((job) => job.id);
  }

  async claim_next(worker_id: string, now: number): Promise<Job | null> {
    const db = await this.#db;
    let claimed: Job | null = null;
    await with_store(db, "readwrite", (store, fail) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const runnable = (request.result as JobRecord[])
          .map((record) => to_job(record, false))
          .filter((job) => job.is_runnable(now));
        if (!runnable.length) return;
        const job = runnable.sort(by_created)[0];
        try {
          job.start(worker_id, now);
        } catch (error) {
          fail(error);
          return;
        }
        claimed = job;
        store.put(to_record(job));
      };
    });
    return claimed;
  }

  async update(job_id: string, mutate: (job: Job) => void): Promise<Job | null> {
    const db = await this.#db;
    let result: Job | null = null;
    await with_store(db, "readwrite", (store, fail) => {
      const request = store.get(job_id);
      request.onsuccess = () => {
        const record = request.result as JobRecord | undefined;
        if (!record) return;
        const job = to_job(record, false);
        try {
          mutate(job);
        } catch (error) {
          fail(error); // a refused mutation changes nothing
          return;
        }
        // A mutation that does not touch the transcript or the draft leaves
        // the stored ones alone (the server's rule, to the letter).
        if (job.transcript === null && record.transcript) job.transcript = Transcript.from_dict(record.transcript);
        if (job.draft === null && record.draft) job.draft = Draft.from_dict(record.draft);
        result = job;
        store.put(to_record(job));
      };
    });
    return result;
  }

  async delete(job_id: string): Promise<Job | null> {
    const db = await this.#db;
    let removed: Job | null = null;
    await with_store(db, "readwrite", (store) => {
      const request = store.get(job_id);
      request.onsuccess = () => {
        const record = request.result as JobRecord | undefined;
        if (!record) return;
        removed = to_job(record, false);
        store.delete(job_id);
      };
    });
    return removed;
  }
}
