// AudioDecoder using the single-threaded @ffmpeg/core in the engine worker:
// anything ffmpeg can read becomes 16 kHz mono float samples, the input both
// speech models expect. The TypeScript port of scribe/adapters/ffmpeg.py.
//
// The core is reached through the small FfmpegCore interface below, so the
// same decoder runs against the real core (in the engine worker, or in the
// node tests) and against a fake.

import { UnreadableAudio } from "../application/ports.ts";
import type { Audio, FileStore } from "../application/ports.ts";

export const SAMPLE_RATE = 16_000;

// Decoded audio: float32 mono samples. The recogniser and the diariser read
// the samples; the use cases only see the duration (the Audio port).
export class PcmAudio implements Audio {
  readonly samples: Float32Array;
  readonly sample_rate: number;

  constructor(samples: Float32Array, sample_rate = SAMPLE_RATE) {
    this.samples = samples;
    this.sample_rate = sample_rate;
  }

  get duration(): number {
    return this.samples.length / this.sample_rate;
  }
}

// The part of the ffmpeg.wasm core the decoder uses. The real core (its
// exec is variadic, its FS holds the files) and a fake both fit.
export interface FfmpegCore {
  exec(...args: string[]): number;
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string, options?: { encoding?: string }): Uint8Array | string;
  };
}

const INPUT = "/input";
const OUTPUT = "/output.f32";

export class FfmpegWasmDecoder {
  #core: FfmpegCore;
  #files: FileStore;

  constructor(core: FfmpegCore, files: FileStore) {
    this.#core = core;
    this.#files = files;
  }

  async decode(stored_path: string, start = 0.0): Promise<PcmAudio> {
    const name = stored_path.split("/").pop() ?? stored_path;
    let bytes: Uint8Array;
    try {
      bytes = await this.#files.read(stored_path);
    } catch {
      throw new UnreadableAudio(`${name}: the file is missing`);
    }
    this.#core.FS.writeFile(INPUT, bytes);
    const args = ["-v", "error", "-i", INPUT, "-vn", "-sn", "-dn", "-map", "0:a:0"];
    if (start > 0) {
      // After -i: decode from the beginning and drop the samples before
      // `start`. Slower than seeking, but exact, and it works for a recording
      // in progress, which has no index.
      args.push("-ss", start.toFixed(3));
    }
    args.push("-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "f32le", OUTPUT);
    let ret: number;
    try {
      ret = this.#core.exec(...args);
    } catch {
      ret = -1; // the core aborts on input it cannot read
    }
    if (ret !== 0) throw new UnreadableAudio(`${name}: cannot be decoded as audio (exit ${ret})`);
    const raw = this.#core.FS.readFile(OUTPUT, { encoding: "binary" }) as Uint8Array;
    const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
    if (samples.length === 0 && start <= 0) throw new UnreadableAudio(`${name}: contains no audio`);
    return new PcmAudio(samples);
  }
}
