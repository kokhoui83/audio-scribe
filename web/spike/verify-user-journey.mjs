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
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
console.log("loaded");

// The upload: the page's own file input, as the e2e journeys do.
await page.locator("#file").setInputFiles([{ name: "reference.webm", mimeType: "audio/webm", buffer: fs.readFileSync(audio) }]);
console.log("uploaded");

// The engine's loop takes it. Poll with the plain locator APIs: the first run
// downloads the model, so this is the long wait — up to 8 minutes.
const row = page.locator("tr[data-job-id]", { hasText: "reference.webm" });
const t0 = Date.now();
let last = "";
let ticks = 0;
while (Date.now() - t0 < 480000) {
  ticks += 1;
  if ((await row.count()) > 0) {
    last = ((await row.locator("span[class^='status-']").first().textContent().catch(() => "")) ?? "").trim();
    if (ticks % 8 === 1) console.log(`  t+${((Date.now() - t0) / 1000).toFixed(0)}s status: ${last || "(none)"}`);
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
console.log(`page errors: ${errors.length ? errors.slice(0, 3).join(" | ") : "none"}`);
await browser.close();
process.exit(last === "done" && errors.length === 0 ? 0 : 1);
