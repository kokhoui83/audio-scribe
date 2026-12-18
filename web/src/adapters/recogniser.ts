// SpeechRecognizer using Whisper through @huggingface/transformers on
// onnxruntime-web (plan, decision 2): WebGPU where it is usable, the WASM
// CPU otherwise, chosen at load and shown on the page (QR-11). The model and
// precision are the user's choice (FR-72); the defaults are set by the spike's
// measurements.
//
// The pipeline is reached through the small SpeechPipeline interface below, so
// the same recogniser runs against the real transformers.js pipeline (in the
// engine worker, or in the node tests) and against a fake.

import type { Audio, Progress, Recognition, SpeechRecognizer } from "../application/ports.ts";
import { Word } from "../domain/transcript.ts";
import type { PcmAudio } from "./ffmpeg-decoder.ts";

// What transformers.js's automatic-speech-recognition pipeline gives back for
// one call: the text and, with word timestamps, one chunk per word.
export interface AsrResult {
  text: string;
  chunks?: Array<{ text: string; timestamp: [number, number] }>;
}

// The part of the transformers.js pipeline the recogniser uses; the real
// pipeline and a fake both fit.
export interface SpeechPipeline {
  (audio: Float32Array, options: Record<string, unknown>): Promise<AsrResult>;
}

// A stretch of speech, in seconds on the original audio's timeline.
export interface SpeechSegment {
  start: number;
  end: number;
}

// A voice-activity detector: where in the audio is there speech? Silence must
// never reach the recogniser — whisper invents words in silence (FR-14) — so
// the pre-pass runs first and the pipeline only ever sees speech. The real
// detector is Silero (adapters/silero-vad.ts); the tests stub it.
export interface VoiceActivityDetector {
  detect(samples: Float32Array, sample_rate: number): Promise<readonly SpeechSegment[]>;
}

export class OnnxWhisperRecognizer implements SpeechRecognizer {
  #pipeline: SpeechPipeline;
  #language: string | null;
  #vad: VoiceActivityDetector | null;

  constructor(pipeline: SpeechPipeline, language: string | null = null, vad: VoiceActivityDetector | null = null) {
    this.#pipeline = pipeline;
    this.#language = language;
    this.#vad = vad;
  }

