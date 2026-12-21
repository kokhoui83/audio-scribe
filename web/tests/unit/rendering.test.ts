// Transcript output formats. The TypeScript port of tests/unit/test_rendering.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FORMATS, render } from "../../src/domain/rendering.ts";
import { SpeakerTurn, Transcript, Word, build_transcript } from "../../src/domain/transcript.ts";
import { throwsWith } from "./support.ts";

const conversation = (): Transcript =>
  build_transcript(
    [new Word(1.0, 1.5, " Hello"), new Word(1.5, 2.25, " there."), new Word(3725.0, 3725.5, " Hi"), new Word(3725.5, 3726.0, " <Bob>.")],
    [new SpeakerTurn(0, 3, "A"), new SpeakerTurn(3700, 3800, "B")],
    { file: "meeting.mp3", language: "en", duration: 3800.0, created: "2026-01-01T10:00:00+00:00" },
  );

const monologue = (): Transcript =>
  build_transcript([new Word(0, 1, " Just"), new Word(1, 2, " me.")], null, { file: "memo.wav", language: "de", duration: 2 });

const empty = (): Transcript => build_transcript([], null, { file: "silence.wav", language: "en", duration: 5 });

test("the supported formats are markdown, text, json, srt and vtt", () => {
  assert.deepEqual(Object.keys(FORMATS).sort(), ["json", "md", "srt", "txt", "vtt"]);
});

test("an unknown format is rejected", () => {
  throwsWith(() => render(conversation(), "docx"), Error);
});

test("markdown has a header and one block per speaker turn", () => {
  const md = render(conversation(), "md");
  assert.ok(md.startsWith("# meeting.mp3\n"));
  assert.ok(md.includes("- **Duration:** 01:03:20"));
  assert.ok(md.includes("- **Language:** en"));
  assert.ok(md.includes("- **Speakers:** 2 (Speaker 1, Speaker 2)"));
  assert.ok(md.includes("**Speaker 1** `[00:00:01]`\n\nHello there.\n"));
  assert.ok(md.includes("**Speaker 2** `[01:02:05]`\n\nHi <Bob>.\n"));
});

test("markdown without speakers carries only a timestamp per block", () => {
  const md = render(monologue(), "md");
  assert.ok(!md.includes("Speakers"));
  assert.ok(md.includes("`[00:00:00]`\n\nJust me.\n"));
  assert.ok(!md.split("---")[1].includes("**"));
});

test("an empty transcript says so", () => {
  assert.ok(render(empty(), "md").includes("_No speech detected._"));
});

test("plain text has one line per turn with time and speaker", () => {
  assert.equal(render(conversation(), "txt"), "[00:00:01] Speaker 1: Hello there.\n\n[01:02:05] Speaker 2: Hi <Bob>.\n");
});

test("plain text without speakers", () => {
  assert.equal(render(monologue(), "txt"), "[00:00:00] Just me.\n");
});

test("json is the transcript with word timings", () => {
  const data = JSON.parse(render(conversation(), "json"));
  assert.equal(data.file, "meeting.mp3");
  assert.deepEqual(data.speakers, ["Speaker 1", "Speaker 2"]);
  assert.deepEqual(data.segments[0].words[0], { start: 1.0, end: 1.5, word: " Hello" });
});

test("non-ascii text is kept readable", () => {
  const t = build_transcript([new Word(0, 1, "你好")], null, { file: "a", language: "zh", duration: 1 });
  assert.ok(render(t, "json").includes("你好"));
});

test("srt numbers cues and prefixes the speaker", () => {
  assert.equal(
    render(conversation(), "srt"),
    "1\n00:00:01,000 --> 00:00:02,250\n[Speaker 1] Hello there.\n\n2\n01:02:05,000 --> 01:02:06,000\n[Speaker 2] Hi <Bob>.\n",
  );
});

test("vtt uses voice tags and escapes markup", () => {
  assert.equal(
    render(conversation(), "vtt"),
    "WEBVTT\n\n00:00:01.000 --> 00:00:02.250\n<v Speaker 1>Hello there.\n\n01:02:05.000 --> 01:02:06.000\n<v Speaker 2>Hi &lt;Bob&gt;.\n",
  );
});

test("long speech is cut into readable cues", () => {
  const ws = Array.from({ length: 60 }, (_, i) => new Word(i * 0.5, i * 0.5 + 0.5, ` word${i}`));
  const t = build_transcript(ws, null, { file: "a", language: "en", duration: 30 });
  const cue_blocks = render(t, "srt").trim().split("\n\n");
  assert.ok(cue_blocks.length > 3);
  for (const cue of cue_blocks) {
    assert.ok(cue.split("\n")[2].length <= 84);
  }
});

test("a cue never has zero length", () => {
  const t = build_transcript([new Word(2.0, 2.0, " Hm")], null, { file: "a", language: "en", duration: 3 });
  assert.ok(render(t, "srt").includes("00:00:02,000 --> 00:00:02,500"));
});

test("empty transcripts give empty subtitles", () => {
  assert.equal(render(empty(), "srt"), "");
  assert.equal(render(empty(), "vtt"), "WEBVTT\n");
});

for (const fmt of Object.keys(FORMATS)) {
  test(`custom names appear in every format (${fmt})`, () => {
    const out = render(conversation(), fmt, { "Speaker 1": "Alice" });
    assert.ok(out.includes("Alice"));
    assert.ok(!out.includes("Speaker 1"));
    assert.ok(out.includes("Speaker 2"));
  });
}

// Python's round() is half-to-even on the exact value, and the two editions
// must emit the same bytes (review finding 10). 0.0625 s and 0.1875 s are
// exactly 62.5 and 187.5 ms, so half-up rounding would give .063 and .188.
test("a subtitle time that is exactly half a millisecond rounds to the even one, as Python does", () => {
  const halves = build_transcript([new Word(0.0625, 0.5, " one"), new Word(0.1875, 0.75, " two")], null, {
    file: "x.wav",
    language: "en",
    duration: 1,
  });
  const srt = render(halves, "srt");
  assert.match(srt, /^00:00:00,062 --> /m);
  const vtt = render(build_transcript([new Word(0.1875, 0.75, " two")], null, { file: "x.wav", language: "en", duration: 1 }), "vtt");
  assert.match(vtt, /00:00:00\.188 --> /);
});
