// The page's door to the engine worker: the local implementation of the
// transport seam. The web edition builds the page from the same static/js
// folder as the server edition and swaps this in for the server's HTTP
// transport.js (plan, decision 8); the page modules import the operations and
// never a URL or a message shape.
//
// Each operation posts a request to the engine worker and awaits its answer by
// id (engine/protocol.ts). An error the worker reports becomes a thrown Error
// with the worker's message, exactly as the server's api() throws the server's
// detail, so the page's problem reporting is unchanged.

import type { Request, Response } from "./protocol.ts";
// The model choice, before the engine boots: this module's side effect puts
// the saved precision into window.__SCRIBE_ENGINE_OPTIONS__, which
// engine_options() below merges over its defaults (FR-72).
import "../page/models.ts";
// The service worker, for the page to work offline after its first run
// (FR-80): another side effect of this module's import.
import "../page/pwa.ts";

// The worker, and the requests awaiting their answer.
let worker: Worker | null = null;
let next_id = 1;
const pending = new Map<number, {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}>();
const CALL_TIMEOUT_MS = 5 * 60 * 1000;

// The channel the page uses to reach the worker. The browser edition sets it to
// a real Worker; the tests set it to a stand-in. Until then, operations refuse
// rather than hang.
export const use_worker = (value: Worker | null): void => {
  if (worker && worker !== value) {
    worker.removeEventListener("message", on_message);
    worker.removeEventListener("error", on_worker_error);
    worker.removeEventListener("messageerror", on_worker_error);
  }
  worker = value;
  if (worker) {
    worker.addEventListener("message", on_message);
    worker.addEventListener("error", on_worker_error);
    worker.addEventListener("messageerror", on_worker_error);
  }
};

const on_message = (event: MessageEvent): void => {
  const data = event.data as Response & { event?: string };
  if (data && typeof data.id === "number" && (data.ok === true || data.ok === false)) {
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    clearTimeout(entry.timeout);
    if (data.ok) entry.resolve(data.result);
    else entry.reject(new Error(data.error ?? "the engine failed"));
    return;
  }
  // Unsolicited events (engine state, download progress) are for the page to
  // render: they go to the window as "scribe-engine-event" events, which the
  // page modules listen for (step 15: download and load states).
  if (data && typeof data.event === "string" && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("scribe-engine-event", { detail: data }));
  }
};

const on_worker_error = (event: ErrorEvent | MessageEvent): void => {
  const detail = "error" in event && event.error instanceof Error
    ? event.error.message
    : "the engine worker stopped unexpectedly";
  for (const [id, entry] of pending) {
    clearTimeout(entry.timeout);
    entry.reject(new Error(detail));
    pending.delete(id);
  }
};

// Post a request and await its answer. `transfer` lists the argument positions
// whose buffers move to the worker without copying.
const call = (op: string, args: unknown[] = [], transfer: number[] = []): Promise<unknown> => {
  if (!worker) return Promise.reject(new Error("the engine is not running"));
  return new Promise((resolve, reject) => {
    const id = next_id++;
    const timeout = setTimeout(() => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.reject(new Error("the engine did not answer in time"));
    }, CALL_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timeout });
    const request: Request = { id, op, args, transfer };
    const buffers: ArrayBuffer[] = [];
    for (const position of transfer) {
      const value = args[position];
      if (value instanceof ArrayBuffer) buffers.push(value);
      else if (ArrayBuffer.isView(value)) buffers.push(value.buffer as ArrayBuffer);
    }
    worker!.postMessage(request, buffers);
  });
};

// The operations, mirroring the server's transport.js one for one.

export const health = (): Promise<unknown> => call("health");

export const list = (options?: { archived?: boolean }): Promise<unknown> =>
  call("list", [{ ...(options ?? {}), limit: 500 }]);

export const get = (job_id: string): Promise<unknown> => call("get", [job_id]);

// The engine takes the bytes as a Uint8Array; the page holds them as a File or
// a recorded piece (a Blob), so the bytes are read once here and cross to the
// worker as a structured clone.
const bytes_of = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

