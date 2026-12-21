// Building a speaker-attributed transcript from words and diarization turns.
// The TypeScript port of tests/unit/test_transcript.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import { SpeakerTurn, Transcript, Word, build_transcript } from "../../src/domain/transcript.ts";

// spec: (start, end, text) or (start, end, text, whisper_segment).
const words = (...specs: Array<[number, number, string] | [number, number, string, number]>): Word[] =>
  specs.map((s) => new Word(s[0], s[1], s[2], s.length > 3 ? s[3] : 0));

const build = (ws: readonly Word[], turns: readonly SpeakerTurn[] | null = null, extra: Record<string, unknown> = {}): Transcript =>
  build_transcript(ws, turns, { file: "a.mp3", language: "en", duration: 60.0, ...extra });

test("each word goes to the speaker whose turn overlaps it most", () => {
  const t = build(
    words([0.0, 0.5, " Hello"], [0.5, 1.0, " there."], [1.2, 1.6, " Hi"], [1.6, 2.0, " Bob."]),
    [new SpeakerTurn(0.0, 1.1, "SPEAKER_01"), new SpeakerTurn(1.1, 2.5, "SPEAKER_00")],
  );
  assert.deepEqual(t.segments.map((s) => [s.speaker, s.text]), [
    ["Speaker 1", "Hello there."],
    ["Speaker 2", "Hi Bob."],
  ]);
});

test("speakers are numbered in order of first appearance", () => {
  const t = build(words([0, 1, " a"], [1, 2, " b"], [2, 3, " c"]), [
    new SpeakerTurn(0, 1, "Z"),
    new SpeakerTurn(1, 2, "A"),
    new SpeakerTurn(2, 3, "Z"),
  ]);
  assert.deepEqual(t.speakers, ["Speaker 1", "Speaker 2"]);
  assert.deepEqual(t.segments.map((s) => s.speaker), ["Speaker 1", "Speaker 2", "Speaker 1"]);
});

test("a word straddling two turns goes to the larger overlap", () => {
  const ws = words([0.0, 0.5, " first"], [0.8, 1.6, " straddle"]);
  const mostly_b = build(ws, [new SpeakerTurn(0, 1.0, "A"), new SpeakerTurn(1.0, 3, "B")]);
  assert.deepEqual(mostly_b.segments.map((s) => [s.speaker, s.text]), [
    ["Speaker 1", "first"],
    ["Speaker 2", "straddle"],
  ]);
  const mostly_a = build(ws, [new SpeakerTurn(0, 1.3, "A"), new SpeakerTurn(1.3, 3, "B")]);
  assert.deepEqual(mostly_a.segments.map((s) => [s.speaker, s.text]), [["Speaker 1", "first straddle"]]);
});

test("a word in a silent gap takes the nearest turn", () => {
  const t = build(words([0, 1, " one"], [4.6, 4.8, " late"], [5, 6, " two"]), [
    new SpeakerTurn(0, 1, "A"),
    new SpeakerTurn(5, 6, "B"),
  ]);
  assert.deepEqual(t.segments.map((s) => [s.speaker, s.text]), [
    ["Speaker 1", "one"],
    ["Speaker 2", "late two"],
  ]);
});

test("words before the first and after the last turn are still attributed", () => {
  const t = build(words([0, 0.2, " early"], [9, 9.5, " late"]), [new SpeakerTurn(1, 2, "A")]);
  assert.deepEqual(t.segments.map((s) => s.speaker), ["Speaker 1"]);
});

test("without diarization there are no speakers", () => {
  const t = build(words([0, 1, " just"], [1, 2, " text"]), null);
  assert.deepEqual(t.speakers, []);
  assert.deepEqual(t.segments.map((s) => [s.speaker, s.text]), [[null, "just text"]]);
});

test("diarization that found no turns leaves words unattributed", () => {
  assert.equal(build(words([0, 1, " hm"]), []).segments[0].speaker, null);
});

test("one speaker stays in one paragraph across short pauses", () => {
  const t = build(words([0, 1, " One.", 0], [1.5, 2.5, " Two.", 1]));
  assert.deepEqual(t.segments.map((s) => s.text), ["One. Two."]);
});

test("a long pause between whisper segments starts a new paragraph", () => {
  const t = build(words([0, 1, " One.", 0], [5, 6, " Two.", 1]));
  assert.deepEqual(t.segments.map((s) => [s.start, s.end, s.text]), [[0, 1, "One."], [5, 6, "Two."]]);
});

test("a long monologue is split at a whisper segment boundary", () => {
  const long_sentence = Array.from({ length: 120 }, (_, i): [number, number, string, number] => [i * 0.1, i * 0.1 + 0.1, " word", 0]);
  const t = build(words(...long_sentence, [12.0, 12.1, " Next.", 1], [12.1, 12.2, " More.", 1]));
  assert.equal(t.segments.length, 2);
  assert.equal(t.segments[1].text, "Next. More.");
});

test("languages without spaces are joined as given", () => {
  assert.equal(build(words([0, 1, "你"], [1, 2, "好"])).segments[0].text, "你好");
});

test("no words means no segments", () => {
  const t = build([], [new SpeakerTurn(0, 1, "A")]);
  assert.deepEqual(t.segments, []);
  assert.deepEqual(t.speakers, []);
});

test("a transcript survives a round trip through a dict", () => {
  const t = build(words([0, 1, " Hi"], [1, 2, " yo"]), [new SpeakerTurn(0, 1, "A"), new SpeakerTurn(1, 2, "B")], {
    created: "2026-01-01T00:00:00+00:00",
  });
  assert.deepEqual(Transcript.from_dict(t.to_dict()).to_dict(), t.to_dict());
});

test("word timings use Python's exact banker's rounding", () => {
  assert.equal(build(words([0.1235, 0.1235, " x"])).segments[0].words[0].start, 0.123);
  assert.equal(build(words([2.6755, 2.6755, " x"])).segments[0].words[0].start, 2.675);
  assert.equal(build(words([-0.1235, -0.1235, " x"])).segments[0].words[0].start, -0.123);
});

test("the dict form is plain json data", () => {
  const d = build(words([0, 1, " Hi"]), [new SpeakerTurn(0, 1, "A")]).to_dict();
  assert.deepEqual(d.speakers, ["Speaker 1"]);
  const segments = d.segments as Array<Record<string, unknown>>;
  assert.deepEqual(segments[0], {
    start: 0,
    end: 1,
    speaker: "Speaker 1",
    text: "Hi",
    words: [{ start: 0, end: 1, word: " Hi" }],
  });
});

test("custom names replace labels and blank names are ignored", () => {
  const t = build(words([0, 1, " Hi"], [1, 2, " yo"]), [new SpeakerTurn(0, 1, "A"), new SpeakerTurn(1, 2, "B")]);
  const named = t.with_speaker_names({ "Speaker 1": "Alice", "Speaker 2": " " });
  assert.deepEqual(named.speakers, ["Alice", "Speaker 2"]);
  assert.deepEqual(named.segments.map((s) => s.speaker), ["Alice", "Speaker 2"]);
});
