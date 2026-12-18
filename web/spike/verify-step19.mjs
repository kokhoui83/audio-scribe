// Step 19 verification, part 1: the questions the plan defers to the real
// models (docs/plans/web-edition.md, step 19):
//
//   A. does the engine's model name ("small") resolve at all? transformers.js
//      takes a Hub repository id; the page and the feature files speak in
//      friendly names. This measures what actually happens.
//   B. what does the recogniser's chunk option do to audio longer than the
//      encoder's 30 s window? The recogniser passes chunk_s; transformers.js
//      reads chunk_length_s. This measures the consequence, not the guess.
//   C. does is_multilingual:false let the model detect the language (FR-10)?
//      Tested with synthesised French and German (macOS `say`), no language
//      given — the effect the recogniser's comment promises.
//
// Run with: node spike/verify-step19.mjs   (downloads the model on first run)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const { pipeline, env } = await import("@huggingface/transformers");
env.allowLocalModels = false;

const results = [];
const note = (what, ok, detail = "") => {
  results.push({ what, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? ` — ${detail}` : ""}`);
};

// A. the engine's model name, as the page sends it.
try {
  const asr = await pipeline("automatic-speech-recognition", "small", { device: "cpu", dtype: "uint8" });
  note('A. model name "small" resolves', true);
  globalThis.__asr_small = asr;
} catch (error) {
  note('A. model name "small" resolves', false, String(error.message || error).slice(0, 120));
}

// The repository id the adapter should map to, for B and C.
const asr = globalThis.__asr_small ?? (await pipeline("automatic-speech-recognition", "Xenova/whisper-small", { device: "cpu", dtype: "uint8" }));

// B. long audio: the recogniser's chunk_s option vs the real chunk_length_s.
// The reference audio, repeated to about 6 minutes, as the spike measured.
const { default: createFFmpegCore } = await import("@ffmpeg/core");
globalThis.self = globalThis;
globalThis.location = { href: "file:///spike/" };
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
const archive = (name) => new Uint8Array(fs.readFileSync(path.join(HERE, "../../data/archive", name)));
const real = decode(archive("Recording 2026-11-14 23-27-00.webm"));
const repeats = Math.ceil(360 / (real.length / 16000));
const six_minutes = new Float32Array(real.length * repeats);
for (let r = 0; r < repeats; r += 1) six_minutes.set(real, r * real.length);
console.log(`\nB. ${repeats}x the 11.7 s recording = ${(six_minutes.length / 16000).toFixed(0)} s of audio`);

for (const [label, options] of [
  ["chunk_s: 0 (what the recogniser passes)", { chunk_s: 0 }],
  ["chunk_length_s: 30 (what transformers.js reads)", { chunk_length_s: 30 }],
]) {
  try {
    const t0 = performance.now();
    const result = await asr(six_minutes, { language: "en", return_timestamps: "word", ...options });
    const seconds = (performance.now() - t0) / 1000;
    const words = result.chunks?.length ?? 0;
    // Coverage: with 6 minutes of audio repeated, a correct run hears the
    // recording many times over; truncation to 30 s shows as ~1x.
    const last = result.chunks?.[words - 1]?.timestamp?.[1] ?? 0;
    note(`B. ${label}`, true, `${seconds.toFixed(1)} s, ${words} word chunks, last timestamp ${last.toFixed(1)} s`);
  } catch (error) {
    note(`B. ${label}`, false, String(error.message || error).slice(0, 160));
  }
}

// C. language detection without a language given: the recogniser passes
// is_multilingual:false so the language token is not forced. French and
// German, synthesised on this machine, no language option.
const { execFileSync } = await import("node:child_process");
const say = (voice, text, file) => {
  execFileSync("say", ["-v", voice, "-o", file, text]);
};
const wav16k = (aiff, out) => {
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, out]);
  return new Uint8Array(fs.readFileSync(out));
};
const tests = [
  ["fr_FR", "Jacques", "Bonjour, je m'appelle Jacques. Aujourd'hui, nous parlons de la musique et du temps qu'il fait dehors."],
  ["de_DE", "Anna", "Guten Tag, ich heiße Anna. Wir sprechen heute über die Musik und das Wetter draußen."],
];
for (const [voice, name, text] of tests) {
  const aiff = path.join(HERE, `${name}.aiff`);
  const wav = path.join(HERE, `${name}.wav`);
  say(voice, text, aiff);
  const bytes = wav16k(aiff, wav);
  const audio = decode(bytes);
  for (const [label, options] of [
    ["is_multilingual:false (the recogniser's trick)", { is_multilingual: false }],
    ["no flag (transformers.js default)", {}],
  ]) {
    try {
      const result = await asr(audio, { return_timestamps: "word", ...options });
      const text_out = (result.chunks ?? []).map((c) => c.text).join("").trim();
      note(`C. ${voice} ${label}`, true, `"${text_out.slice(0, 90)}"`);
    } catch (error) {
      note(`C. ${voice} ${label}`, false, String(error.message || error).slice(0, 120));
    }
  }
  fs.rmSync(aiff, { force: true });
  fs.rmSync(wav, { force: true });
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
fs.writeFileSync(path.join(HERE, "step19-verify.json"), JSON.stringify(results, null, 2));
