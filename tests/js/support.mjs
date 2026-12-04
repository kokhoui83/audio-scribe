// Shared set-up for the web page's script tests: the real index.html in jsdom, the real modules, a stubbed fetch.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scribe/entrypoints/static");
let loads = 0;

// A new page (so that no state is left over from another test) with the markup the scripts expect.
export function openPage() {
  // jsdom says a page is hidden unless it is asked to pretend that someone is looking at it.
  const { window } = new JSDOM(fs.readFileSync(path.join(STATIC, "index.html"), "utf8"), { url: "http://localhost/", pretendToBeVisual: true });
  globalThis.document = window.document;
  return window;
}

// A new copy of a module, because modules keep state (the rows shown, the refresh in progress).
export const freshModule = (name) => import(`${pathToFileURL(path.join(STATIC, "js", name))}?${++loads}`);

// Answers fetch from `routes`: path -> body, { status, body } or an Error (no answer at all). Records requests.
export function serve(routes) {
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url, "http://localhost").pathname;
    requests.push(`${options.method || "GET"} ${path}`);
    const route = typeof routes[path] === "function" ? routes[path]() : routes[path];
    if (route instanceof Error) throw route;
    const { status = 200, body } = route && typeof route === "object" && typeof route.status === "number" ? route : { body: route };
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
  return requests;
}

export const job = (id, fields = {}) => ({
  id, filename: `${id}.mp3`, source: "upload", folder: "", size_bytes: 1048576, status: "done",
  progress: 0, stage: null, attempts: 0, max_attempts: 3, recording: false, queue_position: null, duration_s: 60,
  language: "en", num_speakers: 2, created_at: "2026-01-01T10:00:00Z", error: null, ...fields,
});

export const rowOf = (id) => document.querySelector(`tr[data-job-id="${id}"]`);
export const button = (id, action) => rowOf(id).querySelector(`button[data-action="${action}"]`);
export const order = () => [...document.querySelectorAll("#jobs tr")].map((row) => row.dataset.jobId);
