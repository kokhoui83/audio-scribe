// The shared transcript cases (tests/cases/transcript.json), run against the
// TypeScript domain. The server runs the same file against the Python domain
// (tests/unit/test_transcript_cases.py), so a difference between the two
// domains fails one of the two suites. Among them: text lengths count
// characters, not UTF-16 code units (FR-84).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SpeakerTurn, Transcript, Word, build_transcript } from "../../src/domain/transcript.ts";

interface TranscriptInput {
  words: [number, number, string, number, number | null][];
  turns: [number, number, string][] | null;
  file: string;
  language: string | null;
  duration: number;
  created: string | null;
}

interface TranscriptCase {
  name: string;
  transcript: TranscriptInput;
  speaker_names?: Record<string, string>;
  expected: unknown;
}

const CASES: TranscriptCase[] = JSON.parse(
  readFileSync(new URL("../../../tests/cases/transcript.json", import.meta.url), "utf-8"),
).cases;

const transcript_of = (data: TranscriptInput): Transcript =>
  build_transcript(
    data.words.map(([start, end, text, segment, probability]) => new Word(start, end, text, segment, probability)),
    data.turns === null ? null : data.turns.map(([start, end, speaker]) => new SpeakerTurn(start, end, speaker)),
    { file: data.file, language: data.language, duration: data.duration, created: data.created },
  );

for (const c of CASES) {
  test(`shared transcript case: ${c.name}`, () => {
    let transcript = transcript_of(c.transcript);
    if (c.speaker_names) transcript = transcript.with_speaker_names(c.speaker_names);
    assert.deepEqual(transcript.to_dict(), c.expected);
  });
}
