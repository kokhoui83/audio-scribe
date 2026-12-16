// The engine worker (plan, decision 10): a dedicated module worker that owns
// the job store, the job loop and the speech models, so a ten-minute
// transcription never holds the UI. The page thread owns the UI and the
// recording capture; audio crosses as transferables, progress and results come
// back as messages (engine/protocol.ts).
//
// The worker is built from the same domain and application layers as the page
// and the server: the job loop is the ported Worker, the stores are the
// adapters, the engines are the adapters. What lives here is the wiring and the
// message loop.

import { IndexedDbJobRepository } from "../adapters/idb.ts";
import { OpfsFileStore } from "../adapters/opfs.ts";
import { FfmpegWasmDecoder } from "../adapters/ffmpeg-decoder.ts";
import { load_recogniser } from "../adapters/recogniser.ts";
import { load_silero_vad } from "../adapters/silero-vad.ts";
import { load_diarizer } from "../adapters/diarizer.ts";
import { JobService } from "../application/service.ts";
import { LOADING, Worker } from "../application/worker.ts";
import { fake_engines } from "../application/fakes.ts";
import type { Engines } from "../application/processing.ts";
import { Job, JobOptions, JobStatus, RecordingPolicy, RetryPolicy } from "../domain/job.ts";
import { FORMATS } from "../domain/rendering.ts";
import type { Clock, FileStore } from "../application/ports.ts";
import type { Event, Request, Response } from "./protocol.ts";

// The engine's own clock: the worker is not the page, and the page's clock is
// the system's; the worker reads the same system time through this port.
const system_clock: Clock = { now: () => Date.now() / 1000 };

// The page's option fields arrive as form-format strings — the same wire the
// server's API takes — and are parsed here the way the server's API parses
// them (api.py's _options): language lower-cased or null, the flag a boolean
// or null, the counts whole numbers or null. This is the boundary's job: the
// domain's JobOptions holds typed values, never form strings.
const optional_count = (raw: unknown): number | null => {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (!/^\d+$/.test(text) || parseInt(text, 10) < 1) throw new Error("must be a whole number of at least 1");
  return parseInt(text, 10);
};

const optional_flag = (raw: unknown): boolean | null => {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return null;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error("must be true or false");
};

const parse_options = (wire: Record<string, unknown> | null): JobOptions => {
  const form = wire ?? {};
  const language = String(form.language ?? "").trim().toLowerCase() || null;
  const min_speakers = optional_count(form.min_speakers);
  const max_speakers = optional_count(form.max_speakers);
  if (min_speakers !== null && max_speakers !== null && min_speakers > max_speakers) {
    throw new Error("min_speakers cannot be greater than max_speakers");
  }
  return new JobOptions({
    language,
    diarize: optional_flag(form.diarize),
    num_speakers: optional_count(form.num_speakers),
    min_speakers,
    max_speakers,
  });
};

// The job as the page reads it: the same shape as the server's API sends
// (api.py's job_view), so the shared page code works against both editions
// unchanged — timestamps as ISO strings, and the computed fields the page
// reads (recording, queue_position, folder) present. The domain holds epoch
// seconds; the wire holds ISO strings, the way the server's JSON does. (The
// QR-13 principle, applied to the job list.)
const iso = (seconds: number | null): string | null =>
  seconds === null ? null : new Date(seconds * 1000).toISOString();

const job_view = (job: Job, queue_position: number | null = null): Record<string, unknown> => ({
  id: job.id,
  filename: job.filename,
  source: job.source,
  folder: job.rel_dir,
  stored_path: job.stored_path,
  size_bytes: job.size_bytes,
  options: job.options.to_dict(),
  status: job.status,
  stage: job.stage,
  progress: job.progress,
  attempts: job.attempts,
  max_attempts: job.max_attempts,
  run_after: iso(job.run_after),
  error: job.error,
  speaker_names: { ...job.speaker_names },
  outputs: [...job.outputs],
  duration_s: job.duration_s,
  language: job.language,
  num_speakers: job.num_speakers,
  created_at: iso(job.created_at),
  started_at: iso(job.started_at),
  finished_at: iso(job.finished_at),
  archived_at: iso(job.archived_at),
  recording: job.is_live,
  queue_position,
});

