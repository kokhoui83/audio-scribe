// Probe getUserMedia on a secure origin (the app's own page): does the
// --use-file-for-fake-audio-capture file reach the stream? Measures the RMS of
// the live mic track through an AnalyserNode, in headless and headed.
import { chromium } from "playwright";

const mode = process.argv[2] === "headed" ? false : true;
const browser = await chromium.launch({
  headless: mode,
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--use-file-for-fake-audio-capture=/tmp/mic-test.wav", "--use-fake-ui-for-media-stream"],
});
const page = await browser.newPage();
const console_errors = [];
page.on("console", (m) => m.type() === "error" && console_errors.push(m.text().slice(0, 120)));
await page.goto("http://127.0.0.1:8091/", { waitUntil: "domcontentloaded", timeout: 30000 });
const out = await page.evaluate(async () => {
  const res = { mediaDevices: !!navigator.mediaDevices };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const track = stream.getAudioTracks()[0];
    res.track = `${track.label} muted=${track.muted} ready=${track.readyState}`;
    const ctx = new AudioContext();
    res.ctx = ctx.state;
    const an = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      peak = Math.max(peak, Math.sqrt(sum / buf.length));
    }
    res.rms_peak = peak.toFixed(5);
    ctx.close();
  } catch (e) {
    res.error = String(e).slice(0, 100);
  }
  return res;
});
console.log(process.argv[2], JSON.stringify(out), "console errors:", console_errors.length ? console_errors.slice(0, 2).join(" | ") : "none");
await browser.close();
process.exit(0);
