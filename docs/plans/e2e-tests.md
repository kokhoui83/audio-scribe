# Plan: end-to-end tests of the web page

Status: done (branch `feature/web-page-usability`). Run locally; the CI job
was not run on GitHub.

## Why

The tests of the page read its files (`web_page.feature`) or run its scripts in
jsdom (`tests/js`). Neither runs the page in a browser against the real API, so
nothing proved that the pieces work together: that a button reached by its
accessible name does what it says, that keyboard focus survives a real refresh,
that a real microphone recording is sent, finished and transcribed.

## Scope

In: eight journeys through the page in Chromium (QR-06): upload and read a
transcript, name speakers, cancel and retry, delete with confirmation, keyboard
focus across a refresh, a problem shown inline, an unreachable server, a
recording with the default microphone.

Out: recording a shared tab or screen and mixing (a browser cannot be given a
share without a person; see the audio-source plan); Firefox and WebKit; screen
readers; visual comparison.

## Decisions

**1. Gherkin with pytest-bdd, as the other scenarios.** Playwright for Python
with its sync API, without `pytest-playwright`: its fixtures and options are
more than the few lines of set-up needed here (`tests/e2e/conftest.py`).
Considered and rejected: Playwright's own JavaScript test runner (a second
language and a second way of writing scenarios), and Cypress.

**2. The real API and page, fake speech models.** uvicorn runs `create_app`
in a thread on a free port, on top of the same `World` as the acceptance tests
(in-memory queue, real data folder in a temp directory, fake clock and models).
No model is loaded, and the queue is as trustworthy as the contract tests make
it. Considered and rejected: the full `docker compose` stack with PostgreSQL
and a worker (slow, needs models or a fake worker image, and tests nothing more
about the page).

**3. The worker runs when a scenario says so.** Steps call `world.work()`, so
what the page shows is known and nothing waits for a timer in the worker. The
page's own two-second refresh is awaited with Playwright's retrying `expect`
(10 s).

**4. The fake microphone makes real audio, which is not text.** A
`MicrophoneDecoder` (a `FakeDecoder` that says one fixed sentence for anything
that is not text) lets the recording journey go through the whole page and API,
including the pieces and the finish, and into a transcript.

**5. A separate image and command.** The `e2e` stage is the `test` stage plus
Chromium (2.7 GB against 1.2 GB), started by `./e2e.sh` and by a second CI
job. `./t.sh` is unchanged and does not collect `tests/e2e`, which has no
Playwright to import there. Considered and rejected: putting the browser into
the `test` image (every test run pays for it), and a pytest marker that skips
the journeys without a browser (they would be skipped without anyone noticing).

**6. Results are files, and only failures leave evidence.** A failed scenario
leaves a screenshot and a Playwright trace (screenshots, DOM snapshots, network,
console; `playwright show-trace`); a passing one leaves nothing, so the folder is
the list of what to look at. A trace is recorded for every scenario and thrown
away when it passes, because the cost is small (the whole run still takes about
20 s) and a failure cannot be repeated to record one. `junit.xml` is written for
every run. Considered and rejected: an HTML report (`pytest-html`: one more
dependency for something the terminal and the traces already show), and video
(larger than a trace and less useful).

**7. Buttons are found by role and accessible name** (`View interview.mp3`), so
the labels added for QR-10 are exercised too.

## Steps

- [x] 1. QR-06 extended; `tests/features/e2e/web_page.feature`.
- [x] 2. Dockerfile `e2e` stage, `requirements/e2e.txt`, `e2e` service in
      `compose.test.yaml`, `e2e.sh`.
- [x] 3. Red: eight scenarios failing on the first undefined step.
- [x] 4. `tests/e2e/conftest.py` (server, browser, page, pop-ups, script
      errors), the steps; `World.decoder` and `FakeDecoder.parse` so that a
      test can replace what is "heard".
- [x] 5. Green, then checked for teeth (below).
- [x] 6. CI job, `AGENTS.md`, development guide, design, this plan.
- [x] 7. Results: `junit.xml` for every run; a screenshot and a trace for each
      failed scenario, written to `test-results/` and attached to the CI run.

## Risks

| Risk | Handling |
| --- | --- |
| Flaky waits | No fixed sleeps except the recording length; every state is awaited with a retrying `expect`. |
| A browser update changes behaviour | `playwright` is pinned in `requirements/e2e.txt`; it brings its own Chromium. |
| The journeys are slow | About 20 s for all eight; they run apart from `./t.sh` and in their own CI job. |
| The e2e image is large | It is built only for `./e2e.sh` and its CI job; the deployment images are untouched. |

## Verification

`./e2e.sh` passes (8 scenarios, about 20 s), `./t.sh` still passes and does not
collect them. Checked for teeth by breaking the page four ways, each of which
fails exactly the scenarios it should: rebuilding the job table on every
refresh (the focus scenario), reporting problems with `alert()` (the problem
scenario), removing the buttons' accessible names (five scenarios, which also
shows that they are looked up by name), and never finishing a recording (the
recording scenario).

The results were checked by breaking the page on purpose (removing the buttons'
names): before the change the failure left no files; after it, `junit.xml`
(1 failure), a screenshot showing the page as the user would have seen it, and a
trace with 23 screencast frames and the DOM snapshots; a passing run leaves only
`junit.xml`.

Not verified: opening a trace in the `show-trace` viewer (the zip was inspected,
not viewed); the GitHub Actions job and its artifact upload (the same commands
run locally);
Firefox and WebKit; recording a shared tab or screen; screen readers.
