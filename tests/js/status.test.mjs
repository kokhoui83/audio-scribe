import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage, serve } from "./support.mjs";

const worker = (fields = {}) => ({ id: "w1", alive: true, status: "ready", device: "cpu", speech_model: "tiny", ...fields });
const healthy = (fields = {}) => ({ status: "ok", formats: ["md", "srt"], jobs: {}, workers: [worker()], ...fields });

describe("the status of the service", () => {
  let refreshHealth;
  let downloadFormats;
  const banners = () => [...document.querySelectorAll("#banners .banner")].map((b) => b.textContent);
  const text = (id) => document.getElementById(id).textContent;

  beforeEach(async () => {
    openPage();
    ({ refreshHealth, downloadFormats } = await freshModule("status.js"));
  });

  it("shows nothing wrong when the database and a worker are there", async () => {
    serve({ "/api/health": healthy() });
    await refreshHealth();
    assert.deepEqual(banners(), []);
    assert.match(text("workers"), /cpu · tiny/);
  });

  it("counts the jobs", async () => {
    serve({ "/api/health": healthy({ jobs: { queued: 2, processing: 1, done: 5, failed: 0 } }) });
    await refreshHealth();
    assert.equal(text("counts"), "2 queued · 1 running · 5 done · 0 failed");
  });

  it("warns when no worker is running", async () => {
    serve({ "/api/health": healthy({ workers: [worker({ alive: false })] }) });
    await refreshHealth();
    assert.match(banners()[0], /No worker is running/);
  });

  it("says why a worker cannot start", async () => {
    serve({ "/api/health": healthy({ workers: [worker({ status: "error", message: "no token" })] }) });
    await refreshHealth();
    assert.deepEqual(banners(), ["Worker cannot start: no token"]);
  });

  it("tells a database that is down from a server that does not answer", async () => {
    serve({ "/api/health": { status: 503, body: { status: "unavailable", workers: [], jobs: {} } } });
    await refreshHealth();
    assert.deepEqual(banners(), ["The service cannot reach its database."]);

    serve({ "/api/health": new Error("offline") });
    await refreshHealth();
    assert.match(banners()[0], /The page cannot reach the server/);
    assert.equal(text("counts"), "");
  });

  it("treats an answer that is not JSON as no answer", async () => {
    globalThis.fetch = async () => new Response("<html>Bad gateway</html>", { status: 502 });
    await refreshHealth();
    assert.match(banners()[0], /The page cannot reach the server/);
  });

  it("does not rebuild a banner that has not changed, because a live region would read it out again", async () => {
    serve({ "/api/health": healthy({ workers: [] }) });
    await refreshHealth();
    const shown = document.querySelector("#banners .banner");
    await refreshHealth();
    assert.equal(document.querySelector("#banners .banner"), shown);
  });

  it("removes a banner when its cause is gone", async () => {
    serve({ "/api/health": healthy({ workers: [] }) });
    await refreshHealth();
    serve({ "/api/health": healthy() });
    await refreshHealth();
    assert.deepEqual(banners(), []);
  });

  it("offers the formats the server writes", async () => {
    assert.deepEqual(downloadFormats(), ["md"]);
    serve({ "/api/health": healthy() });
    await refreshHealth();
    assert.deepEqual(downloadFormats(), ["md", "srt"]);
  });
});
