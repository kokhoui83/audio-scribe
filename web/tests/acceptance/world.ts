// The world the web edition's feature steps act on: the real use cases over
// an in-memory file store and an IndexedDB job store (fake-indexeddb in
// node), with a fake clock and fake speech models — the counterpart of the
// server's tests/acceptance/conftest.py World. No speech model is ever
// loaded (QR-06).

import "fake-indexeddb/auto";
import { FakeClock, FakeDecoder, FakeDiarizer, FakeRecognizer, recording } from "../../src/application/fakes.ts";
import { InMemoryFileStore, InMemoryJobRepository } from "../../src/adapters/memory.ts";
import { IndexedDbJobRepository } from "../../src/adapters/idb.ts";
import { JobService } from "../../src/application/service.ts";
import { Worker } from "../../src/application/worker.ts";
import { Job, RecordingPolicy, RetryPolicy } from "../../src/domain/job.ts";
import type { JobRepository } from "../../src/application/ports.ts";

export const DEFAULT_RECORDING = recording(["anna", "Hello there."]);

let db_names = 0;

export class World {
  clock = new FakeClock();
  files = new InMemoryFileStore();
  recognizer = new FakeRecognizer();
  diarizer = new FakeDiarizer();
  policy = new RetryPolicy(3, 30);
  #recording = new RecordingPolicy();
  engines_error: string | null = null;
  refusal: unknown = null;
  response: string | null = null;
  default_language: string | null = null;
  diarize = true;
  model_options: string[] = [];
  model_choice: string | null = null;
  last_piece: [number, Uint8Array] | null = null;
  #db_name = `world-${(db_names += 1)}`;

  #jobs: JobRepository = new IndexedDbJobRepository(this.clock, this.#db_name);
  #service: JobService | null = null;
  #worker: Worker | null = null;

  // The store's own open(): the reload rule (FR-76) runs when a new page
  // opens the database. Only the IndexedDB store has it.
  #open_jobs(): Promise<void> {
    const open = (this.#jobs as IndexedDbJobRepository).open?.bind(this.#jobs);
    return open ? open() : Promise.resolve();
  }

  // The recording policy a step may replace before the engine is first used
  // (the server's world does the same with its lazy worker).
  get recording(): RecordingPolicy {
    return this.#recording;
  }
  set recording(policy: RecordingPolicy) {
    this.#recording = policy;
    this.#worker = null; // the next use builds the engine with the new policy
  }

  get jobs(): JobRepository {
    return this.#jobs;
  }

  get service(): JobService {
    return (this.#service ??= this.#make_service());
  }

  get worker(): Worker {
    return (this.#worker ??= this.#make_worker());
  }

  #make_service(): JobService {
    return new JobService({
      jobs: this.#jobs,
      files: this.files,
      clock: this.clock,
      new_id: () => crypto.randomUUID(),
      max_attempts: this.policy.max_attempts,
    });
  }

  #make_worker(): Worker {
    return new Worker({
      worker_id: "worker-1",
      jobs: this.#jobs,
      files: this.files,
      clock: this.clock,
      load_engines: () => {
        if (this.engines_error) throw new Error(this.engines_error);
        return {
          decoder: new FakeDecoder((name) => this.#content(name)),
          recognizer: this.recognizer,
          diarizer: this.diarize ? this.diarizer : null,
          device: "cpu",
          speech_model: "fake",
          speaker_model: this.diarize ? "fake" : "off",
        };
      },
      policy: this.policy,
      default_language: this.default_language,
      recording: this.#recording,
    });
  }

  async #content(stored_path: string): Promise<string> {
    const bytes = await this.files.read(stored_path);
    return new TextDecoder().decode(bytes);
  }

  // The page is reloaded: a new store over the same database, which applies
  // the reload rule (FR-76) and hands the jobs back to the queue.
  async reload(): Promise<void> {
    this.#jobs = new IndexedDbJobRepository(this.clock, this.#db_name);
    await this.#open_jobs();
    this.#service = null;
    this.#worker = null;
  }

  // ------------------------------------------------------------- helpers

  async job(name: string): Promise<Job> {
    const matches = [...(await this.#jobs.list()), ...(await this.#jobs.list({ archived: true }))];
    const found = matches.filter((j) => j.filename === name);
    if (!found.length) throw new Error(`no job for ${name}`);
    return found[found.length - 1]; // newest
  }

  async queue_recording(name: string, content: string): Promise<Job> {
    return this.service.submit_upload(name, new TextEncoder().encode(content));
  }

  async send_audio(name: string, content: string, skip = 0): Promise<void> {
    const job = await this.job(name);
    this.last_piece = [job.size_bytes + skip, new TextEncoder().encode(content)];
    await this.send_again(name);
  }

  async send_again(name: string): Promise<void> {
    if (!this.last_piece) throw new Error("no piece has been sent");
    const [offset, piece] = this.last_piece;
    const job = await this.job(name);
    await this.attempt(() => this.service.add_audio(job.id, offset, piece));
  }

  // Run a user action, remembering a refusal instead of failing the step.
  async attempt(action: () => Promise<unknown>): Promise<void> {
    this.refusal = null;
    this.response = null;
    try {
      this.response = String(await action());
    } catch (error) {
      this.refusal = error;
    }
  }

  // Process the queue until it is empty, like the server's world.work().
  async work(limit = 50): Promise<void> {
    for (let i = 0; i < limit; i += 1) {
      if (!(await this.worker.tick())) return;
    }
    throw new Error("the engine never ran out of work");
  }
}

// Keep the in-memory store reachable for the rare scenario that wants it.
void InMemoryJobRepository;
