import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage, serve } from "./support.mjs";

describe("the helpers", () => {
  let api;
  let clock;
  let el;

  beforeEach(async () => {
    openPage();
    ({ api, clock, el } = await freshModule("dom.js"));
  });

  it("write a time as hours, minutes and seconds", () => {
    assert.equal(clock(0), "00:00:00");
    assert.equal(clock(59.9), "00:00:59");
    assert.equal(clock(3725), "01:02:05");
  });

  it("write a missing or negative time as zero", () => {
    assert.equal(clock(undefined), "00:00:00");
    assert.equal(clock(-5), "00:00:00");
  });

  it("build elements with text, never with markup", () => {
    const node = el("p", { className: "x" }, "<b>bold</b>");
    assert.equal(node.className, "x");
    assert.equal(node.children.length, 0);
    assert.equal(node.textContent, "<b>bold</b>");
  });

  describe("the call to the server", () => {
    it("returns the response when it succeeds", async () => {
      serve({ "/api/x": { hello: "there" } });
      assert.deepEqual(await (await api("/api/x")).json(), { hello: "there" });
    });

    it("returns nothing for an answer without content", async () => {
      serve({ "/api/x": { status: 204 } });
      assert.equal(await api("/api/x"), null);
    });

    it("fails with what the server said was wrong", async () => {
      serve({ "/api/x": { status: 409, body: { detail: "the job is busy" } } });
      await assert.rejects(api("/api/x"), { message: "the job is busy" });
    });

    it("fails with the whole detail when it is not a sentence", async () => {
      serve({ "/api/x": { status: 422, body: { detail: [{ msg: "bad" }] } } });
      await assert.rejects(api("/api/x"), { message: '[{"msg":"bad"}]' });
    });

    it("fails with the status when the answer is not JSON", async () => {
      globalThis.fetch = async () => new Response("oops", { status: 500, statusText: "Server Error" });
      await assert.rejects(api("/api/x"), { message: "Server Error" });
    });
  });
});
