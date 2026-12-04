import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { button, freshModule, job, openPage, order, rowOf, serve } from "./support.mjs";

describe("the table of jobs", () => {
  let refreshJobs;
  const listed = (...list) => { serve({ "/api/jobs": { jobs: list }, "/api/jobs?archived=true": { jobs: [] } }); return refreshJobs(); };

  beforeEach(async () => {
    openPage();
    const library = await freshModule("library.js");
    ({ refreshJobs } = library);
    library.initLibrary();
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
      button("b", "archive").focus();
      const focused = document.activeElement;
      await listed(job("a", { status: "processing", progress: 0.5 }), job("b"));
      assert.equal(document.activeElement, focused);
    });

    it("returns to the same action when its own row is replaced", async () => {
      await listed(job("a"), job("b"));
      button("b", "archive").focus();
      const old = document.activeElement;
      await listed(job("a"), job("b", { num_speakers: 3 }));
      assert.notEqual(document.activeElement, old);
      assert.equal(document.activeElement, button("b", "archive"));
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
      assert.deepEqual(names, ["View meeting.mp3", "Re-run meeting.mp3", "Archive meeting.mp3"]);
    });

    it("depend on the state of the job", async () => {
      await listed(job("q", { status: "queued" }), job("f", { status: "failed", error: "boom" }));
      const actions = (id) => [...rowOf(id).querySelectorAll("button")].map((b) => b.dataset.action);
      assert.deepEqual(actions("q"), ["cancel"]);
      assert.deepEqual(actions("f"), ["retry", "archive"]);
    });
  });

  it("shows a job that is still being recorded as recording", async () => {
    await listed(job("r", { status: "processing", recording: true }));
    assert.match(rowOf("r").textContent, /recording/);
    assert.equal(rowOf("r").querySelector("[role=progressbar]"), null);
  });

  it("shows why a job failed", async () => {
    await listed(job("f", { status: "failed", error: "cannot decode" }));
    assert.match(rowOf("f").textContent, /cannot decode/);
  });

  describe("the tape", () => {
    const tape = (id) => rowOf(id).querySelector(".tape");
    const words = (element) => element.textContent.replace(/\s+/g, " ").trim();

    it("carries the name, size, language and speakers of an uploaded file", async () => {
      await listed(job("m", { filename: "meeting.mp3", size_bytes: 13002342, language: "en", num_speakers: 5 }));
      assert.equal(tape("m").querySelector(".tape-name").textContent, "meeting.mp3");
      assert.equal(words(tape("m").querySelector(".tape-specs")), "12.4 MB · EN · 5 speakers");
    });

    it("says speaker, not speakers, for one", async () => {
      await listed(job("m", { num_speakers: 1 }));
      assert.match(words(tape("m").querySelector(".tape-specs")), /1 speaker$/);
    });

    it("names a recording by the time it was made, and keeps the file name in the tooltip", async () => {
      await listed(job("r", { source: "recording", filename: "Recording 2026-12-04 16-16-54.webm" }));
      assert.match(tape("r").querySelector(".tape-name").textContent, /^Recording /);
      assert.doesNotMatch(tape("r").querySelector(".tape-name").textContent, /webm/);
      assert.equal(tape("r").title, "Recording 2026-12-04 16-16-54.webm");
    });

    it("says where a job came from", async () => {
      await listed(job("u", { source: "upload" }), job("r", { source: "recording" }), job("i", { source: "folder" }));
      const kind = (id) => tape(id).querySelector(".tape-kind").textContent;
      assert.deepEqual([kind("u"), kind("r"), kind("i")], ["upload", "recording", "inbox"]);
    });

    it("says that language and speakers are being detected while the job waits or runs", async () => {
      await listed(job("q", { status: "queued", language: null, num_speakers: null }),
                   job("p", { status: "processing", language: null, num_speakers: null }));
      for (const id of ["q", "p"]) assert.match(words(tape(id).querySelector(".tape-specs")), /1\.0 MB · detecting…$/);
    });

    it("has a dash for what a failed job never learned", async () => {
      await listed(job("f", { status: "failed", language: null, num_speakers: null, error: "boom" }));
      assert.match(words(tape("f").querySelector(".tape-specs")), /1\.0 MB · —$/);
    });

    it("shows the state of the job on the label, for the colour of its stripe and the turning of its reels", async () => {
      await listed(job("a", { status: "done" }), job("b", { status: "processing" }), job("c", { status: "cancelled" }));
      assert.deepEqual(["a", "b", "c"].map((id) => tape(id).dataset.state), ["done", "processing", "cancelled"]);
    });

    it("is not read out a second time next to the information about the job", async () => {
      await listed(job("a", { filename: "meeting.mp3" }));
      assert.equal(rowOf("a").querySelectorAll(".tape svg[aria-hidden=true], .tape [aria-hidden=true]").length > 0, true);
    });
  });

  describe("beside the tape", () => {
    const info = (id) => rowOf(id).querySelector(".info").textContent.replace(/\s+/g, " ").trim();
    const word = (id) => rowOf(id).querySelector("[class^='status-']");

    it("gives the state in a word that is the status itself", async () => {
      await listed(job("a", { status: "done" }), job("b", { status: "queued" }));
      assert.equal(word("a").textContent, "done");
      assert.equal(word("a").className, "status-done");
      assert.equal(word("b").textContent, "queued");
    });

    it("shows how far a job has come, and what it is doing", async () => {
      await listed(job("p", { status: "processing", progress: 0.65, stage: "identifying speakers", started_at: "2026-01-01T10:00:00Z" }));
      const bar = rowOf("p").querySelector("[role=progressbar]");
      assert.equal(bar.getAttribute("aria-valuenow"), "65");
      assert.match(info("p"), /identifying speakers/i);
      assert.match(info("p"), /65%/);
    });

    it("shows the length of the audio and when the job was added, for a finished job", async () => {
      await listed(job("d", { duration_s: 3141 }));
      assert.match(info("d"), /52:21 of audio/);
    });

    it("says next in line for the job a worker takes next", async () => {
      await listed(job("q", { status: "queued", queue_position: 1 }));
      assert.match(info("q"), /Next in line/);
    });

    it("says how many jobs are ahead", async () => {
      await listed(job("q2", { status: "queued", queue_position: 2 }), job("q4", { status: "queued", queue_position: 4 }));
      assert.match(info("q2"), /1 job ahead of this one/);
      assert.match(info("q4"), /3 jobs ahead of this one/);
    });

    it("says nothing about a place when the job has none", async () => {
      await listed(job("q", { status: "queued", queue_position: null }));
      assert.doesNotMatch(info("q"), /ahead|Next in line/);
    });

    it("tells how often a failed job was tried", async () => {
      await listed(job("f", { status: "failed", error: "cannot decode", attempts: 1 }), job("g", { status: "failed", error: "boom", attempts: 3 }));
      assert.match(info("f"), /tried 1 time\b/);
      assert.match(info("g"), /tried 3 times/);
    });

    it("keeps saying that a retry is pending", async () => {
      await listed(job("q", { status: "queued", attempts: 1, max_attempts: 3 }));
      assert.match(info("q"), /retry 2 of 3 pending/);
    });
  });

  describe("the actions", () => {
    const slots = (id) => [...rowOf(id).querySelector(".actions").children].map((slot) => slot.querySelector("button")?.dataset.action ?? null);

    it("are always in the same three places, so that the buttons do not move from row to row", async () => {
      await listed(job("d", { status: "done" }), job("q", { status: "queued" }), job("f", { status: "failed", error: "x" }),
                   job("p", { status: "processing" }));
      assert.deepEqual(slots("d"), ["view", "retry", "archive"]);
      assert.deepEqual(slots("q"), [null, "cancel", null]);
      assert.deepEqual(slots("f"), [null, "retry", "archive"]);
      assert.deepEqual(slots("p"), [null, "cancel", null]);
    });

    it("show archive as an icon with the name of the file for its label", async () => {
      await listed(job("a", { filename: "meeting.mp3" }));
      const box = button("a", "archive");
      assert.equal(box.textContent.trim(), "");
      assert.equal(box.getAttribute("aria-label"), "Archive meeting.mp3");
      assert.equal(box.title, "Archive");
    });

    it("archive a job at once, without asking, because nothing is lost", async () => {
      const requests = serve({ "/api/jobs": { jobs: [job("a")] }, "/api/jobs?archived=true": { jobs: [] }, "/api/jobs/a/archive": { body: {} } });
      await refreshJobs();
      globalThis.confirm = () => { throw new Error("must not ask"); };
      button("a", "archive").click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(requests.includes("POST /api/jobs/a/archive"), requests.join());
    });
  });

  describe("in the archive", () => {
    const slots = (id) => [...rowOf(id).querySelector(".actions").children].map((slot) => slot.querySelector("button")?.dataset.action ?? null);
    const inArchive = async (...list) => {
      const requests = serve({ "/api/jobs": { jobs: [] }, "/api/jobs?archived=true": { jobs: list },
                               "/api/jobs/a/restore": { body: {} }, "/api/jobs/a": { status: 204 } });
      await refreshJobs();
      document.querySelector('#tabs [data-period="archive"]').click();
      return requests;
    };
    const asked = () => document.getElementById("erase");
    const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

    it("every job has the same three places: view, restore and delete for good", async () => {
      await inArchive(job("a", { archived_at: "2026-01-02T10:00:00Z" }), job("b", { status: "failed", archived_at: "2026-01-02T10:00:00Z" }));
      assert.deepEqual(slots("a"), ["view", "restore", "delete"]);
      assert.deepEqual(slots("b"), [null, "restore", "delete"]);
    });

    it("name the file in the labels of the buttons", async () => {
      await inArchive(job("a", { filename: "meeting.mp3", archived_at: "2026-01-02T10:00:00Z" }));
      assert.equal(button("a", "restore").getAttribute("aria-label"), "Restore meeting.mp3");
      assert.equal(button("a", "delete").getAttribute("aria-label"), "Delete meeting.mp3 permanently");
    });

    it("put a job back with one press", async () => {
      const requests = await inArchive(job("a", { archived_at: "2026-01-02T10:00:00Z" }));
      button("a", "restore").click();
      await wait();
      assert.ok(requests.includes("POST /api/jobs/a/restore"), requests.join());
    });

    it("say what will be erased before deleting, and delete nothing when the user gives up", async () => {
      const requests = await inArchive(job("a", { filename: "standup.mp3", size_bytes: 13002342, outputs: ["output/standup.md", "output/standup.txt"],
                                                  archived_at: "2026-01-02T10:00:00Z" }));
      button("a", "delete").click();
      await wait();
      assert.equal(asked().open, true);
      assert.match(asked().textContent, /standup\.mp3/);
      assert.match(asked().textContent, /12\.4 MB/);
      assert.match(asked().textContent, /standup\.md, standup\.txt/);
      assert.match(asked().textContent, /cannot be undone/);
      document.getElementById("erase-cancel").click();
      await wait();
      assert.equal(asked().open, false);
      assert.equal(requests.includes("DELETE /api/jobs/a"), false);
    });

    it("delete the job only after the user has agreed", async () => {
      const requests = await inArchive(job("a", { archived_at: "2026-01-02T10:00:00Z" }));
      button("a", "delete").click();
      await wait();
      assert.equal(requests.includes("DELETE /api/jobs/a"), false);
      document.getElementById("erase-confirm").click();
      await wait();
      assert.ok(requests.includes("DELETE /api/jobs/a"), requests.join());
      assert.equal(asked().open, false);
    });

    it("do not mention transcripts when a job has none", async () => {
      await inArchive(job("a", { status: "failed", outputs: [], archived_at: "2026-01-02T10:00:00Z" }));
      button("a", "delete").click();
      await wait();
      assert.doesNotMatch(asked().textContent, /transcript/);
    });
  });
});
