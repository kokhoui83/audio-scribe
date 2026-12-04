// The table of jobs and the buttons in it.

import { $, api, clock, el } from "./dom.js";
import { showProblem } from "./problems.js";
import { refresh } from "./refresh.js";
import { openViewer } from "./viewer.js";

function statusCell(job) {
  const cell = el("td");
  if (job.recording && ["queued", "processing"].includes(job.status)) {
    cell.append(el("span", { className: "status-recording" }, el("span", { className: "dot" }), "recording"),
                el("div", { className: "sub" }, job.status === "processing" ? "transcribing what has arrived" : "transcribed as it arrives"));
  } else {
    cell.append(el("span", { className: `status-${job.status}` }, job.status));
  }
  if (job.status === "processing" && !job.recording) {
    cell.append(el("br"), el("progress", { max: 1, value: job.progress }),
                el("div", { className: "sub" }, `${job.stage || ""} ${Math.round(job.progress * 100)}%`));
  } else if (job.status === "queued" && job.attempts > 0) {
    cell.append(el("div", { className: "sub" }, `retry ${job.attempts + 1} of ${job.max_attempts} pending`));
  }
  if (job.error && job.status !== "done") cell.append(el("div", { className: "sub error" }, job.error));
  return cell;
}

function actionsCell(job) {
  const cell = el("td", { className: "actions" });
  // `action` identifies the button across refreshes, so that focus can be given back to it.
  const act = (action, label, run, primary) => {
    const button = el("button", { className: primary ? "primary" : "" }, label);
    button.dataset.action = action;
    button.setAttribute("aria-label", `${label} ${job.filename}`);
    button.onclick = async () => {
      try { await run(); } catch (error) { showProblem(`${label} ${job.filename}: ${error.message}`); }
      refresh();
    };
    cell.append(button, " ");
  };
  const url = `/api/jobs/${job.id}`;
  if (job.status === "done") act("view", "View", () => openViewer(job), true);
  if (["queued", "processing"].includes(job.status)) act("cancel", "Cancel", () => api(`${url}/cancel`, { method: "POST" }));
  if (["failed", "cancelled", "done"].includes(job.status)) {
    act("retry", job.status === "done" ? "Re-run" : "Retry", () => api(`${url}/retry`, { method: "POST" }));
  }
  act("delete", "Delete", async () => {
    if (confirm(`Remove "${job.filename}" from the list? Transcript files on disk are kept.`)) await api(url, { method: "DELETE" });
  });
  return cell;
}

function origin(job) {
  if (job.source === "upload") return "uploaded";
  if (job.source === "recording") return "recorded";
  return `inbox/${job.folder ? job.folder + "/" : ""}`;
}

function jobRow(job) {
  const row = el("tr", {},
    el("td", { className: "name" }, job.filename,
       el("div", { className: "sub" }, `${origin(job)} · ${(job.size_bytes / 1048576).toFixed(1)} MB`)),
    statusCell(job),
    el("td", {}, job.duration_s ? clock(job.duration_s) : ""),
    el("td", {}, job.language || ""),
    el("td", {}, job.status === "done" ? String(job.num_speakers || "–") : ""),
    el("td", { className: "sub" }, new Date(job.created_at).toLocaleString()),
    actionsCell(job),
  );
  row.dataset.jobId = job.id;
  return row;
}

// The table is refreshed every few seconds. Rebuilding it would drop the keyboard focus and could
// swallow a click, so a row is kept as long as its job has not changed and only changed rows are replaced.
const shownRows = new Map();  // job id -> { row, signature }

function focusedAction(tbody) {
  const button = document.activeElement;
  const row = button && tbody.contains(button) ? button.closest("tr") : null;
  return row ? { jobId: row.dataset.jobId, action: button.dataset.action } : null;
}

// Replacing a row takes the focus with it; give it to the same button, or else to the first one in the row.
function restoreFocus(tbody, focus) {
  if (!focus || tbody.contains(document.activeElement)) return;
  const row = [...tbody.children].find((each) => each.dataset.jobId === focus.jobId);
  if (!row) return;
  const buttons = [...row.querySelectorAll("button")];
  (buttons.find((button) => button.dataset.action === focus.action) || buttons[0])?.focus();
}

function syncJobRows(jobs) {
  const tbody = $("jobs");
  const focus = focusedAction(tbody);
  const wanted = jobs.map((job) => {
    const signature = JSON.stringify(job);
    let shown = shownRows.get(job.id);
    if (!shown || shown.signature !== signature) {
      const row = jobRow(job);
      if (shown) shown.row.replaceWith(row);
      shown = { row, signature };
      shownRows.set(job.id, shown);
    }
    return shown.row;
  });
  const keep = new Set(wanted);
  for (const [id, { row }] of shownRows) {
    if (!keep.has(row)) { row.remove(); shownRows.delete(id); }
  }
  wanted.forEach((row, index) => {
    if (tbody.children[index] !== row) tbody.insertBefore(row, tbody.children[index] || null);
  });
  restoreFocus(tbody, focus);
}

export async function refreshJobs() {
  let jobs;
  // Not reaching the server is reported by the health check; the table keeps what it shows.
  try { jobs = (await (await api("/api/jobs?limit=200")).json()).jobs; } catch (_) { return; }
  $("empty").hidden = jobs.length > 0;
  syncJobRows(jobs);
}
