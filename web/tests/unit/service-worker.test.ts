// The service worker's cache rules, run in node against a stand-in for the
// worker's globals (review findings 8 and 15): an old cache is evicted when the
// worker activates, and only a successful response is kept for the offline day.

import { test, describe, before } from "node:test";
import assert from "node:assert/strict";

type Handler = (event: Record<string, unknown>) => void;
const handlers = new Map<string, Handler>();
const stores = new Map<string, Map<string, unknown>>();
let answer: { ok: boolean; clone(): unknown } = { ok: true, clone: () => "copy" };

const scope = globalThis as unknown as Record<string, unknown>;

before(async () => {
  scope.__PRECACHE__ = ["./", "./index.html"];
  scope.__CACHE_NAME__ = "scribe-page-current";
  scope.location = { origin: "http://page.test" };
  scope.skipWaiting = async () => {};
  scope.clients = { claim: async () => {} };
  scope.addEventListener = (type: string, handler: Handler) => handlers.set(type, handler);
  scope.fetch = async () => answer;
  scope.caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, unknown>();
      stores.set(name, store);
      return {
        addAll: async () => {},
        put: async (request: { url: string }, response: unknown) => void store.set(request.url, response),
        match: async (request: { url: string }) => store.get(request.url),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  await import("../../src/page/sw.ts");
});

const respond_to = async (url: string): Promise<unknown> => {
  let pending: Promise<unknown> | null = null;
  handlers.get("fetch")!({ request: { method: "GET", url }, respondWith: (p: Promise<unknown>) => (pending = p) });
  return pending;
};

describe("the service worker", () => {
  test("activating deletes the caches of older builds and keeps its own", async () => {
    stores.set("scribe-page-old", new Map());
    stores.set("scribe-page-current", new Map());
    let done: Promise<unknown> = Promise.resolve();
    handlers.get("activate")!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    assert.deepEqual([...stores.keys()], ["scribe-page-current"]);
  });

  test("a successful response is kept for offline use", async () => {
    answer = { ok: true, clone: () => "the copy" };
    await respond_to("http://page.test/app.js");
    assert.equal(stores.get("scribe-page-current")!.get("http://page.test/app.js"), "the copy");
  });

  test("an error response is not kept, so it is not served on the next offline visit", async () => {
    answer = { ok: false, clone: () => "an error page" };
    await respond_to("http://page.test/missing.js");
    assert.equal(stores.get("scribe-page-current")!.has("http://page.test/missing.js"), false);
  });
});
