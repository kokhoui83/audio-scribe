// The job list as a library: tabs for when jobs were added, filters for their state, and the totals of
// what is shown. The rows themselves are drawn by jobs.js.

import { $, api } from "./dom.js";
import { syncJobRows } from "./jobs.js";
import { PERIODS, audioLength, matchesFilter, periodOf } from "./periods.js";

const FETCH_LIMIT = 500;  // the most the server gives; the older tabs need what the newest ones do not show

let jobs = [];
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

function emptyMessage(period) {
  if (!jobs.length) return "No jobs yet.";
  const label = PERIODS.find((each) => each.id === period).label.toLowerCase();
  return filter === "all" ? `Nothing from ${label}.` : `Nothing from ${label} matches this filter.`;
}

function render() {
  const byPeriod = Object.fromEntries(PERIODS.map((period) => [period.id, []]));
  for (const job of jobs) byPeriod[periodOf(job.created_at, now)].push(job);
  const period = selectedPeriod(byPeriod);
  const inTab = byPeriod[period];
  const shown = inTab.filter((job) => matchesFilter(job, filter));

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

  const meta = PERIODS.find((each) => each.id === period);
  $("drawer").setAttribute("aria-labelledby", `tab-${period}`);
  setText($("range"), `${meta.label} — ${meta.hint}`);
  const done = shown.filter((job) => job.status === "done");
  setText($("library-total"),
          `${plural(done.length, "transcript")} · ${audioLength(done.reduce((sum, job) => sum + (job.duration_s || 0), 0))} of audio`);
  setText($("empty"), emptyMessage(period));
  $("empty").hidden = shown.length > 0;
  syncJobRows(shown);
}

export function showLibrary(list, at = new Date()) {
  jobs = list;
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
  let list;
  // Not reaching the server is reported by the health check; the page keeps what it shows.
  try { list = (await (await api(`/api/jobs?limit=${FETCH_LIMIT}`)).json()).jobs; } catch (_) { return; }
  showLibrary(list);
}
