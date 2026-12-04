// Watches the inputs of a recording and keeps the strips of the deck up to date: once per animation
// frame it reads each input's level, works out whether sound is arriving (signal.js) and paints
// the strip (deck.js). Before and after a recording the strips are dimmed.

import { $ } from "./dom.js";
import { HISTORY, paintStrip, showStrips } from "./deck.js";
import { readerFor } from "./levels.js";
import { hear, newTracker, skip, stateOf, summarize } from "./signal.js";

const FRAME_GAP_LIMIT_MS = 1000;  // a longer gap between frames means the page was in the background
const RISE = 0.5, FALL = 0.12;    // how fast a needle follows the level up and down

const browser = {
  now: () => performance.now(),
  schedule: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
  reader: readerFor,
};

function say(title, hint) {
  $("state-text").textContent = title;
  $("signal-hint").textContent = hint;
}

// The strips as a preview of what is chosen, with nothing being recorded.
export function showIdleStrips(inputs) {
  showStrips(inputs.map((input) => ({ ...input, detail: "not recording" })), false);
  say("READY", "");
}

// An input whose level cannot be read stays dimmed instead of reporting a silence that may not be there.
function open(input, strip, env, now) {
  try { return { input, strip, reader: env.reader(input), tracker: newTracker(now), level: 0, history: new Array(HISTORY).fill(0) }; }
  catch (_) { paintStrip(strip, { level: 0, state: "none", history: new Array(HISTORY).fill(0) }); return null; }
}

// Returns the function that stops watching, releases the readers and dims the strips again. `verb` is
// what the deck says it is doing: RECORDING, or TESTING when the input is only being tried.
export function startMeters(inputs, verb = "RECORDING", env = browser) {
  const strips = showStrips(inputs, true);
  const started = env.now();
  const channels = inputs.map((input, i) => open(input, strips[i], env, started)).filter(Boolean);
  let handle = null, last = started;
  say(verb, "");

  function frame(now) {
    const gap = now - last;
    last = now;
    for (const channel of channels) {
      if (gap > FRAME_GAP_LIMIT_MS) channel.tracker = skip(channel.tracker, gap);
      const peak = channel.reader.peak();
      channel.tracker = hear(channel.tracker, peak, now);
      channel.level += (peak - channel.level) * (peak > channel.level ? RISE : FALL);
      channel.history = [...channel.history.slice(1), peak];
      channel.state = stateOf(channel.tracker, now);
      paintStrip(channel.strip, { level: channel.level, state: channel.state, history: channel.history });
    }
    const said = summarize(channels.map(({ input, state }) => ({ name: input.name, kind: input.kind, state })), verb);
    say(said.title, said.hint);
    handle = env.schedule(frame);
  }
  handle = env.schedule(frame);

  return function stop() {
    env.cancel(handle);
    handle = null;
    channels.forEach((channel) => channel.reader.close());
    showIdleStrips(inputs);
  };
}
