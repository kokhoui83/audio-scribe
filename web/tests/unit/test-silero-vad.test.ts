// The Silero VAD adapter's segmentation, tested against a fake session: no
// speech model is loaded in an automated test (QR-06). The real model is
// verified with the real models (plan, step 19); these tests pin the contract
// the adapter relies on — the window size per call, the zero-padded trailing
// window, the state carried across windows, and the segment rules (threshold,
// min_speech, min_silence, the hysteresis band, padding).

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { SileroVad, type VadSession } from "../../src/adapters/silero-vad.ts";

interface Seen {
  lengths: number[];
  state_heads: number[];
  srs: number[];
}

// A session that answers with the given per-window probabilities and records
// what it was fed. Its stateN is a constant 0.25, so the state carry is
// visible in the next call's state feed.
const fake_session = (probs: readonly number[], seen: Seen): VadSession => {
  let call = 0;
  return {
    run: async (feeds) => {
      seen.lengths.push((feeds.input.data as Float32Array).length);
      seen.state_heads.push(Number((feeds.state.data as Float32Array)[0]));
      seen.srs.push(Number((feeds.sr.data as BigInt64Array)[0]));
      const p = probs[call++] ?? 0;
      return {
        output: { type: "float32", data: new Float32Array([p]), dims: [1, 1] },
        stateN: { type: "float32", data: new Float32Array(256).fill(0.25), dims: [2, 1, 128] },
      };
    },
  };
};

const empty_seen = (): Seen => ({ lengths: [], state_heads: [], srs: [] });

// An audio of exactly n windows at 16 kHz (a window is 512 samples).
const windows_of = (n: number): Float32Array => new Float32Array(n * 512);

const probs_of = (pattern: (i: number) => number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => pattern(i));

describe("the Silero VAD adapter", () => {
  test("silence makes no segments", async () => {
    const seen = empty_seen();
    const vad = new SileroVad(fake_session(probs_of(() => 0.01, 16), seen));
    const segments = await vad.detect(windows_of(16), 16000);
    assert.deepEqual(segments, []);
  });

  test("the model is fed exactly its window, zero-padded at the end", async () => {
    const seen = empty_seen();
    const vad = new SileroVad(fake_session(probs_of(() => 0.9, 4), seen));
    // 1000 samples at 16 kHz: one full window and a 488-sample tail, padded.
    // Each call carries 64 context samples plus the window: 576 in all.
    await vad.detect(new Float32Array(1000), 16000);
    assert.deepEqual(seen.lengths, [576, 576]);
    assert.deepEqual(seen.srs, [16000, 16000]);
  });

  test("at 8 kHz the window is 256", async () => {
    const seen = empty_seen();
    const vad = new SileroVad(fake_session(probs_of(() => 0.9, 4), seen));
    await vad.detect(new Float32Array(800), 8000);
    // 800 samples: three full windows and a 232-sample tail, padded; each call
    // carries 32 context samples plus the window: 288 in all.
    assert.deepEqual(seen.lengths, [288, 288, 288, 288]);
  });

  test("an unsupported sample rate is refused", async () => {
    const vad = new SileroVad(fake_session([], empty_seen()));
    await assert.rejects(() => vad.detect(new Float32Array(512), 44100), /8000 or 16000/);
  });

  test("the state carries across windows within one audio, and resets per audio", async () => {
    const seen = empty_seen();
    const vad = new SileroVad(fake_session(probs_of(() => 0.9, 4), seen));
    await vad.detect(windows_of(3), 16000);
    // The first window sees the fresh (zero) state; later windows see the
    // previous window's stateN (0.25). A second audio starts from zero again.
    assert.deepEqual(seen.state_heads, [0, 0.25, 0.25]);
    await vad.detect(windows_of(2), 16000);
    assert.deepEqual(seen.state_heads.slice(3), [0, 0.25]);
  });

  test("a run of speech becomes one segment, in seconds", async () => {
    // 24 windows at 16 kHz: speech in windows 4..11 (samples 2048..6144),
    // silence around it. min_speech 250 ms is 4000 samples; the run is 4096.
    const probs = probs_of((i) => (i >= 4 && i < 12 ? 0.9 : 0.01), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 0 });
    const segments = await vad.detect(windows_of(24), 16000);
    // The closing silence opens at window 12 (sample 6144); window 16 is the
    // first where the silence reaches min_silence (1600 samples), closing the
    // segment at 6144 — the first quiet window, as in the reference.
    assert.deepEqual(segments, [{ start: 2048 / 16000, end: 6144 / 16000 }]);
  });

  test("a silence shorter than min_silence does not split the run", async () => {
    // Speech, 2 quiet windows (1024 samples < 1600 = 100 ms), speech again.
    const probs = probs_of((i) => (i >= 4 && i < 6 ? 0.01 : 0.9), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 0 });
    const segments = await vad.detect(windows_of(24), 16000);
    assert.equal(segments.length, 1);
    assert.equal(segments[0].start, 0);
    // The run never closes mid-audio, so the audio's end closes it.
    assert.equal(segments[0].end, 24 * 512 / 16000);
  });

  test("a silence of at least min_silence splits the run", async () => {
    // 8 speech windows, 8 quiet, 8 speech: the quiet run is 4096 samples.
    const probs = probs_of((i) => ((i >= 8 && i < 16) ? 0.01 : 0.9), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 0 });
    const segments = await vad.detect(windows_of(24), 16000);
    assert.equal(segments.length, 2);
    assert.deepEqual(segments[0], { start: 0, end: 8 * 512 / 16000 });
    // The second run opens at window 16 (sample 8192) and the audio's end
    // closes it.
    assert.deepEqual(segments[1], { start: 8192 / 16000, end: 24 * 512 / 16000 });
  });

  test("a speech run shorter than min_speech is dropped", async () => {
    // 2 speech windows (1024 samples < 4000 = 250 ms), then silence.
    const probs = probs_of((i) => (i >= 4 && i < 6 ? 0.9 : 0.01), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 0 });
    const segments = await vad.detect(windows_of(24), 16000);
    assert.deepEqual(segments, []);
  });

  test("the probabilities in the hysteresis band neither open nor close", async () => {
    // neg_threshold is threshold - 0.15 = 0.35; 0.4 sits in the band. A band
    // run of 8 windows (4096 samples, longer than min_silence) would split a
    // run if the band counted as silence — it does not, so the run continues
    // and the audio's end closes it.
    const probs = probs_of((i) => (i >= 8 && i < 16 ? 0.4 : i >= 4 && (i < 8 || i >= 16) ? 0.9 : 0.01), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 0 });
    const segments = await vad.detect(windows_of(24), 16000);
    assert.equal(segments.length, 1);
    assert.deepEqual(segments[0], { start: 4 * 512 / 16000, end: 24 * 512 / 16000 });
  });

  test("segments are padded by speech_pad, clamped to the audio", async () => {
    const probs = probs_of((i) => (i >= 4 && i < 20 ? 0.9 : 0.01), 24);
    const vad = new SileroVad(fake_session(probs, empty_seen()), { speech_pad_ms: 30 });
    const segments = await vad.detect(windows_of(24), 16000);
    assert.equal(segments.length, 1);
    // Pad is 30 ms = 480 samples: the start clamps to 0 (the run opens at
    // window 4, sample 2048, minus the pad is still inside the audio), and
    // the end clamps to the audio's length (the run is still open at the end).
    assert.equal(segments[0].start, (2048 - 480) / 16000);
    assert.equal(segments[0].end, 24 * 512 / 16000);
  });
});
