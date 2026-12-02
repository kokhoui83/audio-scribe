# Plan: web page usability

Status: done (branch `feature/web-page-usability`). Browser behaviour was tried
in Chromium against a stand-in server; see Verification.

## Why

A review of `static/index.html` found, besides the code being one 590-line
file, three things that hurt people using the page:

- The job table was rebuilt every two seconds. A button reached with the
  keyboard lost its focus within two seconds, and a click could land on a
  button that had just been replaced. Measured in Chromium: after one refresh
  `document.activeElement` was `BODY`.
- Nothing was announced to screen readers; buttons were all called "View" or
  "Delete" whatever the file; the actions column had an empty header.
- White text on the dark theme's accent and stop colours had a contrast of
  2.7 and 2.5, below the 4.5 that WCAG AA asks for.

## Scope

In: FR-43 (refresh without disturbing the user), FR-44 (problems on the page,
not in pop-ups), QR-10 (accessibility); splitting the page into files.

Out: a Content-Security-Policy header (the split makes it possible, nothing
asks for it yet); replacing the delete confirmation by an in-page dialog; a
framework or bundler; automated tests of the recorder and the source picker.

## Decisions

**1. Rows are kept, not rebuilt.** A row is replaced only when its job (as
JSON) changed, and focus is given back to the same button afterwards.
Considered and rejected: skipping the refresh while something has focus (a
page that stops updating while you tab through it is worse), and diffing cell
by cell (more code for no visible gain).

**2. Live regions only receive changes.** `role="alert"` for banners and
problems, `role="status"` for the recording note. Banners are compared by text
before they are replaced, otherwise the same warning would be read out every
two seconds.

**3. Problems are inline and dismissible; delete still confirms.** A `confirm()`
before a destructive action is native, keyboard-accessible and blocks by design,
so it stays. Everything that used `alert()` now uses `showProblem`.

**4. Plain ES modules, no build.** The page was one file and the project has no
JavaScript tooling; modules need none. A cycle between the job table and the
refresh loop is avoided by letting parts register a refresh task.

**5. Two kinds of test, neither in a browser.** The scenarios read the served
files: markup roles and labels by parsing, contrast by parsing the colour
variables, and for behaviour only that the mechanism is present.
`tests/webpage.py` follows `<link>`, `<script src>` and `import` so that the
split does not hide anything from them. The script tests (`tests/js`) run the
real modules against the real markup in jsdom and cover what broke before:
rows, focus, one refresh at a time, banners, problems. Considered and
rejected: adding a browser to the test image (hundreds of MB for a few
checks), and testing the recorder and picker with mocked `MediaRecorder` and
`getUserMedia`, which would test the mocks.

**6. Node only in the test image.** A `webtests` build stage runs `npm ci` on
`node:24-slim`; the `test` stage copies `node` and `node_modules` from it. The
api and worker images are untouched (checked: no `node`, no `node_modules`).
The tests are started by a pytest test, so `./t.sh` and CI run them without a
change to either; with no Node installed that test is skipped.

**7. Speaker colours became variables** with lighter values in the dark theme,
so they are covered by the contrast scenario.

## Steps

- [x] 1. FR-43, QR-10 and `tests/features/web_page.feature`; `QR-` tags
      registered in `tests/conftest.py`.
- [x] 2. Red: eight scenarios failing for the expected reasons (no roles, no
      labels, an empty header, dark-theme contrast of 2.71 and 2.52, no row
      identity, no visibility handling).
- [x] 3. Green: colours, roles, labels, in-place refresh, pause while hidden.
- [x] 4. FR-44 and its scenarios (red), `tests/webpage.py`.
- [x] 5. Refactor: `index.html` split into markup, `app.css` and `js/`;
      `alert()` replaced; small items (class toggling, one `pad`, no chained
      assignment, object URL released, no inline style strings, theme-aware
      speaker colours); static route with `Cache-Control: no-cache`.
- [x] 6. Documentation: design, development guide, this plan.
- [x] 7. Script tests: `tests/js` (42), jsdom in a `webtests` stage, started
      from `tests/integration/test_web_scripts.py`.

## Risks

| Risk | Handling |
| --- | --- |
| The string checks pass while the behaviour is broken | The behaviour was run in a browser; see below. The checks are the regression net, not the proof. |
| A script that does not load leaves a blank page | `tests/webpage.py` fails when any referenced file answers other than 200. |
| An old script served from cache after an upgrade | `no-cache` on the page and its files. |

## Verification

`./t.sh` passes. The script tests were checked for teeth by breaking the code
six ways, each of which fails at least one test: rebuilding the table on every
refresh (the original bug, six failures), dropping the focus restore, rebuilding
unchanged banners, removing the one-refresh-at-a-time guard, refreshing a hidden
page, and showing a repeated problem twice. (One of them first slipped through:
the timer test let the first refresh absorb the others; it now waits for each
refresh to finish.) In addition, with Chromium (Playwright) against a stand-in
server that serves the real files and a fake API, and Chromium's fake
microphone:

- focus stays on the same node across three refreshes while another row
  changes; when the focused row changes, focus returns to the same action, or
  to the row's first button when that action is gone; removed jobs lose their
  row; reordering works; the original page loses focus after one refresh;
- an unchanged banner is not rebuilt; no requests are made while the page is
  hidden, and one is made at once when it is shown;
- a failing action, a failing name change inside the dialog, and an
  unreachable server are reported inline; deleting still asks to confirm;
- recording from the (fake) default microphone: the job is created, pieces
  are sent, the text so far appears, Stop finishes it, buttons toggle.

Not verified: the recorder and source picker beyond that one manual run; any
screen reader (announcements were checked as attributes, not heard);
recording a shared tab or screen, or mixing it with the microphone;
Firefox and Safari; the light-theme appearance beyond the contrast numbers;
the stand-in script is not part of the repository.
