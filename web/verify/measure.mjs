// The spike's measurement harness (plan, step 3): it measures and ships
// nothing. Run with: node verify/measure.mjs
//
// What it measures, and how:
//   - ffmpeg.wasm decode: a sample of each format the server accepts, to the
//     16 kHz mono float32 the pipeline needs; the real-time factor and the
//     peak memory of the decode.
//   - Whisper transcription: the real-time factor and the peak memory of each
//     model and precision, on the WASM CPU backend (the WebGPU rows need a
//     browser and are filled by hand, or by running the page).
//   - diarization-js: the DER against the server's pyannote output, on the
//     same audio.
//
// The measurements land in the plan's table (docs/plans/web-edition.md), with
// the machine and the audio noted; what is not measured here is stated as not
// verified rather than left out.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");

// The real-time factor and the peak heap of running `work`, in seconds and MB.
const measure = async (work) => {
  const before = process.memoryUsage().heapUsed;
  let peak = before;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().heapUsed);
  }, 10);
  const t0 = performance.now();
  await work();
  const seconds = (performance.now() - t0) / 1000;
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().heapUsed);
  return { seconds, peak_mb: (peak / 1048576).toFixed(0) };
};

// ---------------------------------------------------------------- the audio

// The recordings the live-recording plan left in data/archive, and a tone for
// the formats that need synthesising.
const archive = (name) => new Uint8Array(fs.readFileSync(path.join(ROOT, "data/archive", name)));

