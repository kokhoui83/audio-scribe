// The Diarizer port over diarization-js (plan, decision 3): the same
// pyannote community-1 pipeline as the server, in the browser. The package's
// pipeline runs on onnxruntime-web (WebGPU or WASM); the adapter feeds it the
// decoded samples and maps its turns to the domain's SpeakerTurn.
//
// The package is alpha (0.1.0); it sits behind the Diarizer port, the version
// is pinned, and the artifacts are plain ONNX and JSON that can be self-hosted
// (the risk table's handling). If it fails, the fallback is sherpa-onnx's
// browser diarization or our own clustering on the ONNX export.

import type { Diarizer } from "../application/ports.ts";
import type { JobOptions } from "../domain/job.ts";
import { SpeakerTurn } from "../domain/transcript.ts";
import type { Audio } from "../application/ports.ts";
import type { PcmAudio } from "./ffmpeg-decoder.ts";

// The part of the diarization-js pipeline the adapter uses.
export interface DiarizationJsPipeline {
  run(samples: Float32Array, sampleRate: number, options?: {
    onProgress?: (progress: { step: number; current: number; total: number; fraction: number }) => void;
  }): Promise<{
    result: { numSpeakers: number; segments: Array<{ start: number; end: number; speaker: string }> };
    metrics: { rtf?: number };
  }>;
}

export class Community1Diarizer implements Diarizer {
  #pipeline: DiarizationJsPipeline;

  constructor(pipeline: DiarizationJsPipeline) {
    this.#pipeline = pipeline;
  }

  async diarize(audio: Audio, options: JobOptions, progress: (fraction: number) => void): Promise<readonly SpeakerTurn[]> {
    const samples = (audio as PcmAudio).samples;
    const { result } = await this.#pipeline.run(samples, (audio as PcmAudio).sample_rate, {
      onProgress: (pipeline_progress) => progress(pipeline_progress.fraction),
    });
    progress(1.0);
    return result.segments.map((turn) => new SpeakerTurn(turn.start, turn.end, turn.speaker));
  }
}

// Load the diarization pipeline from self-hosted artifacts (plan, decision 3):
// the worker fetches them from the page's origin.
export async function load_diarizer(artifacts_base: string): Promise<Community1Diarizer> {
  const { DiarizationPipeline } = await import("diarization-js");
  const ort = await import("onnxruntime-web");
  // onnxruntime-web resolves its glue and binary against import.meta.url, and
  // the loader points it at a CDN unless it is already set; pin it to the
  // same-origin copies the build ships beside the worker, so the runtime never
  // reaches for a CDN URL (the page works offline, FR-80).
  (ort.env.wasm as { wasmPaths?: { mjs: string; wasm: string } }).wasmPaths = {
    mjs: new URL("ort-wasm-simd-threaded.jsep.mjs", import.meta.url).href,
    wasm: new URL("ort-wasm-simd-threaded.jsep.wasm", import.meta.url).href,
  };
  const fetch_artifact = async (name: string) => new Uint8Array(await (await fetch(`${artifacts_base}/${name}`)).arrayBuffer());
  const pipeline = await DiarizationPipeline.create({
    ort: ort as never,
    segmentationModel: await fetch_artifact("segmentation-3.0.onnx"),
    embeddingModel: await fetch_artifact("embedding-resnet34.onnx"),
    pldaParamsJson: JSON.parse(new TextDecoder().decode(await fetch_artifact("plda-params-vbx.json"))),
  });
  return new Community1Diarizer(pipeline as DiarizationJsPipeline);
}