// The page's option fields as the wire format the engine takes: form fields,
// the same as on the server. The page reads its options in camelCase (what its
// form fields are named); the wire spells them as the server's API takes them
// (snake_case), as strings — the engine boundary parses them the way the
// server's API parses its form fields.
const wire_options = (options?: Record<string, unknown>): Record<string, string> => ({
  language: String(options?.language ?? ""),
  num_speakers: String(options?.numSpeakers ?? ""),
  diarize: String(options?.diarize ?? ""),
});

export const upload = async (file: File, options?: Record<string, unknown>): Promise<unknown> =>
  call("upload", [file.name, await bytes_of(file), wire_options(options)], [1]);

export const startRecording = (filename: string, options?: Record<string, unknown>): Promise<unknown> =>
  call("startRecording", [filename, wire_options(options)]);

export const piece = async (job_id: string, blob: Blob, offset: number): Promise<unknown> =>
  call("piece", [job_id, offset, await bytes_of(blob)], [2]);

export const finish = (job_id: string): Promise<unknown> => call("finish", [job_id]);

export const draft = (job_id: string): Promise<unknown> => call("draft", [job_id]);

export const transcript = (job_id: string, format: string): Promise<unknown> => call("transcript", [job_id, format]);

// The download link is made here, in the page, from the transcript text: a blob
// URL made in the worker was refused by some browsers' download managers
// ("check internet connection"), and it would not outlive the worker. The viewer
// revokes the URLs it asked for when it stops showing them. UTF-8 is stated so
// non-ASCII names and text are saved as written.
export const transcriptUrl = async (job_id: string, format: string): Promise<string> =>
  URL.createObjectURL(new Blob([(await transcript(job_id, format)) as string], { type: "text/plain;charset=utf-8" }));

export const setSpeakers = (job_id: string, names: Record<string, string>): Promise<unknown> =>
  call("setSpeakers", [job_id, names]);

export const retry = (job_id: string): Promise<unknown> => call("retry", [job_id]);

export const cancel = (job_id: string): Promise<unknown> => call("cancel", [job_id]);

export const archive = (job_id: string): Promise<unknown> => call("archive", [job_id]);

export const restore = (job_id: string): Promise<unknown> => call("restore", [job_id]);

export const erase = (job_id: string): Promise<unknown> => call("erase", [job_id]);

// ---------------------------------------------------------------- the boot
//
// The web edition boots the engine worker by importing this module: the page's
// shared modules import ./transport.js, and in the web edition that is this
// file, so importing it starts the engine. The server edition imports the HTTP
// transport.js instead, so this never runs there; the node tests import this and
// wire a channel shim through use_worker, and there is no Worker global there.

// The engine's configuration. The page (or the e2e harness, before the page
// loads) can set window.__SCRIBE_ENGINE_OPTIONS__ to choose the model and the
// precision (FR-72); the defaults are the spike's settled choice (small, the
// precision the device's backend runs fastest). Exported for the tests: the
// browser's defaults are a contract (FR-14's VAD pre-pass is on by default).
export const engine_options = (): Record<string, unknown> => {
  const g = globalThis as { __SCRIBE_ENGINE_OPTIONS__?: Record<string, unknown> };
  // The VAD pre-pass is on by default in the browser (FR-14): Whisper
  // hallucinates on silence, so Silero keeps it from the recogniser and a
  // recording without speech makes an empty transcript.
  return { model: "small", dtype: "fp32", diarize: true, vad: true, ...(g.__SCRIBE_ENGINE_OPTIONS__ ?? {}) };
};

const boot = (): void => {
  if (typeof Worker === "undefined") return; // node: the tests wire a channel
  // The engine worker sits beside this module in the built page (js/engine.js).
  const w = new Worker(new URL("./engine.js", import.meta.url), { type: "module" });
  use_worker(w);
  w.postMessage({ op: "__start", engine_options: engine_options() });
};

boot();