export interface EngineOptions {
  // Where the speech models come from and how they run; the page chooses
  // (FR-72) and the worker loads.
  model: string;
  dtype: "int8" | "fp16" | "q4f16" | "fp32" | "uint8" | "q4" | "bnb4";
  default_language?: string | null;
  max_attempts?: number;
  recording?: RecordingPolicy;
  // The diariser is turned off globally or per job (FR-73); the worker loads
  // it when the page says so.
  diarize?: boolean;
  // Where the diarization artifacts live, on the page's origin.
  artifacts_base?: string;
  // The voice-activity pre-pass (FR-14): when true, the worker loads the
  // Silero model from the artifacts base and silence never reaches the
  // recogniser. Step 15 manages the download; the tests leave it off.
  vad?: boolean;
  // The file store: OPFS in the browser, the in-memory one in the tests.
  files?: FileStore;
  // How often the job loop ticks; the tests drive it faster.
  tick_ms?: number;
  // The engines, when the page (or a test) supplies them instead of the
  // worker loading the real models.
  engines?: () => Promise<Engines> | Engines;
  // The job store's database name; the browser edition keeps it stable so a
  // reload finds the previous page's jobs (FR-76), the tests give each engine
  // its own.
  db_name?: string;
}

export class Engine {
  #options: EngineOptions;
  #jobs: IndexedDbJobRepository;
  #files: FileStore;
  #service: JobService;
  #worker: Worker | null = null;
  #post: (message: Event | Response) => void;
  #loop: ReturnType<typeof setInterval> | null = null;
  // The blob URLs the engine has created, so old ones can be revoked when new
  // ones are requested (finding 16).
  #live_urls: Set<string> = new Set();

