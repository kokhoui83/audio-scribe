import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { button, freshModule, job, openPage, order, rowOf, serve } from "./support.mjs";

describe("the table of jobs", () => {
  let jobs;
  let refreshJobs;
  const listed = (...list) => { serve({ "/api/jobs": { jobs: list } }); return refreshJobs(); };

  beforeEach(async () => {
    openPage();
    ({ refreshJobs } = await freshModule("jobs.js"));
  });

  it("shows one row per job, in the order of the list", async () => {
    await listed(job("b"), job("a"), job("c"));
    assert.deepEqual(order(), ["b", "a", "c"]);
  });

  it("says so when there are no jobs", async () => {
    await listed();
    assert.equal(document.getElementById("empty").hidden, false);
    await listed(job("a"));
    assert.equal(document.getElementById("empty").hidden, true);
  });

  it("keeps a row, as the same element, while its job has not changed", async () => {
    await listed(job("a"), job("b"));
    const before = rowOf("a");
    await listed(job("a"), job("b"));
    assert.equal(rowOf("a"), before);
  });

  it("replaces only the row of the job that changed", async () => {
    await listed(job("a", { status: "processing", progress: 0.1 }), job("b"));
    const [a, b] = [rowOf("a"), rowOf("b")];
    await listed(job("a", { status: "processing", progress: 0.2 }), job("b"));
    assert.notEqual(rowOf("a"), a);
    assert.equal(rowOf("b"), b);
  });

  it("removes the row of a job that is gone", async () => {
    await listed(job("a"), job("b"));
    await listed(job("b"));
    assert.deepEqual(order(), ["b"]);
  });

  it("follows a change of order without replacing the rows", async () => {
    await listed(job("a"), job("b"));
    const [a, b] = [rowOf("a"), rowOf("b")];
    await listed(job("b"), job("a"));
    assert.deepEqual(order(), ["b", "a"]);
    assert.equal(rowOf("a"), a);
    assert.equal(rowOf("b"), b);
  });

  it("leaves the table as it is when the server cannot be reached", async () => {
    await listed(job("a"));
    serve({ "/api/jobs": new Error("offline") });
    await refreshJobs();
    assert.deepEqual(order(), ["a"]);
  });

  describe("keyboard focus", () => {
    it("stays on a button while another job changes", async () => {
      await listed(job("a", { status: "processing" }), job("b"));
      button("b", "delete").focus();
      const focused = document.activeElement;
      await listed(job("a", { status: "processing", progress: 0.5 }), job("b"));
      assert.equal(document.activeElement, focused);
    });

    it("returns to the same action when its own row is replaced", async () => {
      await listed(job("a"), job("b"));
      button("b", "delete").focus();
      const old = document.activeElement;
      await listed(job("a"), job("b", { num_speakers: 3 }));
      assert.notEqual(document.activeElement, old);
      assert.equal(document.activeElement, button("b", "delete"));
    });

    it("goes to the first button of the row when the action no longer exists", async () => {
      await listed(job("a", { status: "queued" }));
      button("a", "cancel").focus();
      await listed(job("a", { status: "done" }));
      assert.equal(document.activeElement, button("a", "view"));
    });

    it("is not taken from something outside the table", async () => {
      await listed(job("a"));
      const language = document.getElementById("language");
      language.focus();
      await listed(job("a", { num_speakers: 5 }));
      assert.equal(document.activeElement, language);
    });
  });

  describe("buttons", () => {
    it("are named after the file they act on", async () => {
      await listed(job("meeting", { filename: "meeting.mp3" }));
      const names = [...rowOf("meeting").querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
      assert.deepEqual(names, ["View meeting.mp3", "Re-run meeting.mp3", "Delete meeting.mp3"]);
    });

    it("depend on the state of the job", async () => {
      await listed(job("q", { status: "queued" }), job("f", { status: "failed", error: "boom" }));
      const actions = (id) => [...rowOf(id).querySelectorAll("button")].map((b) => b.dataset.action);
      assert.deepEqual(actions("q"), ["cancel", "delete"]);
      assert.deepEqual(actions("f"), ["retry", "delete"]);
    });
  });

  it("shows a job that is still being recorded as recording", async () => {
    await listed(job("r", { status: "processing", recording: true }));
    assert.match(rowOf("r").textContent, /recording/);
    assert.equal(rowOf("r").querySelector("progress"), null);
  });

  it("shows why a job failed", async () => {
    await listed(job("f", { status: "failed", error: "cannot decode" }));
    assert.match(rowOf("f").textContent, /cannot decode/);
  });
});
