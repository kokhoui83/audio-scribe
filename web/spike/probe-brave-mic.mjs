// The decisive mic test: playwright grants the microphone permission to the
// context (no prompt), Brave's macOS TCC permission applies (the user granted
// it), and we measure the RMS of the live default-input track. Headless first.
import { chromium } from "playwright";

const headless = process.argv[2] !== "headed";
const browser = await chromium.launch({ headless, executablePath: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" });
const context = await browser.newContext({ permissions: ["microphone"] });
const page = await context.newPage();
await page.goto("http://127.0.0.1:8091/", { waitUntil: "domcontentloaded", timeout: 30000 });
// A trusted click gives the page user activation, which the AudioContext
// needs: without it the context stays suspended and the analyser reads zeros
// no matter what the microphone hears.
await page.click("body", { force: true }).catch(() => {});
const out = await Promise.race([
  page.evaluate(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      const ctx = new AudioContext();
      await ctx.resume();
      const state_after_resume = ctx.state;
      const an = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      let peak = 0;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        peak = Math.max(peak, Math.sqrt(sum / buf.length));
      }
      ctx.close();
      return { track: track.label, muted: track.muted, state_after_resume, rms_peak: peak.toFixed(5) };
    } catch (e) {
      return { error: String(e).slice(0, 140) };
    }
  }),
  new Promise((resolve) => setTimeout(() => resolve({ error: "getUserMedia did not answer in 30 s" }), 30000)),
]);
console.log(headless ? "headless" : "headed", JSON.stringify(out));
await browser.close();
process.exit(0);
