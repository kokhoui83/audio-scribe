// The page's one door to the outside: every call the page makes is an
// operation here, and the page modules import operations, never a URL. The
// server edition answers over HTTP; the web edition swaps this file for a
// local implementation over the engine (docs/plans/web-edition.md, decision 8).

import { api } from "./dom.js";

const FETCH_LIMIT = 500;  // the most the server gives; the older tabs need what the newest ones do not show

// The health endpoint answers 503 with a body when the database is down, and
// that body is the answer; api() throws on any non-2xx, so this one fetches
// directly. Null means no answer at all.
export async function health() {
  try {
    return await (await fetch("/api/health")).json();
  } catch (_) {
    return null;
  }
}

export async function list(options = {}) {
  const path = options.archived ? `/api/jobs?archived=true&limit=${FETCH_LIMIT}` : `/api/jobs?limit=${FETCH_LIMIT}`;
  return (await (await api(path)).json()).jobs;
}

export async function get(jobId) {
  return (await (await api(`/api/jobs/${jobId}`)).json());
}

// The per-file wishes, as the form fields the API takes; the page reads them
// from its option fields, the wire format stays the server's.
const optionsForm = (options = {}) => {
  const form = new FormData();
  form.append("language", options.language ?? "");
  form.append("num_speakers", options.numSpeakers ?? "");
  form.append("diarize", options.diarize ?? "");
  return form;
};

export async function upload(file, options) {
  const form = optionsForm(options);
  form.append("file", file);
  return (await (await api("/api/jobs", { method: "POST", body: form })).json());
}

export async function startRecording(filename, options) {
  const form = optionsForm(options);
  form.append("filename", filename);
  return (await (await api("/api/recordings", { method: "POST", body: form })).json());
}

// A piece of a recording at its byte offset. The error carries the HTTP status
// (or none, when there was no answer), so the recorder can tell a refusal
// from an outage.
export async function piece(jobId, blob, offset) {
  const form = new FormData();
  form.append("piece", blob, "piece");
  form.append("offset", String(offset));
  await api(`/api/recordings/${jobId}/audio`, { method: "POST", body: form });
}

export async function finish(jobId) {
  await api(`/api/recordings/${jobId}/finish`, { method: "POST" });
}

export async function draft(jobId) {
  return (await (await api(`/api/jobs/${jobId}/draft`)).json());
}

// The transcript as text; the JSON format is parsed by the caller that shows it.
export async function transcript(jobId, format) {
  return (await api(`/api/jobs/${jobId}/transcript?format=${format}`)).text();
}

// An href that downloads the transcript; the web edition's local implementation
// hands back an object URL instead of a path.
export function transcriptUrl(jobId, format) {
  return `/api/jobs/${jobId}/transcript?format=${format}&download=1`;
}

export async function setSpeakers(jobId, names) {
  return (await (await api(`/api/jobs/${jobId}/speakers`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names }) })).json());
}

export async function retry(jobId) {
  await api(`/api/jobs/${jobId}/retry`, { method: "POST" });
}

export async function cancel(jobId) {
  await api(`/api/jobs/${jobId}/cancel`, { method: "POST" });
}

export async function archive(jobId) {
  await api(`/api/jobs/${jobId}/archive`, { method: "POST" });
}

export async function restore(jobId) {
  await api(`/api/jobs/${jobId}/restore`, { method: "POST" });
}

// The plan's operation list calls this "delete"; `delete` is a reserved word,
// so the page spells it as it already spells the question in erase.js.
export async function erase(jobId) {
  await api(`/api/jobs/${jobId}`, { method: "DELETE" });
}
