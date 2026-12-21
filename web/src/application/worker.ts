// Use case: the engine's life — load the speech models, then process jobs;
// while the models cannot be loaded, say why and leave the queue alone (the
// TypeScript port of scribe/application/worker.py, minus the worker registry:
// the engine's own state is the worker state, QR-13).

import { RecordingPolicy, RetryPolicy } from "../domain/job.ts";
import type { Clock, FileStore, JobRepository } from "./ports.ts";
import { JobProcessor } from "./processing.ts";
import type { Engines } from "./processing.ts";

export const LOADING = "loading";
export const READY = "ready";
export const ERROR = "error";

// What the engine reports about itself; the page shows it where the server
// page shows the worker state (QR-13).
export interface EngineState {
  id: string;
  status: string; // LOADING, READY or ERROR
  message: string | null;
  device: string;
  speech_model: string;
  speaker_model: string;
}

export interface WorkerDeps {
  worker_id: string;
  jobs: JobRepository;
  files: FileStore;
  clock: Clock;
  load_engines: () => Promise<Engines> | Engines;
  policy: RetryPolicy;
  default_language: string | null;
  recording?: RecordingPolicy | null;
  on_state?: (state: EngineState) => void;
}

export class Worker {
  #deps: WorkerDeps;
  #processor: JobProcessor | null = null;
  #engines: Engines | null = null;
  #stopping = false;
  #problem: string | null = null;
  // The load in flight, if any. The engine's loop ticks every couple of
  // seconds; while the models are arriving — hundreds of megabytes on the
  // first run — every tick must wait for this load instead of starting
  // another one. Concurrent attempts at the same files contend until none
  // of them finishes (step 19 measured exactly that: the job stayed queued
  // forever while the attempts piled up). The Python worker needs no such
  // guard: its _load is synchronous, so the loop thread is simply inside it.
  #loading: Promise<boolean> | null = null;

  constructor(deps: WorkerDeps) {
    this.#deps = deps;
  }

  get ready(): boolean {
    return this.#processor !== null;
  }

  get state(): EngineState {
    const engines = this.#engines;
    return {
      id: this.#deps.worker_id,
      // Ready only once the models are loaded and the device is known (QR-11).
      status: this.#problem ? ERROR : engines ? READY : LOADING,
      message: this.#problem,
      device: engines?.device ?? "",
      speech_model: engines?.speech_model ?? "",
      speaker_model: engines?.speaker_model ?? "",
    };
  }

  // Do one unit of work. Returns false when there was nothing to do (queue
  // empty, models not loaded, or stopping) so the caller can wait.
  async tick(): Promise<boolean> {
    if (this.#stopping) return false;
    if (this.#processor === null) {
      this.#loading ??= this.#load().finally(() => {
        this.#loading = null;
      });
      if (!(await this.#loading)) return false;
    }
    this.#report();
    return (await this.#processor!.process_next()) !== null;
  }

  request_stop(): void {
    this.#stopping = true;
    this.#processor?.request_stop();
  }

  async #load(): Promise<boolean> {
    try {
      this.#engines = await this.#deps.load_engines();
    } catch (error) {
      this.#problem = error instanceof Error ? error.message : String(error);
      this.#report();
      return false;
    }
    this.#problem = null;
    this.#processor = new JobProcessor({
      worker_id: this.#deps.worker_id,
      jobs: this.#deps.jobs,
      files: this.#deps.files,
      engines: this.#engines,
      clock: this.#deps.clock,
      policy: this.#deps.policy,
      default_language: this.#deps.default_language,
      recording: this.#deps.recording,
    });
    return true;
  }

  #report(): void {
    this.#deps.on_state?.(this.state);
  }
}