  async recognize(audio: Audio, language: string | null, progress: Progress): Promise<Recognition> {
    const pcm = audio as PcmAudio;
    const samples = pcm.samples;
    if (!samples || samples.length === 0) {
      // A recording without speech produces an empty transcript, not a failure
      // (FR-14); there is nothing to hand the pipeline.
      progress(1.0);
      return { language: this.#language ?? language ?? null, words: [] };
    }
    // The VAD pre-pass: silence never reaches the pipeline. No speech at all
    // is an empty transcript (FR-14); speech is handed over as the segments
    // joined together, and the words' times are mapped back to the original.
    let input = samples;
    let segments: readonly SpeechSegment[] | null = null;
    if (this.#vad) {
      segments = await this.#vad.detect(samples, pcm.sample_rate);
      if (segments.length === 0) {
        progress(1.0);
        return { language: this.#language ?? language ?? null, words: [] };
      }
      input = speech_only(samples, segments, pcm.sample_rate);
    }
    const lang = language ?? this.#language;
    const result = await this.#pipeline(input, {
      language: lang ?? undefined,
      return_timestamps: "word",
      // transformers.js reads chunk_length_s; without it, audio longer than
      // the encoder's 30 s window is truncated to it (step 19 measured: 6
      // minutes of audio became its first 30 s). 30 s is the window the model
      // was trained on; the pipeline overlaps chunks by chunk_length_s / 6.
      chunk_length_s: 30,
      // When no language is given, transformers.js forces <|en|> (its
      // _retrieve_init_tokens). The is_multilingual:false escape that was
      // meant to leave the language token unforced — so the model would
      // predict it from the audio — was measured against the real model in
      // step 19: it produces empty transcripts for every language, English
      // included. It is not passed; FR-10's auto-detect is a documented
      // limitation of the web edition until a real answer exists (the plan's
      // verification notes record what was measured).
    });
    const words: Word[] = [];
    for (const chunk of result.chunks ?? []) {
      if (!chunk.text.trim()) continue;
      let [start, end] = chunk.timestamp;
      if (segments) {
        start = to_original(segments, start);
        end = to_original(segments, end);
      }
      words.push(new Word(start, end, chunk.text, words.length));
    }
    progress(1.0);
    return { language: language ?? this.#language ?? null, words };
  }
}

// The speech-only audio: the segments joined together, in order. This is what
// the pipeline sees; the silences between them never do.
function speech_only(samples: Float32Array, segments: readonly SpeechSegment[], sample_rate: number): Float32Array {
  const total = Math.ceil(segments.reduce((sum, s) => sum + (s.end - s.start), 0) * sample_rate);
  const out = new Float32Array(total);
  let write = 0;
  for (const seg of segments) {
    const from = Math.max(0, Math.min(Math.round(seg.start * sample_rate), samples.length));
    const to = Math.max(from, Math.min(Math.round(seg.end * sample_rate), samples.length));
    out.set(samples.subarray(from, to), write);
    write += to - from;
  }
  return write === out.length ? out : out.subarray(0, write);
}

// Map a time in the joined speech-only audio back to the original timeline:
// the segment it falls in, plus that segment's offset.
function to_original(segments: readonly SpeechSegment[], t: number): number {
  let before = 0; // seconds of speech-only audio before this segment
  for (const seg of segments) {
    if (t <= before + (seg.end - seg.start)) return seg.start + Math.max(0, t - before);
    before += seg.end - seg.start;
  }
  return segments[segments.length - 1].end; // past the last segment: clamp
}

// The page and the engine options speak in friendly model names ("small",
// the feature files pin them); transformers.js needs a repository id it can
// resolve on the Hub. The map is the adapter's: only this module knows what
// the pipeline takes. A name that is not ours passes through, so a full
// repository id works as it is.
const MODEL_REPOS: Record<string, string> = {
  small: "Xenova/whisper-small",
};

export const model_repo = (model: string): string => MODEL_REPOS[model] ?? model;

// Load (downloading on first use) a Whisper model and return the recogniser.
// The backend is chosen at load and reported, never discovered from the speed
// (QR-11): WebGPU where it is usable, the WASM CPU otherwise. The voice
// activity detector, when the engine has one, is passed through: silence never
// reaches the pipeline (FR-14). The progress callback, when the page has one,
// receives the download's updates (step 15: download states on the page).
export async function load_recogniser(
  model: string,
  dtype: "int8" | "fp16" | "q4f16" | "fp32" | "uint8" | "q4" | "bnb4",
  on_backend?: (backend: string) => void,
  vad: VoiceActivityDetector | null = null,
  on_progress?: (info: Record<string, unknown>) => void,
): Promise<OnnxWhisperRecognizer> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  // transformers.js pre-loads the wasm glue (.mjs) and hands the runtime a
  // blob: URL to import (env.useWasmCache, on whenever the Cache API exists);
  // WebKit refuses a module import of a blob: URL that the page's script-src
  // does not list, so the engine worker dies with "no available backend
  // found". Off, the glue stays at the same-origin URL below and the runtime
  // fetches it directly: the page's service worker already caches the glue and
  // the wasm binary for offline use (FR-80), and the models keep their own
  // cache (useBrowserCache, left on).
  env.useWasmCache = false;
  // transformers.js's loader points onnxruntime's wasm at a CDN unless it is
  // already set; pin it to the same-origin copies the build ships beside the
  // worker, so the runtime never reaches for a CDN URL (the page works offline,
  // FR-80).
  env.backends.onnx.wasm!.wasmPaths = {
    mjs: new URL("ort-wasm-simd-threaded.asyncify.mjs", import.meta.url).href,
    wasm: new URL("ort-wasm-simd-threaded.asyncify.wasm", import.meta.url).href,
  };
  const device = await choose_device();
  on_backend?.(device);
  const asr = await pipeline("automatic-speech-recognition", model_repo(model), {
    device,
    dtype,
    ...(on_progress ? { progress_callback: on_progress } : {}),
  });
  return new OnnxWhisperRecognizer(asr as SpeechPipeline, null, vad);
}

// WebGPU where it is usable, the WASM CPU otherwise.
async function choose_device(): Promise<"webgpu" | "wasm"> {
  const g = globalThis as Record<string, unknown>;
  const gpu = g.navigator as { gpu?: unknown } | undefined;
  if (gpu?.gpu && typeof (gpu.gpu as { requestAdapter?: unknown }).requestAdapter === "function") {
    try {
      const adapter = await (gpu.gpu as { requestAdapter: () => Promise<unknown> }).requestAdapter();
      if (adapter) return "webgpu";
    } catch {
      // fall through to the WASM CPU
    }
  }
  return "wasm";
}
