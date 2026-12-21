// The shared rendering cases (tests/cases/rendering.json), run against the
// TypeScript domain. The server runs the same file against the Python domain
// (tests/unit/test_rendering_cases.py), so a difference between the two
// domains fails one of the two suites.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render } from "../../src/domain/rendering.ts";
import { SpeakerTurn, Transcript, Word, build_transcript } from "../../src/domain/transcript.ts";

interface TranscriptInput {
  words: [number, number, string][];
  turns: [number, number, string][] | null;
  file: string;
  language: string | null;
  duration: number;
  created?: string;
}

interface RenderingCase {
  name: string;
  transcript: TranscriptInput;
  format: string;
  speaker_names?: Record<string, string>;
  expected?: string;
  error?: string;
}

const CASES: RenderingCase[] = JSON.parse(
  readFileSync(new URL("../../../tests/cases/rendering.json", import.meta.url), "utf-8"),
).cases;

const transcript_of = (data: TranscriptInput): Transcript =>
  build_transcript(
    data.words.map(([start, end, text]) => new Word(start, end, text)),
    data.turns === null ? null : data.turns.map(([start, end, label]) => new SpeakerTurn(start, end, label)),
    { file: data.file, language: data.language, duration: data.duration, created: data.created ?? null },
  );

for (const c of CASES) {
  test(`shared rendering case: ${c.name}`, () => {
    const transcript = transcript_of(c.transcript);
    if (c.error !== undefined) {
      assert.throws(() => render(transcript, c.format, c.speaker_names), (error: Error) => error.message.includes(c.error!));
    } else if (c.format === "json") {
      // By value: the two languages write a whole float differently (1.0 and 1).
      assert.deepEqual(JSON.parse(render(transcript, "json", c.speaker_names)), JSON.parse(c.expected!));
    } else {
      assert.equal(render(transcript, c.format, c.speaker_names), c.expected);
    }
  });
}
