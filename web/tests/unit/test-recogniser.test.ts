// The ONNX recogniser's wiring, tested against a stub pipeline: no speech
// model is loaded in an automated test (QR-06). The real model is measured by
// the spike (plan, step 3), not here.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { OnnxWhisperRecognizer, type AsrResult, type SpeechPipeline } from "../../src/adapters/recogniser.ts";
import { PcmAudio } from "../../src/adapters/ffmpeg-decoder.ts";
import type { Audio } from "../../src/application/ports.ts";

// A pipeline that answers with fixed word chunks, recording the options it was
// asked for.
const stub_pipeline = (result: AsrResult): { pipeline: SpeechPipeline; seen: Array<Record<string, unknown>> } => {
  const seen: Array<Record<string, unknown>> = [];
  const pipeline: SpeechPipeline = (audio, options) => {
    seen.push({ ...options, samples: audio.length });
    return Promise.resolve(result);
  };
  return { pipeline, seen };
};

const audio_of = (seconds: number): Audio => new PcmAudio(new Float32Array(Math.round(seconds * 16000)));

describe("the ONNX recogniser", () => {
  test("maps word chunks to words and reports the language", async () => {
    const { pipeline, seen } = stub_pipeline({
      text: "Good morning Ben.",
      chunks: [
        { text: " Good", timestamp: [0.0, 0.5] },
        { text: " morning.", timestamp: [0.5, 1.0] },
        { text: " Ben.", timestamp: [3.0, 3.5] },
      ],
    });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "en");
    const progress_calls: number[] = [];
    const recognition = await recogniser.recognize(audio_of(2.0), null, (f) => progress_calls.push(f));
    assert.equal(recognition.language, "en");
    assert.deepEqual(
      recognition.words.map((w) => [w.start, w.end, w.text]),
      [[0.0, 0.5, " Good"], [0.5, 1.0, " morning."], [3.0, 3.5, " Ben."]],
    );
    assert.deepEqual(progress_calls, [1.0]);
    // The pipeline was asked for word timestamps and the language.
    assert.equal(seen[0].return_timestamps, "word");
    assert.equal(seen[0].language, "en");
  });

  test("a recording without speech produces an empty transcript, not a failure", async () => {
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, null);
    // No samples at all: the pipeline is not even asked.
    const recognition = await recogniser.recognize(new PcmAudio(new Float32Array(0)), "en", () => {});
    assert.deepEqual(recognition.words, []);
    assert.equal(seen.length, 0);
    // Samples that are there but yield nothing: an empty transcript, not an error.
    const quiet = await recogniser.recognize(audio_of(1.0), null, () => {});
    assert.deepEqual(quiet.words, []);
    assert.equal(seen.length, 1);
  });

  test("the language given wins over the one configured", async () => {
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "de");
    await recogniser.recognize(audio_of(1.0), "fr", () => {});
    assert.equal(seen[0].language, "fr");
  });
});
