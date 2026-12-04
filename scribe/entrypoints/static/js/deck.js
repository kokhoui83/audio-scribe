// The strips of the recording deck: for every input a VU meter, a moving waveform, a peak bar and a
// badge that says in words whether sound is arriving. Drawing only; what the signal is, is decided in
// signal.js and what happens when, in meters.js.

import { $, el } from "./dom.js";
import { LABELS } from "./signal.js";

export const HISTORY = 120;      // waveform columns: about two seconds at 60 frames a second
const PEAK_LEDS = 20;
const NEEDLE_PIVOT = "80 90";

// A half-moon scale like the one on a studio VU meter, with the last fifth in red.
function meterFace() {
  const marks = [];
  for (let i = 0; i <= 10; i++) {
    const angle = (-50 + i * 10) * Math.PI / 180;
    const [x1, y1, x2, y2] = [68, 59].flatMap((radius) => [80 + radius * Math.sin(angle), 90 - radius * Math.cos(angle)]);
    marks.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${i >= 8 ? "hot" : ""}" stroke-width="${i % 5 ? 1 : 2}"/>`);
  }
  return `<svg viewBox="0 0 160 92" focusable="false">${marks.join("")}`
    + `<path class="redzone" d="M${80 + 63 * Math.sin(0.35)} ${90 - 63 * Math.cos(0.35)} A63 63 0 0 1 ${80 + 63 * Math.sin(0.87)} ${90 - 63 * Math.cos(0.87)}"/>`
    + `<text x="80" y="52" text-anchor="middle">VU</text>`
    + `<g class="needle" transform="rotate(-50 ${NEEDLE_PIVOT})"><line x1="80" y1="90" x2="80" y2="28"/></g><circle class="pivot" cx="80" cy="90" r="5"/></svg>`;
}

function makeStrip({ name, detail }) {
  const badge = el("span", { className: "sig" }, el("span", { className: "led" }), el("span", { className: "word" }));
  const face = el("div", { className: "vu" });
  face.innerHTML = meterFace();  // fixed markup built above; nothing the user typed goes in
  const canvas = el("canvas", { className: "wave", width: 480, height: 160 });
  const peakBar = el("div", { className: "peak" }, ...Array.from({ length: PEAK_LEDS }, () => el("i")));
  const root = el("div", { className: "strip" },
    el("div", { className: "strip-head" }, el("b", {}, name), el("span", { className: "device" }, detail || ""), badge),
    el("div", { className: "meters" }, face, el("div", { className: "scope" }, canvas)),
    peakBar);
  root.dataset.input = name;
  return { root, badge, canvas, needle: root.querySelector(".needle"), leds: [...peakBar.children] };
}

// Waveform columns, newest on the right. Without a 2D context (a test, an old browser) there is no wave.
function drawWave(canvas, history, loud) {
  if (!globalThis.CanvasRenderingContext2D) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const middle = canvas.height / 2, step = canvas.width / HISTORY;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const style = getComputedStyle(canvas);
  context.strokeStyle = style.getPropertyValue("--wave-rest") || "#1f4a33";
  context.beginPath(); context.moveTo(0, middle); context.lineTo(canvas.width, middle); context.stroke();
  context.strokeStyle = style.getPropertyValue(loud ? "--wave-loud" : "--wave") || "#7dffb2";
  context.lineWidth = step - 1;
  context.beginPath();
  history.forEach((peak, i) => {
    const half = Math.min(1, peak) * (middle - 8);
    context.moveTo(i * step, middle - half); context.lineTo(i * step, middle + half + 1);
  });
  context.stroke();
}

// Replaces the strips. `live` is false before and after a recording: they stay as a preview of what will be recorded.
export function showStrips(inputs, live) {
  const strips = inputs.map((input) => makeStrip(input));
  strips.forEach((strip, i) => {
    strip.root.classList.toggle("off", !live);
    paintStrip(strip, { level: 0, state: "none", history: new Array(HISTORY).fill(0) });
    strip.name = inputs[i].name;
  });
  $("channels").replaceChildren(...strips.map((strip) => strip.root));
  return strips;
}

export function paintStrip(strip, { level, state, history }) {
  strip.needle.setAttribute("transform", `rotate(${-50 + Math.min(1, level) * 100} ${NEEDLE_PIVOT})`);
  const lit = Math.round(Math.min(1, level) * PEAK_LEDS);
  strip.leds.forEach((led, i) => { led.className = i < lit ? `on${i >= 18 ? " red" : i >= 14 ? " amber" : ""}` : ""; });
  strip.root.dataset.signal = state;
  strip.badge.dataset.state = state;
  strip.badge.querySelector(".word").textContent = LABELS[state];
  drawWave(strip.canvas, history, state === "too-loud");
}
