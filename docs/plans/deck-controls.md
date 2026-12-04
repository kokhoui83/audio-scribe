# Plan: lighter reels, controls that belong on the deck, and a Test key

Status: done (branch `feature/recording-deck`). Looked at in headless Chromium
and in the end-to-end tests with its fake microphone; not tried with a real
microphone, a shared tab or a loopback device. See Verification.

## Why

Review of the recorder and the cassette slot:

- The red reels were strong next to everything else on the page.
- The source was a dropdown, two checkboxes and two fields in the browser's own
  styling (blue ticks, light fields): they did not look like part of the deck.
- The slot was as wide as the page (about 990 px) around a 210 px cassette, so
  the cassette that slides in looked lost, and the options hung loose below it.
- The only way to find out whether the shared tab or the microphone works was to
  start a recording.

## Scope

In: FR-64 (test the input without recording); cream reels; the source as a
two-key switch; dropdown, fields and checkboxes restyled as parts of the deck;
the cassette slot in a bay of its own sized for the cassette, with the options
beside it and a groove between them.

Out: gain controls; a timeout for a test; remembering whether a test was on;
dropping files anywhere but on the slot.

## Decisions

**1. Cream, not red, for the reels.** Moulded plastic with a soft highlight and
a warm edge, from CSS variables (`--reel-hi`, `--reel-lo`, `--reel-edge`). The
Record key stays red: it is the convention and the only strong colour left.

**2. The source is two keys, built from radio buttons.** *Microphone* and
*Meeting: shared audio* are `input type=radio` in a `role=radiogroup` with a
label, drawn as keys with a lamp, so arrow keys and screen readers work as for
any radio group. Both keys have the same width. Considered and rejected: a
dropdown styled like the microphone list (the source has two values and is the
first choice anyone makes, so it should be visible without a click).

**2b. Nothing moves when the source changes.** *Also record my microphone* is
always shown. While the microphone is the only source it is ticked and locked
(the microphone is recorded anyway; the tooltip says so), and the user's own
choice for meetings is kept and comes back when a meeting is chosen. The list of
microphones keeps its space, invisible, when a meeting is recorded without the
microphone. Considered and rejected: hiding the option, which moved the row and
changed its height at some widths. An end-to-end check measures the height of the
row in each state.

**3. Native controls stay native.** The checkboxes are still checkboxes, drawn as
toggle switches with a lamp (`appearance: none`); the microphone list is still a
`select`, with a recessed look and a chevron. Nothing is replaced by a script
widget.

**4. The slot is the only place to drop files, and it is set apart.** A bay
with a "Tape in" label, a groove, and the options in their own column. A larger drop
target was rejected: the whole panel lighting up for a file is noisier than a
slot, and the page already has the slot as the single obvious target.

**5. Test is a key the user presses.** It reverses the earlier "no preview": a
preview opens the microphone while the user is still choosing, which `source.js`
avoids on purpose (Firefox withdraws the input names when the last track stops);
a key the user presses is an explicit decision to open it. While a test runs:

- the strips and the title (TESTING) work as in a recording; nothing is sent;
- **Record takes over the open input** instead of opening it again, so a shared
  tab is not chosen twice (`adopt`);
- changing the microphone restarts the test, which asks the user nothing; any
  change to or from a meeting stops it and says to press Test again, because
  restarting would open the share dialog without the user having asked;
- ending the share, leaving the page and starting a recording end it;
- Test is off while a recording goes on, which already shows the meters.

**6. The rules of the test are a function of what the browser provides.**
`createInputTest({ open, startMeters, chosenInputs, release, showProblem })`
holds the state; the page passes the real ones, the tests fakes.

## Steps

1. FR-64 in `docs/requirements.md`; scenarios in `web_page.feature` (the Test key,
   the labelled radio group) and `e2e/web_page.feature` (a test hears sound and
   lists no job; recording starts from a test).
2. Red: `tests/js/inputtest.test.mjs`, the TESTING cases in `signal.test.mjs` and
   `deck.test.mjs`, the markup tests.
3. `js/inputtest.js`; `startMeters(inputs, verb)`; `summarize(inputs, verb)`;
   `releaseSource` and the radio keys in `source.js`; `recorder.js` adopts a
   test, restarts or stops it when the source changes.
4. Markup and `deck.css`; reel colours in `app.css`.
5. Documentation: `design.md`, `how-to/recording.md`.

## Risks

| Risk | Handling |
| --- | --- |
| `:has()` draws the pressed key; old browsers show a plain radio | Radios stay usable; the pressed key is the only thing lost. Chrome, Edge, Safari and Firefox 121+ support it. |
| A test leaves the microphone open | The browser's own sign says so; the test ends on leaving the page, on Record and on Test. No timeout, because nobody asked for the setting. |
| Test on a shared tab asks the user to choose it | That is the point of the key. Record then reuses the choice. |

## Verification

`./t.sh` (the rules of the test with fake browser parts; the TESTING title; the
radio group and Test key in the markup) and `./e2e.sh` (Chromium with its fake
microphone: a test hears sound, lists no job and ends; Record during a test
records and ends the test). Looked at in headless Chromium at desktop and phone
width, idle and during a test.

Not verified: a real microphone, shared tab or screen, loopback device; Firefox
and Safari; the browser's own list of microphones in the restyled dropdown (its
pop-up is drawn by the browser); a screen reader on the source keys and the
toggles; the cassette sliding in and the reels turning (only still frames).
