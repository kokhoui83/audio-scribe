import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { freshModule, openPage } from "./support.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));  // lets a refresh in progress finish

const hidden = (value) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
  document.dispatchEvent(new document.defaultView.Event("visibilitychange"));
};

describe("refreshing", () => {
  let refresh;
  let keepRefreshing;
  let onRefresh;

  beforeEach(async () => {
    openPage();
    ({ refresh, keepRefreshing, onRefresh } = await freshModule("refresh.js"));
  });

  it("runs every registered task", async () => {
    const ran = [];
    onRefresh(async () => ran.push("health"));
    onRefresh(async () => ran.push("jobs"));
    await refresh();
    assert.deepEqual(ran.sort(), ["health", "jobs"]);
  });

  it("never runs two refreshes at once, and runs one more for a request made meanwhile", async () => {
    let running = 0;
    let most = 0;
    let runs = 0;
    onRefresh(async () => {
      runs++;
      most = Math.max(most, ++running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
    });
    const first = refresh();
    await refresh();  // made while the first is running
    await refresh();  // so is this one; both are answered by a single further run
    await first;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(most, 1);
    assert.equal(runs, 2);
  });

  it("goes on after a task failed", async () => {
    let runs = 0;
    onRefresh(async () => { runs++; if (runs === 1) throw new Error("once"); });
    await assert.rejects(refresh(), /once/);
    await refresh();
    assert.equal(runs, 2);
  });

  describe("on a timer", () => {
    let runs;
    beforeEach(() => {
      mock.timers.enable({ apis: ["setInterval"] });
      runs = 0;
      onRefresh(async () => { runs++; });
      keepRefreshing(2000);
    });
    afterEach(() => { hidden(false); mock.timers[Symbol.dispose](); });

    it("refreshes every interval while the page is visible", async () => {
      for (let i = 0; i < 3; i++) { mock.timers.tick(2000); await settle(); }
      assert.equal(runs, 3);
    });

    it("does nothing while the page is hidden", async () => {
      hidden(true);
      await settle();
      runs = 0;
      for (let i = 0; i < 5; i++) { mock.timers.tick(2000); await settle(); }
      assert.equal(runs, 0);
    });

    it("catches up at once when the page is shown again", async () => {
      hidden(true);
      await settle();
      runs = 0;
      hidden(false);
      await settle();
      assert.equal(runs, 1);
    });
  });
});
