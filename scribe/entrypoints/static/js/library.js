// The job list as a library: tabs for when jobs were added, filters for their state, and the totals of
// what is shown. The rows themselves are drawn by jobs.js.

import { $ } from "./dom.js";
import { syncJobRows } from "./jobs.js";
import { logError, logInfo } from "./log.js";
import { list as listJobs } from "./transport.js";
import { PERIODS, audioLength, matchesFilter, periodOf } from "./periods.js";

let jobs = [];
let archive = [];      // jobs that were archived, of any age
let now = new Date();
let chosen = null;     // the tab the user opened; until then the newest one that holds jobs is shown
let filter = "all";

const tabs = () => [...document.querySelectorAll("#tabs [role=tab]")];
const chips = () => [...document.querySelectorAll("#chips [data-chip]")];
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Live regions announce whatever is put into them, so text is only replaced when it changes.
function setText(element, text) { if (element.textContent !== text) element.textContent = text; }

function setLamp(tab, lit) {
  const lamp = tab.querySelector(".lamp");
  if (lit && !lamp) {
    const light = document.createElement("span");
    light.className = "lamp";
    light.setAttribute("role", "img");
    light.setAttribute("aria-label", "a job is being processed");
    tab.querySelector(".count").before(light);
  } else if (!lit && lamp) lamp.remove();
}

function selectedPeriod(byPeriod) {
  if (chosen) return chosen;
  return (PERIODS.find((period) => byPeriod[period.id].length) || PERIODS[0]).id;
}

const ARCHIVE = "archive";
const MB = 1048576;

function emptyMessage(period) {
  if (period === ARCHIVE) return "The archive is empty.";
  if (!jobs.length) return "No jobs yet.";
  const label = PERIODS.find((each) => each.id === period).label.toLowerCase();
  return filter === "all" ? `Nothing from ${label}.` : `Nothing from ${label} matches this filter.`;
}

function render() {
  const byPeriod = Object.fromEntries(PERIODS.map((period) => [period.id, []]));
  for (const job of jobs) byPeriod[periodOf(job.created_at, now)].push(job);
  const period = selectedPeriod(byPeriod);
  const inArchive = period === ARCHIVE;
  const inTab = inArchive ? archive : byPeriod[period];
  const shown = inTab.filter((job) => matchesFilter(job, filter));
  byPeriod[ARCHIVE] = archive;

  for (const tab of tabs()) {
    const mine = byPeriod[tab.dataset.period];
    const selected = tab.dataset.period === period;
    setText(tab.querySelector(".count"), String(mine.length));
    setLamp(tab, mine.some((job) => job.status === "processing"));
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.classList.toggle("vacant", mine.length === 0);
  }
  for (const chip of chips()) {
    setText(chip.querySelector(".count"), String(inTab.filter((job) => matchesFilter(job, chip.dataset.chip)).length));
    chip.setAttribute("aria-pressed", String(chip.dataset.chip === filter));
  }
  $("chips").hidden = inArchive;  // the filters are about jobs that are still in play

  $("drawer").setAttribute("aria-labelledby", `tab-${period}`);
  if (inArchive) {
    setText($("range"), "Archived tapes are out of the way, but nothing is erased. Delete permanently removes the audio and the transcripts from the disk.");
    const size = (shown.reduce((sum, job) => sum + job.size_bytes, 0) / MB).toFixed(1);
    setText($("library-total"), `${plural(shown.length, "tape")} · ${size} MB on disk`);
  } else {
    const meta = PERIODS.find((each) => each.id === period);
    setText($("range"), `${meta.label} — ${meta.hint}`);
    const done = shown.filter((job) => job.status === "done");
    setText($("library-total"),
            `${plural(done.length, "transcript")} · ${audioLength(done.reduce((sum, job) => sum + (job.duration_s || 0), 0))} of audio`);
  }
  setText($("empty"), emptyMessage(period));
  $("empty").hidden = shown.length > 0;
  syncJobRows(shown, inArchive);
}

// The last status seen of every job, in play or archived, so that a job is logged when it finishes or
// fails while the page is open (QR-14), whichever tab shows it. The first list only sets what is known.
let known = null;
function logFinished(list, archived) {
  if (known) {
    for (const job of list) {
      if (known.get(job.id) === job.status) continue;
      if (job.status === "done") logInfo(`done: ${job.filename}`);
      else if (job.status === "failed") logError(`failed: ${job.filename}: ${job.error}`);
    }
  }
  known ??= new Map();
  for (const job of [...list, ...archived]) known.set(job.id, job.status);
}

export function showLibrary(list, at = new Date(), archived = []) {
  logFinished(list, archived);
  jobs = list;
  archive = archived;
  now = at;
  render();
}

function choose(period) {
  chosen = period;
  filter = "all";
  render();
}

export function initLibrary() {
  $("tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[role=tab]");
    if (tab) choose(tab.dataset.period);
  });
  $("tabs").addEventListener("keydown", (event) => {
    const all = tabs();
    const current = all.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
    const target = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: all.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = all[(target + all.length) % all.length];
    choose(next.dataset.period);
    next.focus();
  });
  $("chips").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-chip]");
    if (!chip) return;
    filter = chip.dataset.chip;
    render();
  });
}

export async function refreshJobs() {
  let list, archived;
  // Not reaching the server is reported by the health check; the page keeps what it shows.
  try {
    [list, archived] = await Promise.all([listJobs(), listJobs({ archived: true })]);
  } catch (_) { return; }
  showLibrary(list, new Date(), archived);
}
