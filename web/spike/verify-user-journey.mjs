// The user's journey, end to end with the real models: serve web/dist as the
// how-to says, open the page, upload the reference recording, and watch the
// engine's own loop take the job to done. This is the path the user ran when
// the page errored — the first run downloads the Whisper model from the Hub
// (FR-72), so the wait is generous.
//
// Run with: CHROMIUM_PATH=… node spike/verify-user-journey.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const base = process.env.BASE ?? "http://127.0.0.1:8099/";
const audio = path.join(ROOT, "data/archive/Recording 2026-11-14 23-27-00.webm");

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext();
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
const backend = await page.evaluate(() => ({
  webgpu: "gpu" in navigator,
  worker_supported: typeof Worker !== "undefined",
}));
await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
console.log("loaded");
console.log(`browser backend candidate: ${backend.webgpu ? "WebGPU" : "WASM/CPU"}`);

// The upload: the page's own file input, as the e2e journeys do.
await page.locator("#file").setInputFiles([{ name: "reference.webm", mimeType: "audio/webm", buffer: fs.readFileSync(audio) }]);
console.log("uploaded");

// The engine's loop takes it. Poll with the plain locator APIs: the first run
// downloads the model, so this is the long wait — up to 8 minutes.
const row = page.locator("tr[data-job-id]", { hasText: "reference.webm" });
const t0 = Date.now();
let last = "";
let ticks = 0;
let worker_state = "";
let model_progress = "";
const progress_log = [];
while (Date.now() - t0 < 900000) {
  ticks += 1;
  if ((await row.count()) > 0) {
    last = ((await row.locator("span[class^='status-']").first().textContent().catch(() => "")) ?? "").trim();
    worker_state = ((await page.locator("#state-text").textContent().catch(() => "")) ?? "").trim();
    model_progress = ((await page.locator("#model-progress").textContent().catch(() => "")) ?? "").trim();
    if (ticks % 8 === 1) {
      const line = `  t+${((Date.now() - t0) / 1000).toFixed(0)}s status: ${last || "(none)"} worker: ${worker_state || "(unknown)"} model: ${model_progress || "(none)"}`;
      console.log(line);
      progress_log.push(line.trim());
    }
    if (last === "done" || last === "failed") break;
  } else if (ticks % 8 === 1) {
    console.log(`  t+${((Date.now() - t0) / 1000).toFixed(0)}s: no row yet`);
  }
  await page.waitForTimeout(2000);
}
console.log(`status: ${last || "(never appeared)"} after ${((Date.now() - t0) / 1000).toFixed(0)} s`);

if (last === "done") {
  // The transcript, through the page's own viewer.
  await row.getByRole("button", { name: "View reference.webm" }).click();
  const text = ((await page.locator("#viewer-text").textContent().catch(() => "")) ?? "").trim();
  console.log(`transcript: "${text.slice(0, 120)}"`);
}

let reload_status = "";
if (last === "done") {
  await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
  reload_status = ((await row.locator("span[class^='status-']").first().textContent().catch(() => "")) ?? "").trim();
  console.log(`status after reload: ${reload_status || "(missing)"}`);
}

let offline_status = "";
if (reload_status === "done") {
  await page.waitForFunction("navigator.serviceWorker.controller !== null", null, { timeout: 10000 }).catch(() => {});
  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    offline_status = ((await row.locator("span[class^='status-']").first().textContent().catch(() => "")) ?? "").trim();
  } finally {
    await context.setOffline(false);
  }
  console.log(`status offline after reload: ${offline_status || "(missing)"}`);
}

const performance_metrics = await cdp.send("Performance.getMetrics");
const cdp_metrics = Object.fromEntries(performance_metrics.metrics.map((metric) => [metric.name, metric.value]));
const js_heap_mb = cdp_metrics.JSHeapUsedSize ? cdp_metrics.JSHeapUsedSize / 1048576 : null;
const report = {
  base,
  backend,
  status: last,
  elapsed_seconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
  reload_status,
  offline_status,
  js_heap_used_mb: js_heap_mb === null ? null : Number(js_heap_mb.toFixed(1)),
  worker_state,
  model_progress,
  progress_log,
  page_errors: [...new Set(errors)].slice(0, 20),
};
fs.writeFileSync(path.join(HERE, "step19-browser.json"), JSON.stringify(report, null, 2));
console.log(`page errors: ${errors.length ? [...new Set(errors)].slice(0, 3).join(" | ") : "none"}`);
console.log(`report: spike/step19-browser.json`);
await browser.close();
process.exit(
  last === "done" &&
  reload_status === "done" &&
  offline_status === "done" &&
  errors.length === 0
    ? 0
    : 1,
);
