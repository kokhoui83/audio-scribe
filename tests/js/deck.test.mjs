import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage } from "./support.mjs";

const SECOND = 1000;

// A clock and a frame loop that the test turns by hand, and microphones whose loudness the test sets.
function bench() {
  const bench = { time: 0, queued: null, peaks: {}, closed: [] };
  bench.env = {
    now: () => bench.time,
    schedule: (callback) => { bench.queued = callback; return 1; },
    cancel: () => { bench.queued = null; },
    reader: (input) => ({ peak: () => bench.peaks[input.name] ?? 0, close: () => bench.closed.push(input.name) }),
  };
  bench.frameAt = (seconds) => { bench.time = seconds * SECOND; const callback = bench.queued; bench.queued = null; callback(bench.time); };
  return bench;
}

const inputs = [
  { name: "Shared audio", kind: "shared", detail: "Teams – Weekly sync", stream: {} },
  { name: "Microphone", kind: "microphone", detail: "Jabra SPEAK 510", stream: {} },
];
const strip = (name) => document.querySelector(`.strip[data-input="${name}"]`);
const signal = (name) => strip(name).querySelector(".sig").textContent.trim();
const text = (id) => document.getElementById(id).textContent;

describe("the strips of the recording deck", () => {
  let showIdleStrips, startMeters, test;

  beforeEach(async () => {
    openPage();
    ({ showIdleStrips, startMeters } = await freshModule("meters.js"));
    test = bench();
  });

  it("shows a dimmed strip with no input for every chosen input before recording", () => {
    showIdleStrips([{ name: "Shared audio" }, { name: "Microphone" }]);
    assert.equal(document.querySelectorAll(".strip").length, 2);
    assert.equal(signal("Shared audio"), "NO INPUT");
    assert.equal(strip("Microphone").dataset.signal, "none");
  });

  it("shows the device each input comes from", () => {
    startMeters(inputs, "RECORDING", test.env);
    assert.match(strip("Microphone").textContent, /Jabra SPEAK 510/);
  });

  it("says receiving for the input that has sound and waiting for the one that has not", () => {
    startMeters(inputs, "RECORDING", test.env);
    test.peaks["Microphone"] = 0.4;
    test.frameAt(1);
    assert.equal(signal("Microphone"), "RECEIVING");
    assert.equal(signal("Shared audio"), "WAITING");
    assert.equal(strip("Microphone").dataset.signal, "receiving");
  });

  it("moves the needle and lights the peak bar with the level", () => {
    startMeters(inputs, "RECORDING", test.env);
    test.peaks["Microphone"] = 0.9;
    test.frameAt(1);
    const mic = strip("Microphone");
    assert.notEqual(mic.querySelector(".needle").getAttribute("transform"), strip("Shared audio").querySelector(".needle").getAttribute("transform"));
    assert.ok(mic.querySelectorAll(".peak i.on").length > 0);
    assert.equal(strip("Shared audio").querySelectorAll(".peak i.on").length, 0);
  });

  it("reports a silent shared tab on the page when the microphone still hears", () => {
    startMeters(inputs, "RECORDING", test.env);
    for (let t = 1; t <= 6; t++) { test.peaks["Microphone"] = 0.3; test.frameAt(t); }
    assert.equal(signal("Shared audio"), "NO SIGNAL");
    assert.equal(signal("Microphone"), "RECEIVING");
    assert.equal(text("state-text"), "RECORDING — CHECK SHARED AUDIO");
    assert.match(text("signal-hint"), /Shared audio: no sound for 5 seconds/);
  });

  it("takes the warning back when the sound returns", () => {
    startMeters(inputs, "RECORDING", test.env);
    for (let t = 1; t <= 6; t++) test.frameAt(t);
    assert.equal(signal("Shared audio"), "NO SIGNAL");
    test.peaks["Shared audio"] = 0.3;
    test.peaks["Microphone"] = 0.3;
    test.frameAt(7);
    assert.equal(signal("Shared audio"), "RECEIVING");
    assert.equal(text("signal-hint"), "");
    assert.equal(text("state-text"), "RECORDING");
  });

  it("reports distortion", () => {
    startMeters(inputs.slice(1), "RECORDING", test.env);
    test.peaks["Microphone"] = 1;
    test.frameAt(1);
    assert.equal(signal("Microphone"), "TOO LOUD");
    assert.equal(text("state-text"), "RECORDING — TOO LOUD");
  });

  it("does not report a warning because the page was hidden for a while", () => {
    startMeters(inputs.slice(1), "RECORDING", test.env);
    test.peaks["Microphone"] = 0.3;
    test.frameAt(1);
    test.peaks["Microphone"] = 0;
    test.frameAt(31);  // no frames came while the tab was in the background, so nothing is known about those seconds
    assert.notEqual(signal("Microphone"), "NO SIGNAL");
  });

  it("says testing instead of recording when the inputs are only being tested", () => {
    const stop = startMeters(inputs, "TESTING", test.env);
    assert.equal(text("state-text"), "TESTING");
    for (let t = 1; t <= 6; t++) test.frameAt(t);
    assert.equal(text("state-text"), "TESTING — CHECK SHARED AUDIO");
    stop();
    assert.equal(text("state-text"), "READY");
  });

  it("goes back to dimmed strips and releases the inputs when the recording stops", () => {
    const stop = startMeters(inputs, "RECORDING", test.env);
    test.peaks["Microphone"] = 0.4;
    test.frameAt(1);
    stop();
    assert.equal(signal("Microphone"), "NO INPUT");
    assert.equal(text("state-text"), "READY");
    assert.equal(text("signal-hint"), "");
    assert.deepEqual(test.closed.sort(), ["Microphone", "Shared audio"]);
    assert.equal(test.queued, null, "no frame is left scheduled");
  });
});
