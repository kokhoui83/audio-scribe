import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, job, openPage, order, serve } from "./support.mjs";

const NOW = new Date(2026, 11, 4, 16, 20);
const at = (days, hour = 12) => new Date(2026, 11, 4 - days, hour, 0).toISOString();
const made = (id, days, fields = {}) => job(id, { created_at: at(days), ...fields });

const text = (id) => document.getElementById(id).textContent.replace(/\s+/g, " ").trim();
const tab = (period) => document.querySelector(`#tabs [data-period="${period}"]`);
const chip = (name) => document.querySelector(`#chips [data-chip="${name}"]`);
const count = (element) => element.querySelector(".count").textContent;

describe("the tabs and filters of the job list", () => {
  let showLibrary, initLibrary, refreshJobs;
  const show = (...jobs) => showLibrary(jobs, NOW);

  beforeEach(async () => {
    openPage();
    ({ showLibrary, initLibrary, refreshJobs } = await freshModule("library.js"));
    initLibrary();
  });

  describe("tabs", () => {
    it("has one tab for each period, as a tab list", () => {
      assert.equal(document.getElementById("tabs").getAttribute("role"), "tablist");
      assert.deepEqual([...document.querySelectorAll("#tabs [role=tab]")].map((t) => t.dataset.period),
                       ["today", "yesterday", "lastweek", "lastmonth", "older", "archive"]);
    });

    it("counts the jobs of each period", () => {
      show(made("a", 0), made("b", 0), made("c", 1), made("d", 20));
      assert.deepEqual(["today", "yesterday", "lastweek", "lastmonth", "older"].map((p) => count(tab(p))), ["2", "1", "0", "1", "0"]);
    });

    it("shows the tab of the newest period that holds jobs, when the user has not chosen", () => {
      show(made("a", 3), made("b", 40));
      assert.equal(tab("lastweek").getAttribute("aria-selected"), "true");
      assert.deepEqual(order(), ["a"]);
    });

    it("shows only the jobs of the chosen tab, and stays on it when the list is refreshed", () => {
      const jobs = [made("a", 0), made("b", 1), made("c", 1)];
      show(...jobs);
      tab("yesterday").click();
      assert.deepEqual(order(), ["b", "c"]);
      show(...jobs, made("d", 0));
      assert.deepEqual(order(), ["b", "c"]);
      assert.equal(tab("yesterday").getAttribute("aria-selected"), "true");
    });

    it("dims a tab without jobs with a class of its own, not the one that styles the empty message", () => {
      show(made("a", 0));
      assert.equal(tab("yesterday").classList.contains("vacant"), true);
      assert.equal(tab("yesterday").classList.contains("empty"), false);
      assert.equal(tab("today").classList.contains("vacant"), false);
    });

    it("marks a tab where a job is being processed, and only then", () => {
      show(made("a", 0, { status: "queued" }), made("b", 1, { status: "processing" }));
      assert.equal(tab("yesterday").querySelector(".lamp") !== null, true);
      assert.equal(tab("today").querySelector(".lamp"), null);
      assert.match(tab("yesterday").querySelector(".lamp").getAttribute("aria-label"), /processed/);
    });

    it("keeps the same tab elements, so that the keyboard focus on one is not lost", () => {
      show(made("a", 0));
      const before = tab("today");
      before.focus();
      show(made("a", 0), made("b", 0));
      assert.equal(tab("today"), before);
      assert.equal(document.activeElement, before);
    });

    it("moves between tabs with the arrow keys, home and end, and focuses the tab it moves to", () => {
      show(made("a", 0), made("b", 1));
      const press = (key) => document.getElementById("tabs").dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key, bubbles: true }));
      tab("today").focus();
      press("ArrowRight");
      assert.equal(tab("yesterday").getAttribute("aria-selected"), "true");
      assert.equal(document.activeElement, tab("yesterday"));
      press("End");
      assert.equal(tab("archive").getAttribute("aria-selected"), "true");
      press("ArrowRight");
      assert.equal(tab("today").getAttribute("aria-selected"), "true");
      press("ArrowLeft");
      assert.equal(tab("archive").getAttribute("aria-selected"), "true");
      press("Home");
      assert.equal(tab("today").getAttribute("aria-selected"), "true");
    });

    it("lets only the selected tab be reached with the tab key", () => {
      show(made("a", 0));
      assert.equal(tab("today").tabIndex, 0);
      assert.equal(tab("older").tabIndex, -1);
    });

    it("labels the panel with the selected tab", () => {
      show(made("a", 2));
      assert.equal(document.getElementById("drawer").getAttribute("role"), "tabpanel");
      assert.equal(document.getElementById("drawer").getAttribute("aria-labelledby"), tab("lastweek").id);
    });

    it("says what a period covers", () => {
      show(made("a", 2));
      assert.match(text("range"), /Last week/);
      assert.match(text("range"), /2 to 7 days ago/);
    });
  });

  describe("the archive tab", () => {
    const archived = (id, days = 0, fields = {}) => made(id, days, { archived_at: at(0), size_bytes: 1048576 * 3, ...fields });
    const show = (jobs, ...archive) => showLibrary(jobs, NOW, archive);

    it("counts every archived job, whatever its age, and is never the tab shown by itself", () => {
      show([made("a", 0)], archived("x", 0), archived("y", 90));
      assert.equal(count(tab("archive")), "2");
      assert.equal(tab("archive").getAttribute("aria-selected"), "false");
      assert.deepEqual(order(), ["a"]);
    });

    it("lists the archived jobs together, with the size they take on disk", () => {
      show([made("a", 0)], archived("x", 0), archived("y", 90));
      tab("archive").click();
      assert.deepEqual(order(), ["x", "y"]);
      assert.equal(tab("archive").getAttribute("aria-selected"), "true");
      assert.equal(text("library-total"), "2 tapes · 6.0 MB on disk");
      assert.equal(document.getElementById("drawer").getAttribute("aria-labelledby"), "tab-archive");
    });

    it("hides the filters, which are about the list of the other tabs, and says what the archive is", () => {
      show([made("a", 0)], archived("x"));
      tab("archive").click();
      assert.equal(document.getElementById("chips").hidden, true);
      assert.match(text("range"), /nothing is erased/i);
      tab("today").click();
      assert.equal(document.getElementById("chips").hidden, false);
    });

    it("says when it is empty", () => {
      show([made("a", 0)]);
      tab("archive").click();
      assert.equal(text("empty"), "The archive is empty.");
      assert.equal(count(tab("archive")), "0");
    });

    it("is not about the jobs of the other tabs, which do not show an archived job", () => {
      show([made("a", 0)], archived("x"));
      assert.equal(count(tab("today")), "1");
    });

    it("asks the server for archived jobs as well when it refreshes", async () => {
      const requests = serve({ "/api/jobs": { jobs: [made("a", 0)] }, "/api/jobs?archived=true": { jobs: [archived("x")] } });
      await refreshJobs();
      assert.equal(requests.length, 2);
      assert.equal(count(tab("archive")), "1");
    });
  });

  describe("filters", () => {
    const mixed = () => [made("q", 0, { status: "queued" }), made("p", 0, { status: "processing" }), made("d", 0), made("f", 0, { status: "failed" }),
                         made("x", 0, { status: "cancelled" }), made("y", 1)];

    it("count the jobs of the tab they are in", () => {
      show(...mixed());
      assert.deepEqual(["all", "active", "done", "failed"].map((c) => count(chip(c))), ["5", "2", "1", "2"]);
    });

    it("narrow the list of the tab, and are pressed in the meantime", () => {
      show(...mixed());
      chip("failed").click();
      assert.deepEqual(order().sort(), ["f", "x"]);
      assert.equal(chip("failed").getAttribute("aria-pressed"), "true");
      assert.equal(chip("all").getAttribute("aria-pressed"), "false");
      chip("all").click();
      assert.equal(order().length, 5);
    });

    it("go back to all when another tab is opened", () => {
      show(...mixed());
      chip("done").click();
      tab("yesterday").click();
      assert.equal(chip("all").getAttribute("aria-pressed"), "true");
      assert.deepEqual(order(), ["y"]);
    });
  });

  describe("the totals", () => {
    it("state the transcripts and the audio of what is shown", () => {
      show(made("a", 0, { duration_s: 3000 }), made("b", 0, { duration_s: 3720 }), made("c", 0, { status: "queued", duration_s: null }));
      assert.equal(text("library-total"), "2 transcripts · 1 h 52 min of audio");
    });

    it("follow the filter", () => {
      show(made("a", 0, { duration_s: 600 }), made("f", 0, { status: "failed" }));
      chip("failed").click();
      assert.equal(text("library-total"), "0 transcripts · 0 min of audio");
    });

    it("say transcript when there is one", () => {
      show(made("a", 0, { duration_s: 120 }));
      assert.equal(text("library-total"), "1 transcript · 2 min of audio");
    });
  });

  describe("an empty tab", () => {
    it("says that nothing is there from that period", () => {
      show(made("a", 0));
      tab("yesterday").click();
      assert.equal(document.getElementById("empty").hidden, false);
      assert.match(text("empty"), /yesterday/i);
    });

    it("says that nothing matches, when a filter is the reason", () => {
      show(made("a", 0));
      chip("failed").click();
      assert.match(text("empty"), /match/i);
    });

    it("says that there are no jobs at all, when there are none", () => {
      show();
      assert.equal(text("empty"), "No jobs yet.");
    });
  });

  describe("fetching", () => {
    it("shows what the server lists", async () => {
      serve({ "/api/jobs": { jobs: [made("a", 0)] }, "/api/jobs?archived=true": { jobs: [] } });
      await refreshJobs();
      assert.deepEqual(order(), ["a"]);
    });

    it("asks for as many jobs as the server gives, because the older tabs need them", async () => {
      const requests = serve({ "/api/jobs": { jobs: [] }, "/api/jobs?archived=true": { jobs: [] } });
      await refreshJobs();
      assert.ok(requests.includes("GET /api/jobs"));
    });

    it("leaves the page as it is when the server cannot be reached", async () => {
      show(made("a", 0));
      serve({ "/api/jobs": new Error("offline") });
      await refreshJobs();
      assert.deepEqual(order(), ["a"]);
    });
  });
});
