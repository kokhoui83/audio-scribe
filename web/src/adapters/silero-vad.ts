// Silero VAD (plan, step 14): the voice-activity detector that keeps silence
// out of the recogniser. Whisper invents words in silence (FR-14), so silence
// must never reach the pipeline — the server gets this from faster-whisper's
// vad_filter; transformers.js has no VAD, so the web edition runs Silero here.
//
// The model's contract, verified against the real silero_vad.onnx (v5) on
// 2026-12-07 and against the reference implementation's OnnxWrapper.__call__:
// at 16 kHz each call carries 64 samples of rolling context from the previous
// window, then 512 new — 576 in all; at 8 kHz, 32 context then 256. The first
// call's context is zeros. The LSTM state [2, 1, 128] also carries across
// calls within one audio and is reset per audio; the sample rate goes in as an
// int64; the state comes back under the name stateN. The trailing partial
// window is zero-padded, as the reference pads it.

import type { SpeechSegment, VoiceActivityDetector } from "./recogniser.ts";

// One tensor as plain data, so the detector does not depend on the runtime's
// types at build time; load_silero_vad wraps each spec into the runtime's
// Tensor before the session sees it.
export interface TensorSpec {
  type: string;
  data: Float32Array | BigInt64Array;
  dims: number[];
}

// The part of onnxruntime's session the detector uses; typed locally so the
// detector does not depend on the runtime's types at build time. The feeds are
// plain specs; load_silero_vad wraps them into the runtime's Tensors.
export interface VadSession {
  run(feeds: Record<string, TensorSpec>): Promise<Record<string, TensorSpec>>;
}

// The real onnxruntime session's shape, as loose as the interface above.
interface RawSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | BigInt64Array; dims: number[] }>>;
}

// The window and the rolling context the model expects, per sample rate; the
// reference supports only these two rates. Each call feeds context + window
// samples: the context is the previous window's tail, carried across calls.
const WINDOWS: Record<number, { window: number; context: number }> = {
  16000: { window: 512, context: 64 },
  8000: { window: 256, context: 32 },
};

export interface VadOptions {
  threshold?: number;
  min_speech_ms?: number;
  min_silence_ms?: number;
  speech_pad_ms?: number;
}

export class SileroVad implements VoiceActivityDetector {
  #session: VadSession;
  #threshold: number;
  #min_speech_ms: number;
  #min_silence_ms: number;
  #speech_pad_ms: number;

  constructor(session: VadSession, options: VadOptions = {}) {
    this.#session = session;
    this.#threshold = options.threshold ?? 0.5;
    this.#min_speech_ms = options.min_speech_ms ?? 250;
    this.#min_silence_ms = options.min_silence_ms ?? 100;
    this.#speech_pad_ms = options.speech_pad_ms ?? 30;
  }

