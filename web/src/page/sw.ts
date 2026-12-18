// The service worker (plan, step 16; FR-80): the page works offline after
// its first online run. The build injects the page's own files as
// __PRECACHE__ — the list is the build's own output, so it cannot drift;
// install caches them, and fetch serves same-origin GETs network-first with
// the cache as the offline fallback: online visits are always fresh, offline
// visits are served what was last seen.
//
// Models are not this worker's job: transformers.js caches them in the
// Cache API itself (env.useBrowserCache), cache-first, and that cache works
// offline the same way. Cross-origin requests are left alone.

// The page's files, relative to the worker's own location, injected by the
// build (web/build.mjs) from the files it assembled into dist/.
declare const __PRECACHE__: readonly string[];

declare const __CACHE_NAME__: string;
const CACHE = __CACHE_NAME__;

// The worker's globals and events, typed locally so this file does not depend
// on the runtime's lib at build time (the same reason silero-vad.ts types
// onnxruntime locally): the build bundles this file for the browser, and the
// types it needs are not all in the project's lib.
interface CacheLike {
  addAll(requests: readonly string[]): Promise<void>;
  put(request: unknown, response: unknown): Promise<void>;
  match(request: unknown): Promise<unknown>;
}
interface CacheStorageLike {
  open(name: string): Promise<CacheLike>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}
interface WorkerScopeLike {
  caches: CacheStorageLike;
  location: { origin: string };
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", listener: (event: { waitUntil(p: Promise<unknown>): void }) => void): void;
  addEventListener(type: "fetch", listener: (event: { request: { method: string; url: string }; respondWith(p: Promise<unknown>): void }) => void): void;
}

// The worker's fetch, reached without the runtime's types at build time.
declare function fetch(input: unknown): Promise<{ ok: boolean; clone(): unknown }>;

const sw = globalThis as unknown as WorkerScopeLike;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await sw.caches.open(CACHE);
      await cache.addAll(__PRECACHE__);
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Caches of older versions of the worker, if the name ever changes.
      const names = await sw.caches.keys();
      await Promise.all(names.filter((name) => name !== CACHE).map((name) => sw.caches.delete(name)));
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return; // the model download: transformers.js's cache, not this
  event.respondWith(network_first(request));
});

// Online: the network, kept in the cache for the offline day. Offline: the
// cache; if neither has it, the request fails as it would without a worker.
const network_first = async (request: { method: string; url: string }): Promise<unknown> => {
  const cache = await sw.caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
};
