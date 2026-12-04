import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freshModule } from "./support.mjs";

const { newTracker, hear, stateOf, summarize } = await freshModule("signal.js");

const SECOND = 1000;
const SPEECH = 0.3;
const SILENCE = 0;

describe("whether sound is arriving", () => {
  it("waits for the first sound instead of claiming that sound arrives", () => {
    const tracker = newTracker(0);
    assert.equal(stateOf(tracker, 0), "waiting");
    assert.equal(stateOf(tracker, 4 * SECOND), "waiting");
  });

  it("reports no signal when nothing has been heard for 5 seconds", () => {
    assert.equal(stateOf(newTracker(0), 5 * SECOND), "no-signal");
  });

  it("is receiving while sound was heard in the last second and a half", () => {
    const tracker = hear(newTracker(0), SPEECH, 10 * SECOND);
    assert.equal(stateOf(tracker, 10 * SECOND), "receiving");
    assert.equal(stateOf(tracker, 11 * SECOND), "receiving");
  });

  it("is quiet in a pause, and reports no signal once the pause is 5 seconds long", () => {
    const tracker = hear(newTracker(0), SPEECH, 10 * SECOND);
    assert.equal(stateOf(tracker, 12 * SECOND), "quiet");
    assert.equal(stateOf(tracker, 15 * SECOND), "no-signal");
  });

  it("does not count a hiss as sound", () => {
    const tracker = hear(newTracker(0), 0.01, 3 * SECOND);
    assert.equal(stateOf(tracker, 5 * SECOND), "no-signal");
  });

  it("is too loud while the signal reached the top in the last second, and not after", () => {
    const tracker = hear(newTracker(0), 1.0, 10 * SECOND);
    assert.equal(stateOf(tracker, 10.5 * SECOND), "too-loud");
    assert.equal(stateOf(hear(tracker, SPEECH, 11.5 * SECOND), 11.5 * SECOND), "receiving");
  });

  it("does not change a tracker, so that a frame can be repeated", () => {
    const tracker = newTracker(0);
    hear(tracker, SPEECH, 1 * SECOND);
    assert.equal(stateOf(tracker, 1 * SECOND), "waiting");
  });
});

describe("what the page says about all inputs together", () => {
  const input = (name, kind, state) => ({ name, kind, state });

  it("says only that it records while every input is fine", () => {
    const said = summarize([input("Shared audio", "shared", "receiving"), input("Microphone", "microphone", "quiet")]);
    assert.equal(said.title, "RECORDING");
    assert.equal(said.hint, "");
  });

  it("does not worry about an input that is still waiting for its first sound", () => {
    assert.equal(summarize([input("Microphone", "microphone", "waiting")]).hint, "");
  });

  it("names the shared audio and what to check when it is silent", () => {
    const said = summarize([input("Shared audio", "shared", "no-signal"), input("Microphone", "microphone", "receiving")]);
    assert.equal(said.title, "RECORDING — CHECK SHARED AUDIO");
    assert.match(said.hint, /Shared audio/);
    assert.match(said.hint, /no sound for 5 seconds/);
    assert.match(said.hint, /meeting muted|wrong tab/);
  });

  it("says what to do about a microphone that is silent", () => {
    const said = summarize([input("Microphone", "microphone", "no-signal")]);
    assert.equal(said.title, "RECORDING — CHECK MICROPHONE");
    assert.match(said.hint, /muted|input/);
  });

  it("says what to do about distortion", () => {
    const said = summarize([input("Microphone", "microphone", "too-loud")]);
    assert.equal(said.title, "RECORDING — TOO LOUD");
    assert.match(said.hint, /Microphone is distorting/);
    assert.match(said.hint, /lower/);
  });

  it("says testing instead of recording while the input is only being tested", () => {
    assert.equal(summarize([input("Microphone", "microphone", "receiving")], "TESTING").title, "TESTING");
    const said = summarize([input("Shared audio", "shared", "no-signal")], "TESTING");
    assert.equal(said.title, "TESTING — CHECK SHARED AUDIO");
    assert.match(said.hint, /no sound for 5 seconds/);
  });

  it("reports every problem in the hint", () => {
    const said = summarize([input("Shared audio", "shared", "no-signal"), input("Microphone", "microphone", "too-loud")]);
    assert.match(said.hint, /Shared audio/);
    assert.match(said.hint, /Microphone is distorting/);
  });
});
