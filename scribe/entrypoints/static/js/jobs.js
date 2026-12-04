// The rows of the job list: a tape for every job, what is going on beside it, and the buttons.

import { $, api, clock, el } from "./dom.js";
import { askToErase } from "./erase.js";
import { whenLabel } from "./periods.js";
import { showProblem } from "./problems.js";
import { refresh } from "./refresh.js";
import { openViewer } from "./viewer.js";

const PERCENT = 100;
const SEGMENTS = 20;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const length = (seconds) => (seconds >= 3600 ? clock(seconds) : clock(seconds).slice(3));  // 52:21, or 1:02:20 from an hour on

function kindOf(job) {
  if (job.source === "upload") return "upload";
  return job.source === "recording" ? "recording" : "inbox";
}

// What the label of the tape calls the job: a recording by when it was made, a file by its own name.
function tapeName(job) {
  if (job.source !== "recording") return job.filename;
  const made = new Date(job.created_at);
  return `Recording ${made.toLocaleDateString([], { day: "numeric", month: "short" })} ${timeOf(job.created_at)}`;
}

// Size is known from the start; language and speakers only once the job has been processed.
function tapeSpecs(job) {
  const size = `${(job.size_bytes / 1048576).toFixed(1)} MB`;
  if (job.status === "queued" || job.status === "processing") return [size, "detecting…"];
  if (job.status !== "done") return [size, "—"];
  const speakers = job.num_speakers ? plural(job.num_speakers, "speaker") : "—";
  return [size, job.language ? job.language.toUpperCase() : "—", speakers];
}

function tapeCell(job) {
  const working = job.status === "processing";
  const tape = el("div", { className: "tape", title: job.filename },
    el("div", { className: "paper" },
      el("div", { className: "stripe" }, el("span", { className: "tape-kind" }, kindOf(job)),
         el("span", { className: "tape-tag", "aria-hidden": "true" }, working ? "● working" : "")),
      el("div", { className: "tape-name" }, tapeName(job)),
      el("div", { className: "tape-specs" }, tapeSpecs(job).join(" · "))),
    el("div", { className: "tape-base", "aria-hidden": "true" },
      el("div", { className: "tape-window" }, el("i", { className: "hub" }), el("i", { className: "hub" }))));
  tape.dataset.state = job.recording ? "recording" : job.status;
  return el("td", { role: "cell", className: "tape-cell" }, tape);
}

const line = (className, text) => el("div", { className }, text);

function progressBar(job) {
  const percent = Math.round(job.progress * PERCENT);
  const bar = el("div", { className: "segments", role: "progressbar", "aria-label": "Progress" },
                 ...Array.from({ length: SEGMENTS }, (_, i) => el("i", { className: i < percent / (PERCENT / SEGMENTS) ? "on" : "" })));
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(percent));
  return bar;
}

function badge(job) {
  if (job.recording && ["queued", "processing"].includes(job.status)) {
    return el("span", { className: "sig", "data-state": "recording" }, el("span", { className: "led" }),
              el("span", { className: "status-recording" }, "recording"));
  }
  const sig = el("span", { className: "sig", "data-state": job.status }, el("span", { className: "led" }),
                 el("span", { className: `status-${job.status}` }, job.status));
  if (job.status === "processing") sig.append(el("span", { className: "percent" }, ` ${Math.round(job.progress * PERCENT)}%`));
  return sig;
}

function queuePlace(job) {
  if (!job.queue_position) return null;
  return job.queue_position === 1
    ? line("ahead", "Next in line")
    : line("ahead", `${plural(job.queue_position - 1, "job")} ahead of this one`);
}

