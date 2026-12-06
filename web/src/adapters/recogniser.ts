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

export class OnnxWhisperRecognizer implements SpeechRecognizer {
  #pipeline: SpeechPipeline;
  #language: string | null;

  constructor(pipeline: SpeechPipeline, language: string | null = null) {
    this.#pipeline = pipeline;
    this.#language = language;
  }

  async recognize(audio: Audio, language: string | null, progress: Progress): Promise<Recognition> {
    const samples = (audio as PcmAudio).samples;
    if (!samples || samples.length === 0) {
      // A recording without speech produces an empty transcript, not a failure
      // (FR-14); there is nothing to hand the pipeline.
      progress(1.0);
      return { language: this.#language ?? language ?? null, words: [] };
    }
    const result = await this.#pipeline(samples, {
      language: language ?? this.#language ?? undefined,
      return_timestamps: "word",
      chunk_s: 0,
    });
    const words: Word[] = [];
    for (const chunk of result.chunks ?? []) {
      if (!chunk.text.trim()) continue;
      const [start, end] = chunk.timestamp;
      words.push(new Word(start, end, chunk.text, words.length));
    }
    progress(1.0);
    return { language: language ?? this.#language ?? null, words };
  }
}

// Load (downloading on first use) a Whisper model and return the recogniser.
// The backend is chosen at load and reported, never discovered from the speed
// (QR-11): WebGPU where it is usable, the WASM CPU otherwise.
export async function load_recogniser(
  model: string,
  dtype: "int8" | "fp16" | "q4f16" | "fp32" | "uint8" | "q4" | "bnb4",
  on_backend?: (backend: string) => void,
): Promise<OnnxWhisperRecognizer> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  const device = await choose_device();
  on_backend?.(device);
  const asr = await pipeline("automatic-speech-recognition", model, { device, dtype });
  return new OnnxWhisperRecognizer(asr as SpeechPipeline);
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
