// Real-model check of the Whisper adapter, end to end with the real
// model. Parts 1 and 2 measured what was broken (the bare model name did not
// resolve; audio over 30 s was truncated to it; the is_multilingual:false
// escape produced empty transcripts). This runs the adapter as the engine
// runs it — load_recogniser("small", …) — and checks the three fixes:
//
//   A. the friendly name resolves (the model loads at all);
//   B. six minutes of audio are transcribed to the end, not truncated;
//   C. a language given by the user is honoured (French in, French out).
//
// Run with: node verify/verify-model-adapter.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { OnnxWhisperRecognizer, model_repo } = await import("../src/adapters/recogniser.ts");

const results = [];
const check = (what, ok, detail = "") => {
  results.push({ what, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ` — ${detail}` : ""}`);
};

// A. the friendly name maps to a repository, and the model loads through it.
check('A. model_repo("small") maps to a repository', model_repo("small") === "Xenova/whisper-small", model_repo("small"));
// load_recogniser's device choice is the browser's ("wasm" for onnxruntime-
// web); node's onnxruntime wants "cpu", so the pipeline is built here the way
// the adapter builds it, with the node device. The mapping under test — the
// friendly name to the repository — is the adapter's own.
const { pipeline, env } = await import("@huggingface/transformers");
env.allowLocalModels = false;
let recogniser;
try {
  const asr = await pipeline("automatic-speech-recognition", model_repo("small"), { device: "cpu", dtype: "uint8" });
  recogniser = new OnnxWhisperRecognizer(asr, null, null);
  check("A. the recogniser loads through the friendly name", true);
} catch (error) {
  check("A. the recogniser loads through the friendly name", false, String(error.message || error).slice(0, 120));
  process.exit(1);
}

globalThis.self = globalThis;
globalThis.location = { href: "file:///spike/" };
const { default: createFFmpegCore } = await import("@ffmpeg/core");
const core = await createFFmpegCore({
  wasmBinary: fs.readFileSync(path.join(HERE, "../node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm")),
  print: () => {},
  printErr: () => {},
});
const decode = (bytes) => {
  core.FS.writeFile("/in", bytes);
  let ret;
  try {
    ret = core.exec("-v", "error", "-i", "/in", "-vn", "-sn", "-dn", "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "/out.f32");
  } catch {
    ret = -1;
  }
  if (ret !== 0) throw new Error(`ffmpeg exited ${ret}`);
  const raw = core.FS.readFile("/out.f32", { encoding: "binary" });
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
};

// B. the reference audio repeated to about 6 minutes, as the spike measured.
const real = decode(new Uint8Array(fs.readFileSync(path.join(HERE, "../../data/archive/Recording 2026-11-14 23-27-00.webm"))));
const repeats = Math.ceil(360 / (real.length / 16000));
const six_minutes = new Float32Array(real.length * repeats);
for (let r = 0; r < repeats; r += 1) six_minutes.set(real, r * real.length);
const audio_seconds = six_minutes.length / 16000;
{
  const t0 = performance.now();
  const recognition = await recogniser.recognize({ samples: six_minutes, sample_rate: 16000 }, "en", () => {});
  const seconds = (performance.now() - t0) / 1000;
  const words = recognition.words;
  const last = words.length ? Math.max(...words.map((w) => w.end)) : 0;
  // Full coverage means the transcript reaches the end of the audio, not its
  // first 30 s; the repeated recording is heard many times over.
  check("B. six minutes of audio reach the end of the transcript", last > audio_seconds - 35, `${words.length} words, last end ${last.toFixed(1)} s of ${audio_seconds.toFixed(0)} s, RTF ${(seconds / audio_seconds).toFixed(3)}`);
}

// C. a language given by the user is honoured: French in, French out.
{
  const aiff = path.join(HERE, "fr.aiff");
  const wav = path.join(HERE, "fr.wav");
  execFileSync("say", ["-v", "Jacques", "-o", aiff, "Bonjour, je m'appelle Jacques. Aujourd'hui, nous parlons de la musique et du temps qu'il fait dehors."]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]);
  const audio = decode(new Uint8Array(fs.readFileSync(wav)));
  fs.rmSync(aiff, { force: true });
  fs.rmSync(wav, { force: true });
  const recognition = await recogniser.recognize({ samples: audio, sample_rate: 16000 }, "fr", () => {});
  const text = recognition.words.map((w) => w.text).join("").trim();
  check("C. a language given by the user is honoured", /Bonjour/i.test(text), `"${text.slice(0, 80)}"`);
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
fs.writeFileSync(path.join(HERE, "model-adapter-report.json"), JSON.stringify(results, null, 2));
