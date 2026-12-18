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

const BY_BACKEND: Record<string, string[]> = { webgpu: ["fp16", "q4f16"], cpu: ["uint8", "fp32"] };
const DEFAULTS: Record<string, string> = { webgpu: "fp16", cpu: "uint8" };
const STORE_KEY = "scribe.model-choice";
const HUB_TREE = "https://huggingface.co/api/models/Xenova/whisper-small/tree/main/onnx";

// transformers.js names a precision's two files `encoder_model<.suffix>.onnx`
// and `decoder_model<.suffix>.onnx`, the suffix empty for the default (fp32)
// and `_<dtype>` otherwise. The hub's tree endpoint reports each file's size;
// the download size of a precision is what the hub lists for its two files.
// Pure, so the arithmetic is tested without a network.
export function sizes_from_files(
  files: Array<{ path: string; size: number }>,
  precisions: string[],
): Record<string, number> {
  const by_name = new Map(files.map((f) => [f.path.split("/").pop() ?? f.path, f.size]));
  const total = (precision: string): number => {
    const suffix = precision === "fp32" ? "" : `_${precision}`;
    const enc = by_name.get(`encoder_model${suffix}.onnx`) ?? 0;
    const dec = by_name.get(`decoder_model${suffix}.onnx`) ?? 0;
    return Math.round((enc + dec) / 1e6);
  };
  return Object.fromEntries(precisions.map((p) => [p, total(p)]));
}

// Ask the hub what the files weigh, when the page is built, so a re-export
// never leaves a stale number on the button.
async function sizes_mb(precisions: string[]): Promise<Record<string, number>> {
  try {
    const files = (await (await fetch(HUB_TREE)).json()) as Array<{ path: string; size: number }>;
    return sizes_from_files(files, precisions);
  } catch (_) {
    return {}; // the hub is unreachable; the options show the precision alone
  }
}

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
    const option_els = new Map<string, HTMLOptionElement>();
    for (const precision of allowed) {
      const option = document.createElement("option");
      option.value = precision;
      option.textContent = precision; // the size is filled in once the hub answers
      option.selected = precision === choice;
      option_els.set(precision, option);
      select.append(option);
    }
    // The hub lists the real download size; until it answers, the option shows
    // the precision alone rather than a number that could be stale.
    void sizes_mb(allowed).then((sizes) => {
      for (const [precision, option] of option_els) {
        const mb = sizes[precision];
        option.textContent = mb ? `${precision} — about ${mb} MB` : precision;
      }
    });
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
    //
    // The library's own total is best-effort: files whose size it could not
    // learn in advance join the total when their download starts, so its
    // percentage jumps backward. The page keeps its own per-file tally across
    // the whole download and never shows a lower percentage than it already
    // did — a download that reached 80% has not shrunk.
    const line = document.createElement("p");
    line.id = "model-progress";
    line.className = "sub";
    line.hidden = true;
    const files = new Map<string, { loaded: number; total: number }>();
    let shown = 0;
    const share = (): number => {
      let loaded = 0;
      let total = 0;
      for (const file of files.values()) {
        loaded += file.loaded;
        total += file.total;
      }
      return total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
    };
    const show = (percent: number): void => {
      shown = Math.max(shown, percent);
      line.textContent = `Downloading the model — ${Math.round(shown)}%`;
      line.hidden = false;
    };
    window.addEventListener("scribe-engine-event", (event: Event) => {
      const info = (event as CustomEvent).detail as {
        event?: string;
        status?: string;
        file?: string;
        loaded?: number;
        total?: number;
        progress?: number;
        files?: Record<string, { loaded?: number; total?: number }>;
      };
      if (info?.event !== "progress") return;
      // A finished file or a finished pipeline hides the line; a file that
      // finished mid-download is not.
      if ((info.status === "done" || info.status === "ready") && !info.file) {
        line.hidden = true;
        files.clear();
        shown = 0;
        return;
      }
      if (info.status === "progress" && info.file) {
        files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 });
      }
      if (info.status === "progress_total" && info.files) {
        for (const [name, file] of Object.entries(info.files)) {
          files.set(name, { loaded: file.loaded ?? 0, total: file.total ?? 0 });
        }
      }
      if (info.status === "progress" || info.status === "progress_total") {
        // The library's per-event percentage is used only when the page has
        // no byte counts of its own (a synthetic event, in the tests).
        const percent = files.size > 0 || info.status === "progress" ? share() : info.progress ?? 0;
        if (Number.isFinite(percent)) show(percent);
      }
    });
    options.append(line);
  }
}