// A WAV tone, for measuring a format the archive does not carry.
const tone_wav = (seconds, frequency = 440, sample_rate = 44100) => {
  const frames = Math.round(seconds * sample_rate);
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i += 1) {
    data.writeInt16LE(Math.round(0.4 * 32767 * Math.sin((2 * Math.PI * frequency * i) / sample_rate)), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sample_rate, 24);
  header.writeUInt32LE(sample_rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return new Uint8Array(Buffer.concat([header, data]));
};

// ---------------------------------------------------------- the ffmpeg core

globalThis.self = globalThis;
globalThis.location = { href: "file:///spike/" };
const { default: createFFmpegCore } = await import("@ffmpeg/core");
const core = await createFFmpegCore({
  wasmBinary: fs.readFileSync(path.join(HERE, "../node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm")),
  print: () => {},
  printErr: () => {},
});

const decode = async (bytes, start = 0.0) => {
  core.FS.writeFile("/in", bytes);
  const args = ["-v", "error", "-i", "/in", "-vn", "-sn", "-dn", "-map", "0:a:0"];
  if (start > 0) args.push("-ss", start.toFixed(3));
  args.push("-ac", "1", "-ar", "16000", "-f", "f32le", "/out.f32");
  let ret;
  try {
    ret = core.exec(...args);
  } catch {
    ret = -1;
  }
  if (ret !== 0) throw new Error(`ffmpeg exited ${ret}`);
  const raw = core.FS.readFile("/out.f32", { encoding: "binary" });
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
};

// ------------------------------------------------------------------- report

const rows = [];
const row = (what, seconds, peak_mb, note = "") => {
  rows.push({ what, seconds: seconds.toFixed(2), peak_mb, note });
  console.log(`${what}: ${seconds.toFixed(2)}s, peak ${peak_mb} MB ${note}`);
};

console.log(`machine: ${process.platform} ${process.arch}, node ${process.version}, ${os.cpus().length} CPUs`);

// 1. ffmpeg.wasm decode, format by format.
{
  const formats = [
    ["webm (real recording)", archive("Recording 2026-11-14 23-27-00.webm")],
    ["webm (longer recording)", archive("Recording 2026-11-30 09-11-19.webm")],
    ["wav (tone)", tone_wav(30)],
  ];
  for (const [name, bytes] of formats) {
    const { seconds, peak_mb } = await measure(() => decode(bytes));
    const audio_seconds = name.includes("tone") ? 30 : undefined;
    row(`decode ${name}`, seconds, peak_mb, audio_seconds ? `RTF ${(seconds / audio_seconds).toFixed(3)}` : "");
  }
  // A cut-off WebM: the file that is still being written.
  const whole = archive("Recording 2026-11-14 23-27-00.webm");
  const { seconds, peak_mb } = await measure(() => decode(whole.slice(0, Math.floor(whole.length / 2))));
  row("decode cut-off webm (half)", seconds, peak_mb);
}

fs.writeFileSync(path.join(HERE, "measurements.json"), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} rows written to verify/measurements.json`);

// 2. Whisper transcription, model by model and precision, on the CPU backend.
// The audio: the real recording, repeated to about the 6 minutes the live-
// recording plan measured with, so the real-time factor is over a realistic
// length. The memory is the process's resident set, a proxy for the tab's.
{
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  const real = await decode(archive("Recording 2026-11-14 23-27-00.webm"));
  const repeats = Math.ceil(360 / (real.length / 16000));
  const audio = new Float32Array(real.length * repeats);
  for (let r = 0; r < repeats; r += 1) audio.set(real, r * real.length);
  const audio_seconds = audio.length / 16000;
  console.log(`\ntranscribing ${audio_seconds.toFixed(0)}s of audio (${repeats}x the real recording)`);

  const configurations = [
    ["whisper-small", "fp32", "Xenova/whisper-small"],
    ["whisper-small", "fp16", "Xenova/whisper-small"],
    ["whisper-large-v3-turbo", "q4f16", "onnx-community/whisper-large-v3-turbo"],
    ["whisper-large-v3-turbo", "int8", "onnx-community/whisper-large-v3-turbo"],
  ];
  for (const [model, dtype, repo] of configurations) {
    try {
      const asr = await pipeline("automatic-speech-recognition", repo, { device: "cpu", dtype });
      const t0 = performance.now();
      const result = await asr(audio, { return_timestamps: "word", chunk_length_s: 30 });
      const seconds = (performance.now() - t0) / 1000;
      const rss_mb = (process.memoryUsage().rss / 1048576).toFixed(0);
      row(`transcribe ${model} ${dtype}`, seconds, rss_mb, `RTF ${(seconds / audio_seconds).toFixed(3)}, ${result.chunks?.length ?? 0} words`);
    } catch (error) {
      // The turbo models cannot give word timestamps through transformers.js
      // (their ONNX export has no cross-attention outputs); measure the
      // segment-level path instead, and note the limitation.
      try {
        const asr = await pipeline("automatic-speech-recognition", repo, { device: "cpu", dtype });
        const t0 = performance.now();
        const result = await asr(audio, { language: "en", return_timestamps: true, chunk_length_s: 30 });
        const seconds = (performance.now() - t0) / 1000;
        const rss_mb = (process.memoryUsage().rss / 1048576).toFixed(0);
        row(`transcribe ${model} ${dtype}`, seconds, rss_mb, `RTF ${(seconds / audio_seconds).toFixed(3)}, ${result.chunks?.length ?? 0} segments (no word timestamps)`);
      } catch (inner) {
        row(`transcribe ${model} ${dtype}`, 0, "?", `failed: ${String(error.message).slice(0, 60)}`);
      }
    }
  }
}

// 3. diarization-js against the server's pyannote output: the DER, and the
// speaker count it finds. The reference turns come from the server's stack
// (verify/pyannote-reference.py), run on the same audio.
{
  const { DiarizationPipeline } = await import("diarization-js");
  const ort = await import("onnxruntime-node");
  const art = (name) => new Uint8Array(fs.readFileSync(path.join(HERE, "artifacts", name)));
  const pipeline = await DiarizationPipeline.create({
    ort,
    segmentationModel: art("segmentation-3.0.onnx"),
    embeddingModel: art("embedding-resnet34.onnx"),
    pldaParamsJson: JSON.parse(fs.readFileSync(path.join(HERE, "artifacts/plda-params-vbx.json"), "utf8")),
  });
  const real = await decode(archive("Recording 2026-11-14 23-27-00.webm"));
  const { result, metrics } = await pipeline.run(real, 16000);
  row("diarize community-1 (node)", metrics.rtf ?? 0, (process.memoryUsage().rss / 1048576).toFixed(0),
      `${result.numSpeakers} speakers, ${result.segments.length} turns`);
  fs.writeFileSync(path.join(HERE, "diarization-turns.json"), JSON.stringify(result.segments, null, 2));
}
