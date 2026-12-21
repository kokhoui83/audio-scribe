// Where does the fake capture device stop answering? Stage-by-stage probe:
// launch, goto, getUserMedia, AudioContext, RMS — each timed, each raced with
// a timeout so a hang names itself. Usage:
//   node verify/probe-gum.mjs [chrome|brave] [headed|headless]
import { chromium } from "playwright";

const browser_name = process.argv[2] ?? "chrome";
const headed = (process.argv[3] ?? "headless") === "headed";
const executable =
  browser_name === "brave"
    ? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
    : process.env.CHROMIUM_PATH;

const t0 = Date.now();
const stage = (name, detail = "") => console.log(`t+${((Date.now() - t0) / 1000).toFixed(1)}s ${name}${detail ? ` — ${detail}` : ""}`);

const fake = process.argv[4] === "fake";
const tone_only = process.argv[4] === "tone"; // fake device, no file: Chrome's own tone
const fake_file = process.argv[5] || "/tmp/mic-test.wav";
const no_processing = process.argv[6] === "raw";
stage("launch", `${browser_name} headed=${!headed} fake=${process.argv[4] ?? "none"}${fake ? ` file=${fake_file}` : ""}`);
const browser = await chromium.launch({
  headless: !headed,
  executablePath: executable,
  args:
    fake || tone_only
      ? [
          "--autoplay-policy=no-user-gesture-required",
          ...(fake ? [`--use-file-for-fake-audio-capture=${fake_file}`] : []),
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream",
        ]
      : [],
});
stage("launched");

const context = await browser.newContext({ permissions: ["microphone"] });
const page = await context.newPage();
page.on("pageerror", (e) => stage("pageerror", String(e).slice(0, 120)));

stage("goto");
await page.goto("http://127.0.0.1:8091/", { waitUntil: "domcontentloaded", timeout: 15000 });
stage("loaded");

// A trusted click, for the AudioContext's user activation.
await page.click("body", { force: true }).catch(() => {});

stage("getUserMedia", "raced with 20 s");
const out = await Promise.race([
  page
    .evaluate(async () => {
      const res = {};
      // What does the page itself think about microphone permission? macOS TCC
      // can deliver silence for a track that reports live and unmuted, so the
      // permission state is the ground truth for "is this TCC or not".
      try {
        const perm = await navigator.permissions.query({ name: "microphone" });
        res.permission_state = perm.state;
      } catch (e) {
        res.permission_state = `query failed: ${String(e).slice(0, 60)}`;
      }
      // First, a self-test: an oscillator through the same kind of chain must
      // read non-zero, or the measurement path — not the device — is at fault.
      {
        const ctx = new AudioContext();
        await ctx.resume();
        const an = ctx.createAnalyser();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.5;
        osc.connect(gain).connect(an);
        const mute = ctx.createGain();
        mute.gain.value = 0;
        an.connect(mute).connect(ctx.destination);
        osc.start();
        const buf = new Float32Array(an.fftSize);
        let peak = 0;
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 100));
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += v * v;
          peak = Math.max(peak, Math.sqrt(sum / buf.length));
        }
        osc.stop();
        res.oscillator_ctx_state = ctx.state;
        ctx.close();
        res.oscillator_rms = peak.toFixed(5);
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      const info = { track: track.label, muted: track.muted, ready: track.readyState };
      const ctx = new AudioContext();
      await ctx.resume();
      info.ctx_state = ctx.state;
      const an = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(an);
      // An analyser with no path to the destination may not pull the graph in
      // Chrome: route it through a zero gain so the samples actually flow.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      an.connect(mute).connect(ctx.destination);
      const buf = new Float32Array(an.fftSize);
      let peak = 0;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        peak = Math.max(peak, Math.sqrt(sum / buf.length));
      }
      info.rms_peak = peak.toFixed(5);
      ctx.close();
      return { ...res, ...info };
    })
    .then((r) => ({ ok: true, ...r })),
  new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: "getUserMedia/analyser did not answer in 20 s" }), 20000)),
]);
stage("getUserMedia answered", JSON.stringify(out));

// browser.close() has been seen to hang for minutes (headless Chrome for
// Testing, unapproved for the microphone); race it so the probe always ends.
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 8000))]);
stage("done");
process.exit(0);