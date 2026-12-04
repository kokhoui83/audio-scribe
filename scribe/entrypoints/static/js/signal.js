// Whether sound is arriving on an input, and what the page says about all inputs together.
// Pure functions of a level and a time, so that they can be tested without a microphone or a clock.

const HEARD_PEAK = 0.02;      // about -34 dBFS: below this it is room hiss, not sound
const CLIPPING_PEAK = 0.99;   // the signal reached the top of the range
const RECEIVING_MS = 1500;    // sound this recently counts as "receiving"; a pause in speech is shorter
const NO_SIGNAL_MS = 5000;    // silence this long is worth telling the user about
const CLIPPING_MS = 1000;

export const LABELS = {
  receiving: "RECEIVING", quiet: "QUIET", waiting: "WAITING", "no-signal": "NO SIGNAL", "too-loud": "TOO LOUD", none: "NO INPUT",
};

// A tracker remembers when sound and distortion were last seen. It is replaced, never changed.
export const newTracker = (now) => ({ startedAt: now, heardAt: null, clippedAt: null });

export const hear = (tracker, peak, now) => ({
  ...tracker,
  heardAt: peak >= HEARD_PEAK ? now : tracker.heardAt,
  clippedAt: peak >= CLIPPING_PEAK ? now : tracker.clippedAt,
});

// Frames stop while the page is in the background, so nothing is known about that time: it is skipped.
const later = (time, ms) => (time === null ? null : time + ms);
export const skip = (tracker, ms) => ({
  startedAt: tracker.startedAt + ms, heardAt: later(tracker.heardAt, ms), clippedAt: later(tracker.clippedAt, ms),
});

export function stateOf(tracker, now) {
  if (tracker.clippedAt !== null && now - tracker.clippedAt < CLIPPING_MS) return "too-loud";
  if (tracker.heardAt === null) return now - tracker.startedAt < NO_SIGNAL_MS ? "waiting" : "no-signal";
  const silence = now - tracker.heardAt;
  if (silence < RECEIVING_MS) return "receiving";
  return silence < NO_SIGNAL_MS ? "quiet" : "no-signal";
}

const WHAT_TO_CHECK = {
  shared: "Is the meeting muted, or is the wrong tab or screen shared?",
  microphone: "Is the microphone muted, or is the wrong input chosen?",
};

// The state of the whole recording (or test): a title for the deck, and a sentence for each input that needs attention.
export function summarize(inputs, verb = "RECORDING") {
  const problems = inputs.filter((input) => input.state === "no-signal" || input.state === "too-loud");
  if (!problems.length) return { title: verb, hint: "" };
  const first = problems[0];
  const title = first.state === "too-loud" ? `${verb} — TOO LOUD` : `${verb} — CHECK ${first.name.toUpperCase()}`;
  const hint = problems.map((input) => input.state === "too-loud"
    ? `${input.name} is distorting. Move back or lower its input level.`
    : `${input.name}: no sound for 5 seconds. ${WHAT_TO_CHECK[input.kind] || ""}`.trim()).join(" ");
  return { title, hint };
}
