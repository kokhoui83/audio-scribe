// Model management for the web edition (plan, step 15; FR-72): the precision
// of the speech model, with its download size, remembered per device. The
// server edition never loads this module — there the model is the operator's
// environment, not the visitor's choice. The local transport imports it for
// its side effect before it starts the engine, so the saved choice is in
// place when the engine reads its options.
//
// The precisions offered depend on the backend (plan, decision 2): the CPU
// has no fp16 acceleration, so fp16 and q4f16 wait for WebGPU. The check
// here is the synchronous one (the gpu object exists); the engine's own
// choice is the truth and the page shows it (QR-11).

// Download sizes of the whisper-small ONNX exports per precision (encoder +
// decoder, as listed on the Hugging Face hub on 2026-12-08), in MB.
const SIZES_MB: Record<string, number> = { uint8: 407, fp32: 968, fp16: 484, q4f16: 199 };
const BY_BACKEND: Record<string, string[]> = { webgpu: ["fp16", "q4f16"], cpu: ["uint8", "fp32"] };
const DEFAULTS: Record<string, string> = { webgpu: "fp16", cpu: "uint8" };
const STORE_KEY = "scribe.model-choice";

const browser = typeof document !== "undefined" && typeof navigator !== "undefined";
const backend = browser && "gpu" in navigator ? "webgpu" : "cpu";
const allowed = BY_BACKEND[backend];

const stored = (): string => {
  try {
    return localStorage.getItem(STORE_KEY) || "";
  } catch (_) {
    return ""; // storage is blocked; the page works without it
  }
};
const remember = (value: string): void => {
  try {
    localStorage.setItem(STORE_KEY, value);
  } catch (_) {
    /* storage is blocked */
  }
};

// A saved choice from another backend is not offered here; the backend's
// default stands until the visitor chooses.
const choice = allowed.includes(stored()) ? stored() : DEFAULTS[backend];

// The choice is in place before the engine boots: the transport reads the
// global when it starts the worker. Anything already set there — the test
// harness's fake mode, for one — wins over these defaults.
const g = globalThis as { __SCRIBE_ENGINE_OPTIONS__?: Record<string, unknown> };
g.__SCRIBE_ENGINE_OPTIONS__ = { model: "small", dtype: choice, ...(g.__SCRIBE_ENGINE_OPTIONS__ ?? {}) };

if (browser) {
  const options = document.querySelector<HTMLElement>(".options");
  if (options) {
    const label = document.createElement("label");
    label.textContent = "Precision ";
    const select = document.createElement("select");
    select.id = "precision";
    select.className = "deckinput";
    for (const precision of allowed) {
      const option = document.createElement("option");
      option.value = precision;
      option.textContent = `${precision} — about ${SIZES_MB[precision]} MB`;
      option.selected = precision === choice;
      select.append(option);
    }
    // A new precision is a new model: the engine restarts with it.
    select.onchange = () => {
      remember(select.value);
      location.reload();
    };
    label.append(select);
    options.append(label);

    // The download's progress (step 15): the engine posts it while the model
    // downloads on first use; the line shows the share of bytes, and goes away
    // when the download is done.
    const line = document.createElement("p");
    line.id = "model-progress";
    line.className = "sub";
    line.hidden = true;
    window.addEventListener("scribe-engine-event", (event: Event) => {
      const info = (event as CustomEvent).detail as { event?: string; status?: string; progress?: number };
      if (info?.event !== "progress") return;
      if (info.status === "done") {
        line.hidden = true;
      } else if (info.status === "progress_total" && typeof info.progress === "number") {
        line.textContent = `Downloading the model — ${Math.round(info.progress)}%`;
        line.hidden = false;
      }
    });
    options.append(line);
  }
}