  // Speech segments, in seconds on the audio's own timeline. The state is fresh
  // per call: the pass loop hands the recogniser a new decode from an offset
  // each time, so nothing carries across calls (as the reference resets the
  // state per audio).
  async detect(samples: Float32Array, sample_rate: number): Promise<readonly SpeechSegment[]> {
    const sizes = WINDOWS[sample_rate];
    if (!sizes) throw new Error(`Silero VAD runs at 8000 or 16000 Hz, not ${sample_rate}`);
    const { window, context } = sizes;
    const state = new Float32Array(2 * 128); // reset per audio, as the reference does
    // The rolling context: the previous call's tail, zeros for the first call,
    // exactly as the reference carries it (self._context).
    let carry = new Float32Array(context);
    const probabilities: number[] = [];
    for (let at = 0; at < samples.length; at += window) {
      const chunk = samples.subarray(at, Math.min(at + window, samples.length));
      // The reference pads the trailing partial window with zeros, so the model
      // always sees a full window.
      const input = new Float32Array(context + window);
      input.set(carry, 0);
      input.set(chunk.length === window ? chunk : zero_padded(chunk, window), context);
      const output = await this.#session.run({
        input: { type: "float32", data: input, dims: [1, context + window] },
        state: { type: "float32", data: state, dims: [2, 1, 128] },
        sr: { type: "int64", data: BigInt64Array.from([BigInt(sample_rate)]), dims: [1] },
      });
      probabilities.push(Number(output.output.data[0]));
      const next_state = output.stateN?.data;
      if (next_state) (state as Float32Array).set(next_state as Float32Array);
      // The next call's context is this window's tail, as the reference keeps
      // it (self._context = x[..., -context_size:]).
      carry = input.slice(input.length - context);
    }
    return segments_from_probabilities(
      probabilities,
      window,
      sample_rate,
      samples.length,
      this.#threshold,
      Math.round((this.#min_speech_ms / 1000) * sample_rate),
      Math.round((this.#min_silence_ms / 1000) * sample_rate),
      Math.round((this.#speech_pad_ms / 1000) * sample_rate),
    );
  }
}

const zero_padded = (chunk: Float32Array, window: number): Float32Array => {
  const padded = new Float32Array(window);
  padded.set(chunk);
  return padded;
};

// Runs of speech become segments, as the reference's get_speech_timestamps
// does: a segment opens on the first window at or above the threshold; windows
// in the hysteresis band (the reference's neg_threshold, threshold - 0.15)
// neither open nor close a segment — only a run of windows below the band
// lasting at least min_silence closes it, at the first window of that run.
// Segments shorter than min_speech are dropped; every segment is padded by
// speech_pad on each side, clamped to the audio.
function segments_from_probabilities(
  probabilities: readonly number[],
  window: number,
  sample_rate: number,
  audio_length: number,
  threshold: number,
  min_speech: number,
  min_silence: number,
  pad: number,
): readonly SpeechSegment[] {
  const neg_threshold = Math.max(threshold - 0.15, 0.01);
  const segments: SpeechSegment[] = [];
  let start = -1; // sample index where the open segment began
  let quiet_start = -1; // sample index where the closing silence began
  const emit = (from: number, to: number) => {
    if (to - from > min_speech) {
      segments.push({
        start: Math.max(0, from - pad) / sample_rate,
        end: Math.min(audio_length, to + pad) / sample_rate,
      });
    }
  };
  for (let i = 0; i < probabilities.length; i++) {
    const cur = i * window;
    const prob = probabilities[i];
    if (prob >= threshold) {
      if (start < 0) start = cur;
      // Speech returned: whatever dip opened the quiet run did not close it.
      quiet_start = -1;
      continue;
    }
    if (prob < neg_threshold && start >= 0) {
      if (quiet_start < 0) quiet_start = cur;
      if (cur - quiet_start >= min_silence) {
        emit(start, quiet_start);
        start = -1;
        quiet_start = -1;
      }
    }
  }
  // The end of the audio closes whatever is still open.
  if (start >= 0) emit(start, audio_length);
  return segments;
}

// Load the model and return the detector. The bytes come from the engine's
// options (the page chooses, FR-72); step 15 manages the download.
export async function load_silero_vad(
  model: Uint8Array,
  options: VadOptions = {},
): Promise<SileroVad> {
  const ort = (await import("onnxruntime-web")) as unknown as {
    Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => unknown;
    InferenceSession: { create(source: Uint8Array, options?: unknown): Promise<RawSession> };
    env: { wasm: { wasmPaths?: { mjs: string; wasm: string } } };
  };
  // onnxruntime-web resolves its glue and binary against import.meta.url, and
  // the loader points it at a CDN unless it is already set; pin it to the
  // same-origin copies the build ships beside the worker, so the runtime never
  // reaches for a CDN URL (the page works offline, FR-80).
  ort.env.wasm.wasmPaths = {
    mjs: new URL("ort-wasm-simd-threaded.jsep.mjs", import.meta.url).href,
    wasm: new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url).href,
  };
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"],
  });
  // The session the detector speaks: plain specs in, plain specs out; the
  // runtime's Tensors are created and unwrapped here, so the detector itself
  // never touches them.
  const wrapped: VadSession = {
    run: async (feeds) => {
      const inputs: Record<string, unknown> = {};
      for (const [name, spec] of Object.entries(feeds)) {
        inputs[name] = new ort.Tensor(spec.type, spec.data, spec.dims);
      }
      const outputs = await session.run(inputs);
      const result: Record<string, TensorSpec> = {};
      for (const [name, tensor] of Object.entries(outputs)) {
        result[name] = { type: "", data: tensor.data, dims: tensor.dims };
      }
      return result;
    },
  };
  return new SileroVad(wrapped, options);
}
