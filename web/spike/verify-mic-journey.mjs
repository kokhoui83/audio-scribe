// The controlled version of the user's scenarios 1-3: headless Chromium with
// WebGPU forced off (WASM backend — no buffer-download flakiness), the speech
// file fed as the microphone, and the REAL engine. Does real speech become a
// real transcript? Also records what the page itself says about the input
// (state text, signal hint, meters) while recording.
import fs from "node:fs";
import { chromium } from "playwright";

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--use-file-for-fake-audio-capture=/tmp/mic-test.wav", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const page = await browser.newPage();
// Force the CPU backend: hide navigator.gpu so the page's own detection falls
// back to wasm (the engine's choose_device then agrees).
await page.addInitScript(() => {
  try {
    delete Navigator.prototype.gpu;
  } catch (_) {}
});
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto("http://127.0.0.1:8091/", { waitUntil: "domcontentloaded", timeout: 30000 });
console.log("gpu hidden:", await page.evaluate(() => !("gpu" in navigator)));
await page.waitForTimeout(3000);
console.log("state-text:", ((await page.locator("#state-text").textContent().catch(() => "")) ?? "").trim());

await page.locator("#record").click();
console.log("recording…");
for (let i = 0; i < 3; i++) {
  await page.waitForTimeout(4000);
  const state = ((await page.locator("#state-text").textContent().catch(() => "")) ?? "").trim();
  const hint = ((await page.locator("#signal-hint").textContent().catch(() => "")) ?? "").trim();
  const so_far = ((await page.locator("#so-far").textContent().catch(() => "")) ?? "").trim();
  console.log(`  t+${(i + 1) * 4}s state="${state}" hint="${hint}" so-far="${so_far.slice(0, 60)}"`);
}
await page.locator("#record").click(); // stop
console.log("stopped");

const row = page.locator("tr[data-job-id]", { hasText: "Recording" });
{
  const t0 = Date.now();
  let last = "";
  while (Date.now() - t0 < 180000) {
    if ((await row.count()) > 0) {
      last = ((await row.locator("span[class^='status-']").first().textContent().catch(() => "")) ?? "").trim();
      if (last === "done" || last === "failed") break;
    }
    await page.waitForTimeout(2000);
  }
  console.log(`recording job: ${last || "(never appeared)"} after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (last === "done") {
    await row.getByRole("button", { name: /^View/ }).first().click();
    const text = ((await page.locator("#viewer-text").textContent().catch(() => "")) ?? "").trim();
    console.log(`transcript: "${text.slice(0, 140)}"`);
  }
}
console.log("errors:", errors.length ? [...new Set(errors)].slice(0, 3).map((e) => e.slice(0, 160)).join(" | ") : "none");
await browser.close();
process.exit(0);
