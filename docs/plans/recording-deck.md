# Plan: the recording deck

Status: done (branch `feature/recording-deck`). Tried in Chromium with a fake
microphone; not tried with a real microphone, a tab share or a loopback
device. See Verification.

## Why

The page showed a pulsing dot and a clock while recording. A silent tab
share, a muted meeting or a dead microphone looked the same as a good
recording; the user found out from an empty transcript. The record panel also
looked like the rest of the page although it is the main action, and its
controls were spread over four rows.

## Scope

In: FR-60. A recorder styled as a two-track tape deck: red open-spoke reels
that turn while recording, a red tape counter, and one strip per recorded
input with a VU meter, a moving waveform, a peak bar and a badge that says in
words whether sound arrives. The record controls move into the deck. The drop
area becomes a cassette slot. A silent or distorting input is reported on the
page.

Out: a live preview of the microphone level before recording that opens the
microphone by itself (it would open it while the user is still choosing, which
`source.js` goes out of its way to avoid; a Test key the user presses came
later, see [the deck controls](deck-controls.md)); a setting for the thresholds; stopping or warning by
sound or pop-up; levels on the server; gain controls (the knobs of the
mock-up were decoration and were left out).

## Decisions

**1. Levels are read in the browser, from the stream that is recorded.** An
`AnalyserNode` per input, read once per animation frame. In a meeting the
shared audio and the microphone are tapped before they are mixed, so each strip
shows its own source. The recording is unchanged. Considered and rejected:
metering the mixed stream (a silent tab behind a talking microphone would not
show), and the server measuring the pieces it receives (five seconds late, and
nothing to show before the first piece).

**2. The rules are pure functions** (`js/signal.js`). A tracker holds when
sound and distortion were last seen; `stateOf(tracker, now)` gives
`waiting`, `receiving`, `quiet`, `no-signal` or `too-loud`. Sound is a peak of
0.02 (about -34 dBFS) or more; receiving is sound within 1.5 s; no signal is
5 s without any; too loud is a peak of 0.99 within 1 s. Before the first sound
the state is *waiting*, not *receiving*: claiming sound that was never heard is
the failure this feature exists to prevent.

**3. A warning, not an interruption.** A silent or distorting input turns its
badge amber or red, changes the title of the deck and puts a sentence in a
`role="status"` region (what happened and what to check). The recording goes
on. Considered and rejected: a banner after 15 s, which adds a second
place for the same message, and stopping the recording, since a listener who
says nothing for a minute is normal.

**4. Words first.** Every state has a word in the badge; the colour and the
lamp only add to it. The reels, scope and needle are `aria-hidden`; the
counter is a `role="timer"`. Reels stop under `prefers-reduced-motion`.
The deck is dark in both themes, so its colours are `--deck-*` variables that
the theme does not change, and the contrast test covers each pair.

**5. Time away is skipped.** `requestAnimationFrame` stops while the tab is in
the background, so a gap between frames of more than a second shifts the
tracker instead of counting as silence.

**6. Inputs that cannot be read stay dimmed.** If an `AudioContext` cannot be
made for an input, its strip says NO INPUT instead of reporting a silence that
may not exist. The recording does not depend on the meters.

**7. The shared audio is called "Shared audio".** The picker also shares whole
screens, so "Shared tab" would be wrong half the time.

## Steps

1. FR-60 in `docs/requirements.md`; two scenarios in
   `tests/features/web_page.feature`, one in `tests/features/e2e/web_page.feature`.
2. Red: `tests/js/signal.test.mjs`, `tests/js/deck.test.mjs`.
3. `js/signal.js`, `js/deck.js`, `js/levels.js`, `js/meters.js`; `source.js`
   returns the separate inputs; `recorder.js` starts and stops the meters.
4. `index.html`, `deck.css`, deck colours in `app.css`; the contrast test
   covers the deck colours.
5. Documentation: `docs/design.md`, `docs/how-to/recording.md`.

## Risks

| Risk | Handling |
| --- | --- |
| A listener-only phase of a meeting makes the microphone "no signal" | The badge turns amber and the hint says what to check; nothing stops. Documented in `recording.md`. |
| A browser withholds the analysis of a share's audio | The strip would read silence. The hint names the shared audio and what to check, which is also the right advice. Not verified in Firefox or Safari. |
| Two extra `AudioContext`s per recording | They only read; both are closed when the recording ends. |

## Verification

`./t.sh` (unit tests of the rules and of the strips in jsdom with a hand-turned
clock and fake levels; markup, roles and the contrast of every deck colour pair)
and `./e2e.sh` (Chromium with its fake microphone: the strip says NO INPUT,
then hears sound while recording, then NO INPUT again). Chromium's fake
microphone beeps at full scale, so the browser test accepts RECEIVING or TOO
LOUD.

Looked at in headless Chromium at desktop and phone width, before a recording.

Not verified: the strips with a real microphone, a shared tab, a shared
screen, a loopback device; Firefox and Safari; the reels turning and the
cassette sliding in (animations were not watched, only still frames); a screen
reader reading the badge and the hint.
