// The text of a recording so far, and which newly recognised words are kept.
// The TypeScript port of tests/unit/test_draft.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Draft } from "../../src/domain/draft.ts";
import { Word } from "../../src/domain/transcript.ts";
import { approx } from "./support.ts";

const MARGIN = 5.0;

// spec: (start, end, text, recogniser segment).
const words = (...specs: Array<[number, number, string, number]>): Word[] =>
  specs.map(([start, end, text, segment]) => new Word(start, end, text, segment));

const heard = (
  draft: Draft,
  newWords: readonly Word[],
  seconds: number,
  options: { final?: boolean; language?: string | null } = {},
): Draft =>
  draft.extended(newWords, {
    seconds,
    language: options.language === undefined ? "en" : options.language,
    final: options.final ?? false,
    margin: MARGIN,
  });

const TWO_SENTENCES = words(
  [0.0, 1.0, " Good", 0],
  [1.0, 2.0, " morning.", 0],
  [3.0, 4.0, " Shall", 1],
  [4.0, 5.0, " we?", 1],
);

test("a new draft is empty", () => {
  const draft = new Draft();
  assert.equal(draft.position, 0.0);
  assert.equal(draft.text, "");
  assert.deepEqual(draft.words, []);
  assert.equal(draft.language, null);
});

test("sentences that ended before the margin are kept", () => {
  assert.equal(heard(new Draft(), TWO_SENTENCES, 8.0).text, "Good morning.");
});

test("the next pass starts in the pause after the last kept sentence", () => {
  // Between "morning." and "Shall".
  approx(heard(new Draft(), TWO_SENTENCES, 8.0).position, 2.5);
});

test("the cut never reaches into the margin", () => {
  const late = words([0.0, 1.0, " Good", 0], [1.0, 2.0, " morning.", 0], [7.5, 8.0, " Shall", 1]);
  approx(heard(new Draft(), late, 8.0).position, 3.0);
});

test("a sentence is never cut in two", () => {
  const one_sentence = words([0.0, 1.0, " Good", 0], [1.0, 2.0, " morning", 0], [9.0, 9.5, " everyone.", 0]);
  const draft = heard(new Draft(), one_sentence, 10.0);
  assert.equal(draft.text, "");
  assert.equal(draft.position, 0.0);
});

test("nothing is kept while there is less audio than the margin", () => {
  const draft = heard(new Draft(), words([0.0, 1.0, " Hi.", 0]), 4.0);
  assert.equal(draft.text, "");
  assert.equal(draft.position, 0.0);
});

test("when all speech ended before the margin everything is kept", () => {
  const draft = heard(new Draft(), TWO_SENTENCES, 20.0);
  assert.equal(draft.text, "Good morning. Shall we?");
  approx(draft.position, 15.0);
});

test("silence is skipped up to the margin", () => {
  const draft = heard(new Draft(), [], 30.0);
  assert.equal(draft.text, "");
  assert.equal(draft.position, 25.0);
});

test("speech without any sentence end is cut between words after a minute", () => {
  const drone = words(...Array.from({ length: 70 }, (_, i): [number, number, string, number] => [i, i + 0.9, ` w${i}`, 0]));
  const draft = heard(new Draft(), drone, 70.0);
  assert.equal(draft.words[draft.words.length - 1].text, " w64");
  approx(draft.position, 64.95);
});

test("new words are placed after the position", () => {
  const first = heard(new Draft(), TWO_SENTENCES, 8.0);
  const second = heard(first, words([0.5, 1.5, " Shall", 0], [1.5, 2.5, " we?", 0]), 20.0);
  assert.equal(second.text, "Good morning. Shall we?");
  assert.deepEqual(
    second.words.slice(2).map((w) => [w.start, w.end]),
    [[3.0, 4.0], [4.0, 5.0]],
  );
  approx(second.position, 2.5 + 15.0);
});

test("sentences of a later pass stay distinct from earlier ones", () => {
  const first = heard(new Draft(), TWO_SENTENCES, 8.0);
  const second = heard(first, words([0.5, 1.5, " Shall", 0], [1.5, 2.5, " we?", 0]), 20.0);
  assert.deepEqual(second.words.map((w) => w.segment), [0, 0, 1, 1]);
});

test("the language found first is kept", () => {
  const first = heard(new Draft(), TWO_SENTENCES, 8.0, { language: "de" });
  assert.equal(heard(first, [], 1.0, { language: "en" }).language, "de");
  assert.equal(heard(new Draft(), [], 1.0, { language: null }).language, null);
});

// The decoder is told where to start in whole milliseconds. A position
// between two of them would make the audio and the draft drift apart a
// little more with every pass.
test("the position is a whole number of milliseconds and never inside the margin", () => {
  const first = heard(new Draft(), words([0.0, 1.0, " Hi.", 0]), 12.3456789);
  assert.equal(first.position, 7.345); // 12.3456789 - 5.0, rounded down
});

test("the rounding does not add up over passes", () => {
  let draft = new Draft();
  for (let i = 0; i < 10; i += 1) {
    draft = heard(draft, words([0.0, 1.0, " Ok.", 0]), 11.1111111);
  }
  assert.equal(draft.position, Math.round(draft.position * 1000) / 1000);
  approx(draft.position, 10 * 6.1111111, 0.01);
});

test("at the end of the recording every word is kept", () => {
  const draft = heard(new Draft(), TWO_SENTENCES, 5.5, { final: true });
  assert.equal(draft.text, "Good morning. Shall we?");
  assert.equal(draft.position, 5.5);
});

test("a draft survives being stored", () => {
  const draft = heard(heard(new Draft(), TWO_SENTENCES, 8.0), TWO_SENTENCES, 20.0);
  const restored = Draft.from_dict(draft.to_dict());
  assert.deepEqual(restored.to_dict(), draft.to_dict());
  assert.deepEqual(restored.words.map((w) => w.segment), draft.words.map((w) => w.segment));
});

test("nothing stored is an empty draft", () => {
  assert.deepEqual(Draft.from_dict(null).to_dict(), new Draft().to_dict());
});