  constructor(options: EngineOptions, post: (message: Event | Response) => void) {
    this.#options = options;
    this.#post = post;
    this.#jobs = new IndexedDbJobRepository(system_clock, options.db_name);
    this.#files = options.files ?? new OpfsFileStore();
    this.#service = new JobService({
      jobs: this.#jobs,
      files: this.#files,
      clock: system_clock,
      new_id: () => crypto.randomUUID(),
      max_attempts: options.max_attempts ?? 3,
    });
  }

  // The job store a new page opens: jobs the previous page was processing go
  // back to the queue without using an attempt (FR-76).
  async start(): Promise<void> {
    await this.#jobs.open();
    this.#worker = new Worker({
      worker_id: "engine",
      jobs: this.#jobs,
      files: this.#files,
      clock: system_clock,
      load_engines: () => this.#load_engines(),
      policy: new RetryPolicy(this.#options.max_attempts ?? 3),
      default_language: this.#options.default_language ?? null,
      recording: this.#options.recording ?? new RecordingPolicy(),
    });
    // The loop: one job per tick, like the server's worker; the page's refresh
    // catches up on whatever changed.
    this.#loop = setInterval(() => {
      void this.#worker?.tick().catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.#post({ event: "state", status: "error", message });
      });
    }, this.#options.tick_ms ?? 2000);
  }

  stop(): void {
    if (this.#loop) clearInterval(this.#loop);
    this.#loop = null;
    this.#worker?.request_stop();
  }

  async #load_engines() {
    if (this.#options.engines) return this.#options.engines();
    // The fake mode (the e2e's): no speech model is loaded (QR-06).
    if (this.#options.model === "fake") return fake_engines(this.#files);
    // The VAD pre-pass loads first: silence must never reach the recogniser
    // (FR-14), and the recogniser is built around the detector.
    const vad = this.#options.vad
      ? await load_silero_vad(
          new Uint8Array(await (await fetch(`${this.#options.artifacts_base ?? "/artifacts"}/silero_vad.onnx`)).arrayBuffer()),
        )
      : null;
    // The backend is chosen at load and reported, never discovered from the
    // speed (QR-11): it is what the page's status chip shows.
    let backend = "";
    const recognizer = await load_recogniser(this.#options.model, this.#options.dtype, (b) => {
      backend = b;
      this.#post({ event: "state", status: "loading", backend: b });
    }, vad, (info) => {
      // The download's updates, for the page to render (step 15).
      this.#post({ event: "progress", ...info });
    });
    const diarizer = this.#options.diarize ? await load_diarizer(this.#options.artifacts_base ?? "/artifacts") : null;
    this.#post({ event: "state", status: "ready" });
    return {
      decoder: new FfmpegWasmDecoder(await load_core(), this.#files),
      recognizer,
      diarizer,
      device: backend,
      speech_model: this.#options.model,
      speaker_model: diarizer ? "community-1" : "off",
    };
  }

  // Serve one request from the page.
  async handle(request: Request): Promise<Response> {
    try {
      const result = await this.#dispatch(request);
      return { id: request.id, ok: true, result };
    } catch (error) {
      return { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // The job as the page reads it, with the queue position a waiting job holds —
  // the same rule as the server's API: only a queued, non-live job has a place.
  async #view(job: Job): Promise<Record<string, unknown>> {
    const waiting = job.status === JobStatus.QUEUED && !job.is_live;
    const positions = waiting ? await this.#service.queue_positions() : {};
    return job_view(job, positions[job.id] ?? null);
  }

  async #dispatch(request: Request): Promise<unknown> {
    const args = (request.args ?? []) as unknown[];
    switch (request.op) {
      case "health":
        return this.#health();
      case "list": {
        const jobs = await this.#service.list(args[0] as { archived?: boolean } | undefined);
        const positions = await this.#service.queue_positions();
        return jobs.map((job) => job_view(job, positions[job.id] ?? null));
      }
      case "get":
        return this.#view(await this.#service.get(args[0] as string));
      case "upload":
        return this.#view(
          await this.#service.submit_upload(args[0] as string, args[1] as Uint8Array, parse_options(args[2] as Record<string, unknown> | null)),
        );
      case "startRecording":
        return this.#view(await this.#service.start_recording(args[0] as string, parse_options(args[1] as Record<string, unknown> | null)));
      case "piece":
        return this.#view(await this.#service.add_audio(args[0] as string, args[1] as number, args[2] as Uint8Array));
      case "finish":
        return this.#view(await this.#service.finish_recording(args[0] as string));
      case "draft":
        return this.#service.text_so_far(args[0] as string);
      case "transcript":
        return this.#service.transcript_text(args[0] as string, args[1] as string);
      case "transcriptUrl":
        return this.#transcript_url(args[0] as string, args[1] as string);
      case "setSpeakers":
        return this.#view(await this.#service.rename_speakers(args[0] as string, args[1] as Record<string, string>));
      case "retry":
        return this.#view(await this.#service.retry(args[0] as string));
      case "cancel":
        return this.#view(await this.#service.cancel(args[0] as string));
      case "archive":
        return this.#view(await this.#service.archive(args[0] as string));
      case "restore":
        return this.#view(await this.#service.restore(args[0] as string));
      case "erase":
        await this.#service.delete(args[0] as string);
        return null;
      default:
        throw new Error(`unknown operation: ${request.op}`);
    }
  }

  async #health(): Promise<unknown> {
    // The same shape as the server's /api/health, so the shared status.js
    // reads the web edition unchanged (QR-13): the local engine is the one
    // "worker", and its state is the worker state the page shows.
    const state = this.#worker?.state ?? {
      id: "engine",
      status: LOADING,
      message: null,
      device: "",
      speech_model: "",
      speaker_model: "",
    };
    return {
      status: "ok",
      jobs: await this.#jobs.counts(),
      formats: Object.keys(FORMATS),
      workers: [{ ...state, alive: true }],
    };
  }

  // The download href for a transcript: the web edition has no server, so the
  // worker hands back a blob URL the page can download. Old URLs are revoked
  // when a new one is requested, so unclicked URLs don't live until unload
  // (finding 16).
  async #transcript_url(job_id: string, format: string): Promise<string> {
    // Revoke the old URLs before creating a new one.
    for (const url of this.#live_urls) URL.revokeObjectURL(url);
    this.#live_urls.clear();
    
    const text = await this.#service.transcript_text(job_id, format);
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    this.#live_urls.add(url);
    return url;
  }
}

// The ffmpeg.wasm core is loaded on demand; the import is dynamic so the
// worker starts before the models are fetched.
async function load_core() {
  const { default: createFFmpegCore } = await import("@ffmpeg/core");
  return createFFmpegCore({ print: () => {}, printErr: () => {} });
}
