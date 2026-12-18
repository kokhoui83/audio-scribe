// The diarizer adapter's contract with diarization-js (review finding 4): the
// package reports progress as an object with a fraction, not as a bare number,
// and the adapter must hand the job a number, never NaN.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Community1Diarizer, type DiarizationJsPipeline } from "../../src/adapters/diarizer.ts";
import { JobOptions } from "../../src/domain/job.ts";
import { SpeakerTurn } from "../../src/domain/transcript.ts";

const pipeline: DiarizationJsPipeline = {
  async run(_samples, _rate, options) {
    options?.onProgress?.({ step: 1, current: 1, total: 4, fraction: 0.25 });
    options?.onProgress?.({ step: 2, current: 3, total: 4, fraction: 0.75 });
    return {
      result: { numSpeakers: 2, segments: [{ start: 0, end: 1.5, speaker: "SPEAKER_00" }, { start: 1.5, end: 3, speaker: "SPEAKER_01" }] },
      metrics: {},
    };
  },
};

const audio = { samples: new Float32Array(16000), sample_rate: 16000, duration: 1 } as never;

test("the package's progress objects reach the job as fractions, never NaN", async () => {
  const seen: number[] = [];
  await new Community1Diarizer(pipeline).diarize(audio, new JobOptions(), (fraction) => seen.push(fraction));
  assert.deepEqual(seen, [0.25, 0.75, 1.0]);
});

test("the package's segments become speaker turns", async () => {
  const turns = await new Community1Diarizer(pipeline).diarize(audio, new JobOptions(), () => {});
  assert.deepEqual(turns, [new SpeakerTurn(0, 1.5, "SPEAKER_00"), new SpeakerTurn(1.5, 3, "SPEAKER_01")]);
});
