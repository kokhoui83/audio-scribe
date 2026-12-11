// The engine worker's entry point: it runs in a module worker (the page
// creates it with `new Worker(url, {type: "module"})`), wires the Engine from
// the options the page sends, and serves the message protocol. The page thread
// owns the UI; this worker owns the job store, the job loop and the speech
// models (plan, decision 10).

import { Engine, type EngineOptions } from "./engine.ts";
import type { Request, Response } from "./protocol.ts";

const post = (message: Response | { event: string; [key: string]: unknown }) => {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.postMessage === "function") (g.postMessage as (m: unknown) => void)(message);
};

let engine: Engine | null = null;

// The page tells the worker what to run (the model and precision it chose,
// FR-72) before the job loop starts; until then the worker reports loading.
globalThis.addEventListener?.("message", (event: MessageEvent) => {
  const data = event.data as Request & { op?: string; engine_options?: EngineOptions };
  if (data && data.op === "__start" && data.engine_options) {
    engine = new Engine(data.engine_options, post);
    void engine.start().then(() => post({ event: "state", status: "ready" }));
    return;
  }
  if (!engine) {
    post({ id: data?.id ?? 0, ok: false, error: "the engine has not been started" });
    return;
  }
  void engine.handle(data as Request).then((response) => post(response));
});
