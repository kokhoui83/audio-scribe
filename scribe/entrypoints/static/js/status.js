// Worker state, job counts and the banners that say something is wrong with the service.

import { $, el } from "./dom.js";

let formats = ["md"];
export const downloadFormats = () => formats;

// A live region announces whatever is put into it, so unchanged banners are left alone.
let shownBanners = "";
function showBanners(texts) {
  const key = texts.join("\n");
  if (key === shownBanners) return;
  shownBanners = key;
  $("banners").replaceChildren(...texts.map((text) => el("div", { className: "banner" }, text)));
}

// The health endpoint answers 503 with a body when the database is down; null means no answer at all.
async function readHealth() {
  try { return await (await fetch("/api/health")).json(); }
  catch (_) { return null; }
}

function showWorkers(workers, banners) {
  const chips = $("workers");
  chips.replaceChildren();
  for (const w of workers.filter((each) => each.alive)) {
    const state = w.status === "ready" ? "ok" : w.status === "error" ? "bad" : "warn";
    const text = w.status === "ready" ? `${w.device} · ${w.speech_model}` : `worker ${w.status}`;
    chips.append(el("span", { className: `chip ${state}`, title: w.id }, el("span", { className: "dot" }), text), " ");
    if (w.status === "error") banners.push(`Worker cannot start: ${w.message}`);
  }
}

export async function refreshHealth() {
  const health = await readHealth();
  const banners = [];
  if (!health) {
    banners.push("The page cannot reach the server. What is shown may be out of date; it keeps trying.");
    $("workers").replaceChildren();
    $("counts").textContent = "";
    showBanners(banners);
    return;
  }
  const ok = health.status === "ok";
  if (!ok) banners.push("The service cannot reach its database.");
  formats = health.formats || formats;
  const workers = health.workers || [];
  if (ok && !workers.some((w) => w.alive)) {
    banners.push("No worker is running, so queued files will wait. Check `docker compose logs worker`.");
  }
  showWorkers(workers, banners);
  const j = health.jobs || {};
  $("counts").textContent = ok
    ? `${j.queued || 0} queued · ${j.processing || 0} running · ${j.done || 0} done · ${j.failed || 0} failed` : "";
  showBanners(banners);
}
