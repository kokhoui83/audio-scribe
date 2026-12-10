// The ONNX recogniser's wiring, tested against a stub pipeline: no speech
// model is loaded in an automated test (QR-06). The real model is measured by
// the spike (plan, step 3), not here.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { OnnxWhisperRecognizer, model_repo, type AsrResult, type SpeechPipeline, type VoiceActivityDetector } from "../../src/adapters/recogniser.ts";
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

  test("an empty language leaves the forcing to the library", async () => {
    // transformers.js forces <|en|> when no language is given (its
    // _retrieve_init_tokens). The is_multilingual:false escape that was meant
    // to leave the language token unforced — so the model would predict it —
    // was measured against the real model in step 19: it produces empty
    // transcripts for every language, English included. The flag is not
    // passed; FR-10's auto-detect is a documented limitation of the web
    // edition until a real answer exists (plan, verification notes).
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, null);
    await recogniser.recognize(audio_of(1.0), null, () => {});
    assert.equal(seen[0].language, undefined);
    assert.ok(!("is_multilingual" in seen[0]));
  });

  test("a chosen language is passed through, unforced", async () => {
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, null);
    await recogniser.recognize(audio_of(1.0), "fr", () => {});
    assert.equal(seen[0].language, "fr");
    assert.ok(!("is_multilingual" in seen[0]));
  });

  test("the pipeline is asked for chunks, under the option name it reads", async () => {
    // transformers.js reads chunk_length_s; a differently named option is
    // silently ignored and audio longer than the encoder's 30 s window is
    // truncated to it (step 19 measured: 6 minutes of audio became 30 s).
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "en");
    await recogniser.recognize(audio_of(60.0), null, () => {});
    assert.equal(seen[0].chunk_length_s, 30);
    assert.ok(!("chunk_s" in seen[0]));
  });
});

// The page and the engine options speak in friendly model names ("small", the
// feature files pin them); transformers.js needs a repository id it can
// resolve on the Hub. The mapping is the adapter's: it is the layer that
// knows what the pipeline takes. A name that is not ours passes through, so
// a full repository id works as it is.
describe("the model name resolves to a repository", () => {
  test("the page's 'small' is the repository the spike measured", () => {
    assert.equal(model_repo("small"), "Xenova/whisper-small");
  });

  test("a repository id passes through unchanged", () => {
    assert.equal(model_repo("onnx-community/whisper-large-v3-turbo"), "onnx-community/whisper-large-v3-turbo");
  });
});

// The VAD pre-pass (step 14): silence must never reach the recogniser, or
// whisper invents words in it. Tested with a stub detector — the real Silero
// model is measured by the spike and verified with the real models (step 19).
describe("the VAD pre-pass", () => {
  const vad_says = (segments: Array<{ start: number; end: number }>): VoiceActivityDetector => ({
    detect: async () => segments,
  });

  test("silence makes an empty transcript: the pipeline is never asked", async () => {
    const { pipeline, seen } = stub_pipeline({ text: " you", chunks: [{ text: " you", timestamp: [0.0, 0.5] }] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "en", vad_says([]));
    const recognition = await recogniser.recognize(audio_of(2.0), null, () => {});
    assert.deepEqual(recognition.words, []);
    assert.equal(seen.length, 0);
  });

  test("only the speech is handed over, and word times map back to the original audio", async () => {
    // Speech at [0, 1] and [2, 3] of a 4-second audio: the joined speech is 2
    // seconds long, so the pipeline sees 32000 samples, not 64000. The word
    // times are the pipeline's, in the joined audio; they map back to the
    // original. (A time exactly on a segment boundary is ambiguous — the end
    // of one segment is the start of the next — and never arises from the real
    // models; these are strictly inside their segments.)
    const { pipeline, seen } = stub_pipeline({
      text: "",
      chunks: [
        { text: " Good", timestamp: [0.0, 0.5] }, // joined 0.0-0.5 → original 0.0-0.5
        { text: " morning.", timestamp: [1.1, 1.6] }, // joined 1.1-1.6 → original 2.1-2.6
      ],
    });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "en", vad_says([{ start: 0.0, end: 1.0 }, { start: 2.0, end: 3.0 }]));
    const recognition = await recogniser.recognize(audio_of(4.0), null, () => {});
    assert.equal(seen[0].samples, 32000);
    assert.deepEqual(
      recognition.words.map((w) => [w.start, w.end]),
      [
        [0.0, 0.5],
        [2.1, 2.6],
      ],
    );
  });

  test("without a detector the audio goes to the pipeline as it is", async () => {
    const { pipeline, seen } = stub_pipeline({ text: "", chunks: [{ text: " hi", timestamp: [0.0, 0.5] }] });
    const recogniser = new OnnxWhisperRecognizer(pipeline, "en");
    const recognition = await recogniser.recognize(audio_of(1.0), null, () => {});
    assert.equal(seen[0].samples, 16000);
    assert.deepEqual(recognition.words.map((w) => [w.start, w.end]), [[0.0, 0.5]]);
  });
});
