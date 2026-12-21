// QR-14: the page writes errors, warnings and key events to the browser console, each line starting with
// "scribe:", and nothing for the regular refresh. Recording started and stopped need a real MediaRecorder;
// the browser journeys check those (tests/e2e, web/tests/e2e).

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { freshModule, job, openPage, serve } from "./support.mjs";

// Replaces the console's three methods with a recorder of [level, text] per line; returns the undo.
function captureConsole(lines) {
  const saved = { info: console.info, warn: console.warn, error: console.error };
  for (const level of Object.keys(saved)) console[level] = (...args) => lines.push([level, args.join(" ")]);
  return () => Object.assign(console, saved);
}

let lines;
let restoreConsole;
beforeEach(() => { openPage(); lines = []; restoreConsole = captureConsole(lines); });
afterEach(() => restoreConsole());

describe("the console log", () => {
  it("writes each level with the scribe: prefix", async () => {
    const { logInfo, logWarning, logError } = await freshModule("log.js");
    logInfo("one");
    logWarning("two");
    logError("three");
    assert.deepEqual(lines, [["info", "scribe: one"], ["warn", "scribe: two"], ["error", "scribe: three"]]);
  });
});

describe("errors", () => {
  it("a problem shown on the page is logged as an error, once", async () => {
    const { showProblem } = await freshModule("problems.js");
    showProblem("interview.mp3: the file is too large");
    showProblem("interview.mp3: the file is too large");  // already shown: not shown or logged again
    assert.deepEqual(lines, [["error", "scribe: interview.mp3: the file is too large"]]);
  });
});

describe("the service's state", () => {
  const worker = (fields = {}) => ({ id: "w1", alive: true, status: "ready", device: "cpu", speech_model: "tiny", ...fields });
  const healthy = (fields = {}) => ({ status: "ok", formats: ["md"], jobs: {}, workers: [worker()], ...fields });
  let refreshHealth;
  beforeEach(async () => { ({ refreshHealth } = await freshModule("status.js")); });

  it("a ready worker is logged once, and a steady page logs nothing more", async () => {
    serve({ "/api/health": healthy() });
    await refreshHealth();
    await refreshHealth();
    await refreshHealth();
    assert.deepEqual(lines, [["info", "scribe: worker w1 ready: cpu · tiny"]]);
  });

  it("a lost connection is a warning, and its return a line of its own", async () => {
    serve({ "/api/health": healthy() });
    await refreshHealth();
    serve({ "/api/health": new Error("offline") });
    await refreshHealth();
    await refreshHealth();
    serve({ "/api/health": healthy() });
    await refreshHealth();
    assert.deepEqual(lines.slice(1), [
      ["warn", "scribe: The page cannot reach the server. What is shown may be out of date; it keeps trying."],
      ["info", "scribe: resolved: The page cannot reach the server. What is shown may be out of date; it keeps trying."],
    ]);
  });

  it("a worker that cannot start is a warning", async () => {
    serve({ "/api/health": healthy({ workers: [worker({ status: "error", message: "HF_TOKEN is not set" })] }) });
    await refreshHealth();
    assert.deepEqual(lines, [["warn", "scribe: Worker cannot start: HF_TOKEN is not set"]]);
  });
});

describe("jobs", () => {
  // showLibrary gets every job in play and the archive, whichever tab is open.
  let showLibrary;
  beforeEach(async () => { ({ showLibrary } = await freshModule("library.js")); });

  it("the jobs already there when the page opens are not logged", () => {
    showLibrary([job("a"), job("b", { status: "failed", error: "boom" })]);
    assert.deepEqual(lines, []);
  });

  it("a job that finishes or fails while the page is open is logged once", () => {
    showLibrary([job("a", { status: "processing" }), job("b", { status: "queued" })]);
    showLibrary([job("a"), job("b", { status: "failed", error: "not audio" })]);
    showLibrary([job("a"), job("b", { status: "failed", error: "not audio" })]);
    assert.deepEqual(lines, [["info", "scribe: done: a.mp3"], ["error", "scribe: failed: b.mp3: not audio"]]);
  });

  it("a new job that is already done when first seen is logged", () => {
    showLibrary([]);
    showLibrary([job("a")]);
    assert.deepEqual(lines, [["info", "scribe: done: a.mp3"]]);
  });

  it("a finished job put back from the archive is not logged as finishing", () => {
    showLibrary([], new Date(), [job("a", { archived_at: "2026-01-02T10:00:00Z" })]);
    showLibrary([job("a")], new Date(), []);
    assert.deepEqual(lines, []);
  });

  it("a job re-run after it finished is logged when it finishes again", () => {
    showLibrary([job("a")]);
    showLibrary([job("a", { status: "queued" })]);
    showLibrary([job("a")]);
    assert.deepEqual(lines, [["info", "scribe: done: a.mp3"]]);
  });
});

describe("uploads", () => {
  it("each file sent is logged", async () => {
    serve({ "/api/jobs": { status: 201, body: job("a") }, "/api/health": {}, "/api/jobs/": [] });
    const { initUpload } = await freshModule("upload.js");
    initUpload();
    const input = document.getElementById("file");
    const file = new File(["x"], "interview.mp3", { type: "audio/mpeg" });
    Object.defineProperty(input, "files", { value: [file] });
    input.onchange({ target: input });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(lines.filter(([level]) => level === "info"), [["info", "scribe: submitted: interview.mp3"]]);
  });
});
