// Loads the ffmpeg.wasm core in node for the decoder tests. The core is
// compiled for a worker environment, so it needs the globals it expects
// (`self`, `location`), and the wasm bytes are handed to it directly (node
// has no synchronous XMLHttpRequest for the emscripten loader).

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { FfmpegCore } from "../../src/adapters/ffmpeg-decoder.ts";

export const load_ffmpeg_core = async (): Promise<FfmpegCore> => {
  const globals = globalThis as Record<string, unknown>;
  globals.self ??= globalThis;
  globals.location ??= { href: "file:///ffmpeg-core/" };
  const require = createRequire(import.meta.url);
  const core_js = require.resolve("@ffmpeg/core");
  const wasm = fs.readFileSync(path.join(path.dirname(core_js), "ffmpeg-core.wasm"));
  const { default: createFFmpegCore } = await import("@ffmpeg/core");
  return (await createFFmpegCore({ wasmBinary: wasm, print: () => {}, printErr: () => {} })) as FfmpegCore;
};

// A WAV file holding a sine tone: 16-bit PCM, the simplest thing ffmpeg can
// read, so the decoder tests do not depend on a committed audio fixture.
export const tone_wav = (seconds: number, frequency = 440, sample_rate = 44_100): Uint8Array => {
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
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sample_rate, 24);
  header.writeUInt32LE(sample_rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return new Uint8Array(Buffer.concat([header, data]));
};