function infoCell(job) {
  const cell = el("td", { role: "cell", className: "info" }, badge(job));
  const when = whenLabel(job.created_at);
  if (job.recording && ["queued", "processing"].includes(job.status)) {
    cell.append(line("dim", job.status === "processing" ? "transcribing what has arrived" : "transcribed as it arrives"));
  } else if (job.status === "processing") {
    const stage = job.stage ? job.stage.charAt(0).toUpperCase() + job.stage.slice(1) : "Working";
    cell.append(progressBar(job), line("dim", job.started_at ? `${stage} · started ${timeOf(job.started_at)}` : stage));
  } else if (job.status === "queued") {
    cell.append(...[queuePlace(job)].filter(Boolean));
    if (job.attempts > 0) cell.append(line("dim", `retry ${job.attempts + 1} of ${job.max_attempts} pending`));
    cell.append(line("dim", `Added ${when}`));
  } else if (job.status === "done") {
    cell.append(line("plain", `${job.duration_s ? length(job.duration_s) : "0:00"} of audio · ${when}`));
  } else {
    if (job.error) cell.append(line("why", job.error));
    const tried = job.status === "failed" && job.attempts > 0 ? ` · tried ${plural(job.attempts, "time")}` : "";
    cell.append(line("dim", `${when}${tried}`));
  }
  if (job.error && job.status === "done") cell.append(line("why", job.error));
  return cell;
}

const BIN = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" `
  + `stroke-width="1.5" stroke-linecap="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8M7 7v3.5M9 7v3.5"/></svg>`;

const BOX = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" `
  + `stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="3" rx=".6"/><path d="M3 6v6.5h10V6M6.5 9h3"/></svg>`;

// Three places, always the same: View, then the main action, then the last one (Archive in the library,
// Delete in the archive). A place may be empty, but a button never moves from one row to the next.
function actionsCell(job, inArchive) {
  const slots = [el("div", { className: "place" }), el("div", { className: "place" }), el("div", { className: "place" })];
  // `action` identifies the button across refreshes, so that focus can be given back to it.
  const act = (slot, action, label, run, options = {}) => {
    const classes = [options.primary && "primary", options.danger && "danger"].filter(Boolean).join(" ");
    const button = el("button", { className: classes, title: options.icon ? options.title || label : "" }, options.icon ? "" : label);
    if (options.icon) button.innerHTML = options.icon;
    button.dataset.action = action;
    button.setAttribute("aria-label", options.name || `${label} ${job.filename}`);
    button.onclick = async () => {
      try { await run(); } catch (error) { showProblem(`${label} ${job.filename}: ${error.message}`); }
      refresh();
    };
    slots[slot].append(button);
  };
  const url = `/api/jobs/${job.id}`;
  if (job.status === "done") act(0, "view", "View", () => openViewer(job), { primary: true });
  if (inArchive) {
    act(1, "restore", "Restore", () => api(`${url}/restore`, { method: "POST" }));
    act(2, "delete", "Delete", async () => {
      if (await askToErase(job)) await api(url, { method: "DELETE" });
    }, { icon: BIN, title: "Delete permanently", danger: true, name: `Delete ${job.filename} permanently` });
    return el("td", { role: "cell", className: "actions" }, ...slots);
  }
  if (["queued", "processing"].includes(job.status)) act(1, "cancel", "Cancel", () => api(`${url}/cancel`, { method: "POST" }));
  if (["failed", "cancelled", "done"].includes(job.status)) {
    act(1, "retry", job.status === "done" ? "Re-run" : "Retry", () => api(`${url}/retry`, { method: "POST" }));
    // Nothing is erased, so there is nothing to ask: the job can be put back from the archive.
    act(2, "archive", "Archive", () => api(`${url}/archive`, { method: "POST" }), { icon: BOX });
  }
  return el("td", { role: "cell", className: "actions" }, ...slots);
}

function jobRow(job, inArchive) {
  const row = el("tr", { role: "row" }, tapeCell(job), infoCell(job), actionsCell(job, inArchive));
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

export function syncJobRows(jobs, inArchive = false) {
  const tbody = $("jobs");
  const focus = focusedAction(tbody);
  const wanted = jobs.map((job) => {
    const signature = JSON.stringify([job, inArchive]);
    let shown = shownRows.get(job.id);
    if (!shown || shown.signature !== signature) {
      const row = jobRow(job, inArchive);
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
