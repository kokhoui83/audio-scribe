import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage } from "./support.mjs";

const microphone = { name: "Microphone", kind: "microphone", detail: "Default", stream: {} };
const shared = { name: "Shared audio", kind: "shared", detail: "tab", stream: {} };
const sourceOf = (...inputs) => ({ stream: {}, release: [], inputs, sharing: inputs.some((i) => i.kind === "shared") ? { ended: false, onEnded: () => {} } : undefined });

const key = () => document.getElementById("test");
const note = () => document.getElementById("record-note").textContent;
const pressed = () => key().getAttribute("aria-pressed");

// Fakes for what needs a browser: opening an input, watching it, releasing it. The test says what each does.
function bench() {
  const calls = { opened: 0, sources: [], watched: [], stopped: 0, released: [], problems: [] };
  const bench = {
    calls, chosen: [microphone], next: () => sourceOf(microphone), gate: null,
    deps: {
      open: async () => { calls.opened++; if (bench.gate) await bench.gate; const source = bench.next(); calls.sources.push(source); return source; },
      startMeters: (inputs, verb) => { calls.watched.push([inputs.map((i) => i.name), verb]); return () => { calls.stopped++; }; },
      chosenInputs: () => bench.chosen,
      release: (source) => calls.released.push(source),
      showProblem: (message) => calls.problems.push(message),
    },
  };
  return bench;
}

describe("testing the input without recording", () => {
  let createInputTest, test, b;
  beforeEach(async () => {
    openPage();
    ({ createInputTest } = await freshModule("inputtest.js"));
    b = bench();
    test = createInputTest(b.deps);
  });

  it("opens the chosen source and watches its inputs when the key is pressed", async () => {
    await test.toggle();
    assert.equal(b.calls.opened, 1);
    assert.deepEqual(b.calls.watched, [[["Microphone"], "TESTING"]]);
    assert.equal(test.isTesting(), true);
    assert.equal(pressed(), "true");
    assert.equal(document.getElementById("deck").classList.contains("testing"), true);
    assert.match(note(), /nothing is recorded/i);
  });

  it("stops watching and releases the source when the key is pressed again", async () => {
    await test.toggle();
    const source = b.calls.released.length;
    await test.toggle();
    assert.equal(b.calls.stopped, 1);
    assert.equal(b.calls.released.length, source + 1);
    assert.equal(test.isTesting(), false);
    assert.equal(pressed(), "false");
    assert.equal(document.getElementById("deck").classList.contains("testing"), false);
    assert.match(note(), /Transcription starts while you record/);
  });

  it("says why the input cannot be tested, and stays off", async () => {
    test = createInputTest({ ...b.deps, open: async () => { throw new Error("Permission denied"); } });
    await test.toggle();
    assert.deepEqual(b.calls.problems, ["The input cannot be tested: Permission denied"]);
    assert.equal(test.isTesting(), false);
    assert.equal(pressed(), "false");
  });

  it("says why next to the keys, where the user is looking, and not only in the problems at the top", async () => {
    test = createInputTest({ ...b.deps, open: async () => { throw new Error("The shared tab has no audio."); } });
    await test.toggle();
    assert.match(note(), /The input cannot be tested: The shared tab has no audio\./);
    await test.toggle();
    assert.match(note(), /The input cannot be tested/);
  });

  it("goes back to the usual note once a test runs and stops", async () => {
    let fail = true;
    test = createInputTest({ ...b.deps, open: async () => { if (fail) throw new Error("no"); return sourceOf(microphone); } });
    await test.toggle();
    fail = false;
    await test.toggle();
    assert.match(note(), /nothing is recorded/i);
    await test.toggle();
    assert.match(note(), /Transcription starts while you record/);
  });

  it("ignores a second press while the source is still being opened", async () => {
    let open;
    b.gate = new Promise((resolve) => { open = resolve; });
    const first = test.toggle();
    await test.toggle();
    open();
    await first;
    assert.equal(b.calls.opened, 1);
    assert.equal(test.isTesting(), true);
  });

  it("hands the open source to the recording without releasing it", async () => {
    await test.toggle();
    const released = b.calls.released.length;
    const source = test.adopt();
    assert.equal(source.inputs[0].name, "Microphone");
    assert.equal(b.calls.released.length, released);
    assert.equal(b.calls.stopped, 1);
    assert.equal(test.isTesting(), false);
    assert.equal(pressed(), "false");
  });

  it("has nothing to hand over when no test runs", () => {
    assert.equal(test.adopt(), null);
  });

  it("stops, and says so, when the sharing is ended from the browser", async () => {
    b.chosen = [shared];
    b.next = () => sourceOf(shared);
    await test.toggle();
    b.calls.sources[0].sharing.onEnded();
    assert.equal(test.isTesting(), false);
    assert.equal(b.calls.stopped, 1);
    assert.deepEqual(b.calls.released, [b.calls.sources[0]]);
    assert.match(note(), /sharing ended/i);
  });

  describe("when what is recorded is changed during a test", () => {
    it("restarts on the new microphone, which asks the user nothing", async () => {
      await test.toggle();
      await test.sourceChanged();
      assert.equal(b.calls.opened, 2);
      assert.equal(b.calls.stopped, 1);
      assert.equal(test.isTesting(), true);
    });

    it("stops instead when shared audio is involved, because it would ask for the share again", async () => {
      b.chosen = [shared, microphone];
      b.next = () => sourceOf(shared, microphone);
      await test.toggle();
      await test.sourceChanged();
      assert.equal(b.calls.opened, 1);
      assert.equal(test.isTesting(), false);
      assert.match(note(), /press Test/i);
    });

    it("stops when the user changes from a microphone to a meeting", async () => {
      await test.toggle();
      b.chosen = [shared];
      await test.sourceChanged();
      assert.equal(b.calls.opened, 1);
      assert.equal(test.isTesting(), false);
    });

    it("does nothing, and says so, when no test is running", async () => {
      assert.equal(await test.sourceChanged(), false);
      assert.equal(b.calls.opened, 0);
    });
  });
});
