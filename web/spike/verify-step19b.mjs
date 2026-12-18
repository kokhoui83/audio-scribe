// Step 19 verification, part 2: characterise the language question (C) before
// deciding what to do about it. The recogniser's comment claims
// is_multilingual:false lets the model detect the language; part 1 measured
// empty transcripts for French and German with it. These controls say whether
// the emptiness is the flag, the word-timestamp option, or the audio:
//
//   1. fr audio, is_multilingual:false, no return_timestamps  -> text?
//   2. fr audio, is_multilingual:false, return_timestamps:true (segments)
//   3. fr audio, language:"fr" given (control)
//   4. en archive recording, is_multilingual:false, no language (control)
//
// Run with: node spike/verify-step19b.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { pipeline, env } = await import("@huggingface/transformers");
env.allowLocalModels = false;
const asr = await pipeline("automatic-speech-recognition", "Xenova/whisper-small", { device: "cpu", dtype: "uint8" });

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

const say_wav = (voice, text, name) => {
  const aiff = path.join(HERE, `${name}.aiff`);
  const wav = path.join(HERE, `${name}.wav`);
  execFileSync("say", ["-v", voice, "-o", aiff, text]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]);
  const bytes = new Uint8Array(fs.readFileSync(wav));
  fs.rmSync(aiff, { force: true });
  fs.rmSync(wav, { force: true });
  return bytes;
};

const fr = decode(say_wav("Jacques", "Bonjour, je m'appelle Jacques. Aujourd'hui, nous parlons de la musique et du temps qu'il fait dehors.", "fr"));
const en = decode(new Uint8Array(fs.readFileSync(path.join(HERE, "../../data/archive/Recording 2026-11-14 23-27-00.webm"))));

const show = (label, audio, options) => {
  try {
    const result = asr(audio, options);
    return result.then((r) => {
      const text = (r.chunks ?? []).map((c) => c.text).join("").trim();
      console.log(`${label}\n    -> ${text ? `"${text.slice(0, 100)}"` : "(empty)"}`);
    });
  } catch (error) {
    console.log(`${label}\n    -> threw: ${String(error.message || error).slice(0, 100)}`);
    return Promise.resolve();
  }
};

await show("1. fr, is_multilingual:false, no timestamps", fr, { is_multilingual: false });
await show("2. fr, is_multilingual:false, return_timestamps:true", fr, { is_multilingual: false, return_timestamps: true });
await show("3. fr, language:'fr' given (control)", fr, { language: "fr", return_timestamps: "word" });
await show("4. en archive, is_multilingual:false, no language", en, { is_multilingual: false, return_timestamps: "word" });
await show("5. en archive, no flag, no language", en, { return_timestamps: "word" });
