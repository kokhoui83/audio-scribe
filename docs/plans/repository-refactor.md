# Plan: refactor the repository layout, guarded by tests

Status: **phases 0 to 2 done**, except 1.3, which waits for the web
edition's step 19. Phase 3 (the browser journeys) is done. Phase 4 has started: rendering
and transcript building run from shared cases (4.1, 4.2); job is next. Phase 5 is not
started. No behaviour has changed by the refactor itself. See Progress at the end.

## Why

The layout has grown around two editions (the server and the browser web
edition), and a review found places where it no longer says what things are:
two Node projects with no stated relation, page scripts the web edition builds
from but that live under the server's `entrypoints/`, a Python domain and its
hand-ported TypeScript copy kept in step only by convention, tooling tests
filed as unit tests, and mixed naming. None of it is a bug; all of it makes the
next change slower and riskier.

A refactor must not change behaviour. So each step is judged by the tests
before and after it, and the tests must be good enough to notice a break. This
plan first checks that they are (phase 0), then orders the moves by risk.

## Scope

In: file and folder layout, test organisation, documentation structure, the
shared test cases between the two domains, the tests needed to guard all of
that. Out: any change of behaviour, of requirements, or of the public API.

## Baseline (2026-12-21, branch `fix/tidy-web-verification-and-docs`)

| Suite | Command | Result |
| --- | --- | --- |
| Server: format, lint, unit, contract (PostgreSQL), integration, acceptance, page scripts | `./t.sh` | 447 passed, 0 skipped |
| Server page in Chromium | `./e2e.sh` | 18 passed |
| Web edition typecheck | `cd web && npm run typecheck` | clean |
| Web edition unit and acceptance | `cd web && npm test` | 262 passed |
| Web edition in Chromium | `./web/e2e.sh` | 6 passed |

Every step below must end with the same five rows green, and with counts
equal to these, or higher only by the tests the step adds. A test that turns
from passed into skipped counts as a failure (see the risk on silent skips).

## Requirement coverage

Each of the 75 IDs in `requirements.md` was searched for in the feature files
and in every test (`tests/`, `tests/js/`, `web/tests/`). A search by ID only
finds tests that name the requirement; a test can cover one without naming it.
So each gap below was also searched by keyword, and the result is noted.

**57 of 75** are tagged on at least one Gherkin scenario. **5** are named only
by tests, not by a scenario. **13** are named nowhere.

### Named nowhere (13)

| ID | Requirement (short) | What the keyword search found | Action in phase 0 |
| --- | --- | --- | --- |
| FR-13 | Local speech models only, no language model | `test_architecture.py` lists the speech frameworks but does not check this rule. | Record as checked by review: dependencies are in `requirements/*.txt`, and a test cannot prove that no language model is used. |
| FR-30 | Durable queue: jobs survive a restart | Repository contract tests run against PostgreSQL; `reliability.feature` covers crashes. No test restarts and then reads back. | Add a contract test: write jobs, open a new repository on the same database, find them. Tag it FR-30. |
| FR-31 | A job is processed by exactly one worker | `test_a_job_is_claimed_only_once` (contract) covers it, untagged. | Name FR-31 in that test, and in the crashed-worker scenarios. |
| FR-81 | Compose web profile: artifacts in a volume, checksums | `tests/unit/test_web_artifacts_script.py` covers it, untagged. | Name FR-81 in the module docstring. |
| QR-01 | `docker compose up` is enough | None (CI builds the images). | Record as checked by CI and the getting-started guide. |
| QR-02 | CPU by default, GPU by configuration | `test_settings.py` covers defaults and `DEVICE=cuda`. | Name QR-02 there. |
| QR-03 | No network after the model download | None for the server. | Record as unverified for the server (offline run by hand); FR-80 covers the web edition. |
| QR-04 | Reachable from localhost only by default | `compose.yaml` binds `127.0.0.1`; no test reads it. | Add a test: every published port in `compose.yaml` defaults to `127.0.0.1`. |
| QR-05 | Rules do not depend on frameworks | `test_architecture.py` enforces it, untagged. | Name QR-05 in that module. |
| QR-07 | Logs to stdout, failures visible on the page | `entrypoints/logs.py` has no test; the page shows failed jobs (FR scenarios). | Add a unit test that logging goes to stdout. |
| QR-08 | No silent slow-down on an unusable GPU | The scenario "A worker that cannot load its models takes no jobs and says why" is close, but not the GPU case. | Read the code path; add a scenario for a GPU that cannot be used, or record the gap in `todo.md`. |
| QR-11 | Compute mode is shown on the page | `web/tests/unit/test-engine.test.ts` mentions the backend. | Check what it asserts; add a tagged assertion in the web e2e. |
| QR-12 | Nothing leaves the device | `test_web_nginx.py` checks the CSP `connect-src` (model hub only). | Add a web e2e check: during a fake transcription, no request leaves the page's origin. Tag QR-12. |

### Named by tests, not by a scenario (5)

| ID | Where | Action |
| --- | --- | --- |
| FR-73 | `web/tests/e2e` | Acceptable; the pipeline is real-model only. Add the tag to the matching `web/tests/features` scenario if one fits. |
| FR-80 | `web/tests/e2e` (`test_the_page_works_offline_after_its_first_run`) | Acceptable, as for FR-73. |
| QR-06 | `web/tests` | A rule about the tests themselves; the traceability test in phase 0 checks it. |
| QR-09 | `tests/integration/test_mac_script.py` | Never run on a Mac (see `todo.md`); keep it listed there. |
| QR-13 | `web/tests` | Acceptable. |

## Browser journey coverage

Measured on 2026-12-21, after phase 2; updated by phase 3. QR-06 asks that "the main journeys"
through the page also run in a real browser. These are `./e2e.sh` for the
server (`tests/features/e2e/web_page.feature`) and `./web/e2e.sh` for the web
edition (`web/tests/e2e/test_web_page.py`). Both run only in Chromium and
only with fake speech models.

Everything else is checked in layers without a browser:

- **Server, page details:** `tests/features/web_page.feature` reads the
  served page's markup and styles without running its scripts.
- **Page scripts:** `tests/js` runs them under jsdom.
- **Server, behaviour without the page:** the acceptance scenarios in
  `tests/features`.
- **Web edition:** the `.feature` files in `web/tests/features` run under
  Node, with the fake engine.

The table says, flow by flow, which browser suite runs it and where it is
checked otherwise. Update it whenever a browser test is added or removed.

✓ = covered in that browser suite; ✗ = not covered in it.

| User flow | Server e2e | Web e2e | Covered elsewhere |
| --- | --- | --- | --- |
| Upload a file, transcribe it, read it | ✓ | ✓ (also after a reload) | |
| Upload options: language, number of speakers, speakers off | ✓ language and speakers off (3.1) | ✓ language and speakers off (3.1) | The number of speakers: server API and acceptance tests, web Node tests |
| Several files, drag and drop, a folder | ✗ | ✗ | Web: a folder, under Node |
| A file refused (empty, or not audio) | ✓ | ✗ | Web: Node |
| A job that fails, shown with its reason | ✓ (3.2) | ✓ (3.2) | |
| Re-run a finished or failed job | ✓ (3.2) | ✓ (3.2) | |
| Cancel and retry a queued job | ✓ | ✓ | |
| Archive, restore, delete permanently | ✓ | ✓ | |
| Download a transcript | ✓ Markdown, saved and checked (3.3) | ✓ (all 5 formats; the first and last are saved and checked) | Server: the other formats in the API tests |
| Name the speakers | ✓ | ✓, also after a reload (3.4) | |
| Record the microphone | ✓ | ✓ | |
| Read the text so far while recording | ✓ (3.6) | ✗ | Web: Node. The web fake microphone says one short sentence, which never settles (FR-52); changing it would need another engine option. |
| Record a meeting (tab audio plus microphone) | ✓ with a stubbed share that plays a tone (3.6) | ✗ (the page is shared) | Chromium's real tab capture: by hand |
| Cancel a recording | ✓ (3.6) | ✓ (3.6) | |
| Level meters; test the input without recording | ✓ | ✗ | |
| Period tabs, the state filter, place in the queue, tape details | ✓ | ✗ (tabs only in passing) | |
| Problem banner; server unreachable | ✓ | ✗ (the web edition has no server) | |
| Worker or engine cannot load its models | ✓ (3.5) | ✓ (3.5) | |
| Refresh keeps the focus (FR-43) | ✗ | ✗ | Static and jsdom checks only |
| Keyboard and screen reader (QR-10) | ✓ keyboard only: upload, view, download, close (3.6) | ✗ (the page is shared) | Screen reader: static checks only |
| Web only: precision, works offline, nothing leaves the device, compute mode, console | n/a | ✓ (the download progress line only with made-up events) | |
| Web only: a reload while a job runs | n/a | ✗ | Node |

The server-only flows outside the page (inbox folder, output files, archive
folder, API) are covered by the acceptance scenarios. They have no browser
side, so they don't belong in e2e.

The web e2e does not need to repeat the server's page-only scenarios (tabs,
filter, meters, tape details). The page scripts are the same files in both
editions. The web suite only needs flows where the web edition's own
transport or engine behaves differently from the server's.

Firefox, Safari and the real models stay outside every automated suite.

## Phase 0: the safety net (before any move)

These steps add tests and tags only. Production code does not change. If a
new test fails, it has found a bug, and that bug is fixed spec-first as its
own change, never as part of a refactor.

1. **Requirement traceability test** (`tests/unit/test_requirements_traced.py`):
   every ID in `requirements.md` is named by a scenario or a test. A short,
   explained allow-list holds the IDs that are checked by review or by hand
   (FR-13, QR-01, QR-03 for now). After this, a requirement can no longer lose
   its tests without someone noticing.
2. **Close the gaps** in the table above: tags first (FR-31, FR-81, QR-02,
   QR-05), then the new tests (FR-30, QR-04, QR-07, QR-11, QR-12), then
   QR-08 after reading its code path.
3. **Documentation link test** (`tests/unit/test_docs_links.py`): every
   relative link in the Markdown files points at a file that exists, and at a
   heading that exists when it has an anchor. Phases 1 and 5 move documents,
   and this test is what catches a broken link.
4. **No silent skips in the test image.** In Docker, the PostgreSQL, ffmpeg
   and page-script tests skip when their dependency is missing. A move of
   `package.json` or `node_modules` would make the page-script test skip and
   still leave `./t.sh` green. Set a variable in `compose.test.yaml` (for
   example `REQUIRE_ALL_TESTS=1`) that turns those skips into failures. Local
   runs without Docker keep skipping.
5. **Lazy import check.** `bootstrap.py` imports the speech adapters inside a
   function, so no test imports them. A test that parses `bootstrap.py` and
   checks that every module it imports exists keeps the adapter move (phase 5)
   honest without loading a model.
6. **Record the new baseline** in this plan (the counts grow by the new
   tests).

## Phase 1: documentation (low risk, do first)

Guarded by the link test (phase 0, step 3).

| # | Change | Risk | Value |
| --- | --- | --- | --- |
| 1.1 | Describe in `architecture.md` that the web edition builds from `scribe/entrypoints/static/js` with one file swapped (today only in `web/README.md` and the plan). | low | high: the most surprising coupling in the repo |
| 1.2 | A header line in every `.feature` file naming the edition it specifies (server or web). | low | medium |
| 1.3 | Merge `plans/web-edition-fixes.md` into `plans/web-edition.md` as a section, after step 19 is closed. | low | medium |

Rejected: moving finished plans to `plans/done/`. The status table in
`docs/README.md` already says which are done, and the move would break links
for no gain.

## Phase 2: small renames (low to medium risk)

Guarded by: the full baseline, with equal test counts.

| # | Change | Risk | Guard |
| --- | --- | --- | --- |
| 2.1 | `scribe/domain/worker.py` → `domain/worker_state.py` (one dataclass; three modules called `worker.py`). | low | `test_architecture.py`, ruff (unused or broken imports), `./t.sh` |
| 2.2 | Web unit tests named one way: `job.test.ts`, not a mix of `test_job.test.ts` and `test-engine.test.ts`. | low | `npm test` count stays 262 (the glob `tests/unit/*.test.ts` still matches) |
| 2.3 | Tooling tests (`test_ci_workflow.py`, `test_web_nginx.py`, `test_web_artifacts_script.py`) → `tests/tooling/`. | low | pytest count stays equal; check that `ci.yml` and the docs name no old path |

## Phase 3: the browser journeys (medium effort, high value)

The gaps in [Browser journey coverage](#browser-journey-coverage) that a user
would notice first. This phase adds tests only, like phase 0. It comes before
the shared cases and the structural moves, because those (5.3 most of all)
need the browser suites to notice a broken page.

Most of these flows are already checked below the page. What no test proves
is that the page, in a browser, gets the user's input to the job and shows
the result.

Each new test is tagged with the requirement it verifies; no requirement is
added. Both editions' fakes already do what these journeys need. A file whose
content starts with `this is not audio` fails as unreadable (FR-33). The fake
recogniser reports the language it was given. 3.1 to 3.4 therefore need test
code only.

| # | Journey | Server e2e | Web e2e | Needs |
| --- | --- | --- | --- | --- |
| 3.1 | **Upload options reach the job.** Language `de` and "Identify speakers" off: the tape shows `DE`, and the transcript has no speaker labels. | FR-05, FR-12 | FR-71, FR-73 | Test code only |
| 3.2 | **A failed job says why and can be re-run.** A file that is not audio is listed as failed, with its reason on the page; Re-run queues it again. A finished job is re-run as well. | FR-33, FR-40 | FR-78 | Test code only |
| 3.3 | **A transcript is downloaded from the server.** A download link saves a file named after the recording, holding its text (as the web e2e already does). | FR-22, FR-41 | (already covered) | Test code only |
| 3.4 | **Speaker names in the web edition survive a reload.** Name "Speaker 1", reload, and the transcript still says the name. | (already covered) | FR-75 | Test code only |
| 3.5 | **Models that cannot be loaded are reported on the page.** The worker or engine state says why, and an uploaded job waits. | FR-38 | FR-79 | Server: an e2e fixture with a worker whose fake models fail. Web: the fake engine has no failing mode, so it needs one in `engine.ts`. That changes production code for a test, so decide it first; without it, the web case stays with the Node tests. |
| 3.6 | **Next tier, where it is cheap:** text so far while recording (FR-54, FR-74); a recording cancelled (FR-58); a keyboard-only journey from upload to download (QR-10); a meeting recorded with tab audio (FR-59). | | | Chromium may not offer a fake screen share with audio. If it does not, record FR-59's tab audio as checked by hand, in `todo.md`. |

Rules for this phase:

1. **Order:** 3.1 to 3.4 first, because they need no production code. Then
   3.5, once its web half is decided. 3.6 last.
2. **Red first:** the behaviour already exists, so each new test is shown to
   fail against a deliberate break of the page or the fakes, as in phase 0.
3. **A failing test is a finding, not a fix:** a test that fails on unchanged
   code has found a bug. That bug is fixed spec-first, in its own change.
4. **Counts:** they rise by exactly the tests this phase adds. Update the
   coverage table in the same change.

## Phase 4: shared test cases for the two domains (medium effort, high value)

The TypeScript domain in `web/src/domain` is a port of `scribe/domain`. Today
two separate test suites keep it correct, and nothing notices when only one
side changes.

- Write the domain cases as JSON in `tests/cases/` (transcript building,
  rendering into every format, the job state rules: input, then expected
  output or error).
- `tests/unit` and `web/tests/unit` each run every case. Hand-written tests
  stay for what a table of cases cannot say well.
- Start with rendering (pure functions, many formats), then transcript, then
  job.

| Step | What | Status |
| --- | --- | --- |
| 4.1 | `tests/cases/rendering.json`: every format, cue splitting, rounding, escaping, speaker names, an unknown format. | done |
| 4.2 | Transcript building: words to segments, speaker attribution, labels. | done |
| 4.3 | The job's state rules: each transition, allowed or refused. | |

Risk: the cases will find real differences. Each one is a behaviour question
for `requirements.md`, decided and fixed spec-first in its own change. The
refactor does not silently "fix" either side.

## Phase 5: structural moves (medium to high risk; only on need)

Each one only when a concrete problem asks for it. Each is its own branch and
commit, and needs all five baseline rows green.

| # | Change | Risk | Why it is risky | Recommendation |
| --- | --- | --- | --- | --- |
| 5.1 | Group `scribe/adapters/` into `speech/`, `storage/`, `media/`. | medium | Lazy imports in `bootstrap.py`; patch targets in tests (`mock.patch("scribe.adapters.…")`); the import rules in `test_architecture.py`. | Do it once there are more than about ten adapters. Guarded by phase 0, step 5. |
| 5.2 | One Node tooling root (fold the root `package.json` and `tests/js` into `web/` or a `frontend/` folder). | medium-high | The `Dockerfile` copies the root `node_modules`; the page-script test skips quietly when they are missing. | Only after phase 0, step 4. Alternative with no risk: explain in `development.md` why there are two. |
| 5.3 | Move the shared page scripts out of `scribe/entrypoints/static/js` into a neutral folder that both editions read. | high | The server serves them as static files, the web build swaps one of them, and both e2e suites depend on the paths. | Only if the two editions' pages start to diverge. Phase 1.1 documents the coupling in the meantime. |
| 5.4 | `design.md` → `design/server.md`. | low-medium | Many inbound links. | Guarded by the link test. Low value; optional. |
| 5.5 | Runner scripts into `scripts/`, with thin root wrappers. | medium | CI, the docs and habits call `./t.sh` and `./e2e.sh`. | Skip unless the root becomes a problem. |
| 5.6 | Compose overlays into `compose/`. | high | Every documented `-f` command changes, including in the GPU, Vulkan and Metal guides that nobody can test here. | Rejected for now: the cost falls on operators, the gain is a tidier root. |

## Order and rules

1. Phase 0 completely, as its own branch (`fix/test-safety-net`).
2. Phase 1, then phase 2, then phase 3 (browser journeys), then phase 4 (shared cases); phase 5 only on need.
3. One logical change per commit. Each commit records the before and after
   counts of all five suites in its message or in this plan's verification.
4. A step that needs a test changed to pass is not a refactor. Stop and treat
   it as a behaviour change.

## Risks

| Risk | Mitigation |
| --- | --- |
| A move makes tests skip, not fail, and the run stays green. | Phase 0, step 4; compare counts, not only the exit code. |
| A broken link in the docs goes unnoticed. | Phase 0, step 3. |
| The speech adapters break and no test loads them. | Phase 0, step 5; the real-model check (`web/verify`, and the GPU items in `todo.md`) stays manual. |
| The shared cases reveal that the editions differ. | Treat each difference as a requirement question, not a refactor detail. |
| Searching by requirement ID misses tests that cover a requirement without naming it. | The gaps above were also searched by keyword; the traceability test makes naming the ID the rule from now on. |

## Progress

**Phase 0, done on 2026-12-21.** Steps 1 to 5 are in place:

- `tests/unit/test_requirements_traced.py`: every requirement is named by a
  scenario or a test; FR-13, QR-01 and QR-03 are the explained exceptions.
  `tests/verifies.py` marks pytest tests with requirement IDs, so
  `./t.sh -m FR-31` now also finds them.
- Tags on existing tests: FR-31 (claiming), FR-81 (artifact script), QR-02
  (settings), QR-05 (architecture), QR-08 (whisper.cpp's GPU check, and the
  scenario of a worker that cannot load its models).
- New tests: FR-30 (jobs survive a restart, PostgreSQL), QR-04 (every
  published port binds to 127.0.0.1 by default), QR-07 (a log line reaches
  the console), QR-11 (the web page shows the compute mode), QR-12 (the web
  page sends nothing while it transcribes; with a control proving the
  listener works).
- `tests/unit/test_docs_links.py`: relative links and their `#headings`.
- `REQUIRE_ALL_TESTS=1` in `compose.test.yaml` turns a skip into a failure
  in the test image (`tests/conftest.py`).
- `tests/unit/test_bootstrap_imports.py`: the modules and names that
  `bootstrap.py` imports, the lazy ones included, exist.
- The test container now mounts `docs/`, `web/tests/`, the Compose files
  and the files the docs link to. `ruff` therefore also checks the web
  edition's Python e2e files; one of them was reformatted.

Each new guard was checked against a deliberate break, in a copy mounted over
the real file: a broken link, a moved adapter, a port without an address, a
missing database in the image. Each failed with a message naming the cause.

**New baseline (2026-12-21):**

| Suite | Result |
| --- | --- |
| `./t.sh` | 492 passed, 0 skipped (was 447) |
| `./e2e.sh` | 18 passed |
| `npm run typecheck` | clean |
| `npm test` | 262 passed |
| `./web/e2e.sh` | 8 passed (was 6) |

**Phase 1, done on 2026-12-21, except 1.3.**

- 1.1: `architecture.md` ("The web edition") has a table of what the two
  editions share, how, and what a change to each part needs. Writing it
  found a rule that nothing enforced: the page must reach the server only
  through `transport.js`. `tests/unit/test_page_transport_seam.py` now
  checks that no other page module calls the server, and that the web
  edition's transport offers every operation of the server's. Both checks
  were tried against a deliberate break (a direct `fetch` in `library.js`;
  `erase` removed from the local transport).
- 1.2: every feature file starts with a comment naming its edition and what
  runs it; `tests/unit/test_feature_files.py` keeps it so.
- 1.3: not done. The web edition's plan is still open at step 19; merge its
  fixes plan into it once that step is closed.

**Baseline after phase 1 (2026-12-21):** `./t.sh` 525 passed, 0 skipped
(was 492); `./e2e.sh` 18; `npm run typecheck` clean; `npm test` 262;
`./web/e2e.sh` 8.

**Phase 2, done on 2026-12-21.**

- 2.1: `scribe/domain/worker.py` is now `worker_state.py`; seven imports
  changed, no behaviour.
- 2.2: the web unit tests are named after what they test, in the source's
  kebab case: `job.test.ts`, `engine.test.ts`, `job-repository.test.ts`.
  The three that were `snake_case` (`job_repository`, `processor_renewal`,
  `service_lock`) cover behaviour across modules, not one module.
- 2.3: `test_ci_workflow.py`, `test_web_nginx.py` and
  `test_web_artifacts_script.py` are in `tests/tooling/`.
  `development.md` now says which folder a test belongs in.
  `tests/integration/test_mac_script.py` stays where it is: it checks a
  product command (QR-09), not the tooling.

No test was changed to make a step pass. Counts before and after were equal:
`./t.sh` 534, `./e2e.sh` 20, `npm run typecheck` clean, `npm test` 267,
`./web/e2e.sh` 9.

**Phase 3, steps 3.1 to 3.4, done on 2026-12-21.** Test code only.

- **Server** (`tests/features/e2e/web_page.feature`), four scenarios:
  - the options chosen for an upload reach the job (FR-05, FR-12);
  - a file that is not audio fails, says why, and is tried again (FR-33,
    FR-40);
  - a finished job is run again (FR-40);
  - a transcript is downloaded (FR-22, FR-41).
- **Web edition** (`web/tests/e2e/test_web_page.py`), three tests:
  - the upload options reach the job (FR-71, FR-73);
  - a file that is not audio fails, says why, and is tried again, and a
    finished job is run again (FR-78);
  - speaker names survive a reload (FR-75).

**Red, against deliberate breaks** in copies that were then restored:

- `upload.js` sending no options;
- `jobs.js` showing no reason and offering no Re-run for a finished job;
- `transport.js` asking for no download;
- the IndexedDB adapter storing no speaker names.

Every new test failed, each on its own break. The web edition's failed-job
test stopped at the missing reason, so its Re-run check was not seen failing
on its own; the server's Re-run scenario was. No test found a bug.

**Counts after:** `./t.sh` 534; `./e2e.sh` 24 (was 20); `./web/e2e.sh` 12
(was 9). `npm test` was not rerun: no web source changed.

**Phase 3, step 3.5, done on 2026-12-21.** Decided: the web edition's fake
engine gets a failing mode (`model: 'fake-unloadable'` in
`web/src/engine/engine.ts`). It throws `FAKE_LOAD_FAILURE` (from
`web/src/application/fakes.ts`) before any real model would load. This is
the only production change of phase 3, and it is reachable only by asking
for that model name.

- **Server scenario** (FR-38): a second worker whose models cannot be loaded
  is reported on the page as "Worker cannot start: …", and takes no job.
- **Web edition test** (FR-79): the page started in the failing mode shows
  the same banner, and an uploaded job stays queued.
- **Unit test** in `web/tests/unit/engine.test.ts`. It was red first: the
  engine tried to download a model named `fake-unloadable` from the model
  hub.

**Red, against deliberate breaks:**

- the "Worker cannot start" banner removed from `status.js`: both browser
  tests failed;
- the failing mode removed: the unit test failed.

**Counts after:** `./t.sh` 534; `./e2e.sh` 25; `npm test` 268;
`./web/e2e.sh` 13; typecheck clean.

**Phase 3, step 3.6, done on 2026-12-21.** Test code only.

**Server**, four scenarios:

- **The text so far is shown while recording** (FR-54). A pass keeps only
  words that end at least 5 seconds before the newest audio (FR-52). So the
  scenario makes the fake microphone talk on after its sentence;
  `MicrophoneDecoder.says` in `tests/e2e/conftest.py` lets it.
- **A cancelled recording** (FR-58): it stops by itself, and the server's
  file no longer grows.
- **A meeting** recorded with the shared tab's audio and the microphone
  (FR-59, FR-60). `getDisplayMedia` is stubbed with a share that plays a
  tone, as the "share without audio" scenario already did; Chromium's real
  tab capture is not used.
- **A keyboard-only journey** (QR-10): reach the upload slot, View, the
  `.md` link and Escape with Tab and keys alone. Focus returns to View.

**Web edition**, one test: a cancelled recording stops by itself (FR-58).
The other three are not repeated there:

- **Keyboard and meeting:** they exercise only the page, which is shared.
- **The text so far:** the web fake microphone says one sentence that never
  settles. It stays with the Node tests rather than gaining another engine
  option.

**Red, against deliberate breaks:**

- the text-so-far box left empty;
- a refused piece no longer stopping the recorder;
- the shared audio dropped;
- the upload slot ignoring Enter and Space.

All five new tests failed.

**Counts after:** `./t.sh` 534; `./e2e.sh` 29 (was 25); `./web/e2e.sh` 14
(was 13); typecheck clean. `npm test` was not rerun: no web source changed.

**Phase 3 is done.**

**Question found by phase 3, since answered:**

- **What the page says when the user cancels their own recording.** Both
  editions told the user to save the recording and "upload it below to
  transcribe it", which they had just chosen not to do; the web edition
  said "The server cannot be reached" after four more tries. Fixed spec-first
  as FR-82 (branch `fix/cancelled-recording-note`): on a failed piece the
  page asks for the job, and a cancelled one ends with "… was cancelled", no
  error and no link. Both editions' cancel tests check the note.

### Phase 4, step 4.1: rendering

`tests/cases/rendering.json` holds 36 cases: nine transcripts (built with
`build_transcript` from words and turns) rendered into one or more formats,
and an unknown format that is refused. `tests/unit/test_rendering_cases.py`
and `web/tests/unit/rendering-cases.test.ts` run every case. The expected
outputs were produced by the Python domain once and checked by hand; from
now on the file is the specification, edited by hand, not regenerated.

Cases cover what the hand-written tests did not pin down exactly:

- a cue split by length;
- a cue split by time;
- a cue split by a pause;
- a word without length getting the 0.5 s minimum;
- timestamps that sit on half a millisecond;
- a speaker name with markup, escaped in VTT's voice tag;
- a transcript without a file name or language.

The hand-written rendering tests stay.

**Red, against deliberate breaks:**

- TypeScript `CUE_MAX_SECONDS` 7 → 8: one case failed;
- Python VTT text unescaped: three cases failed.

**Counts after:** `./t.sh` 570 (534 + 36); `npm test` 304 (268 + 36).

**Question found by phase 4, since answered:**

- **The JSON transcript wrote whole numbers differently.** Python wrote
  `"start": 1.0`, TypeScript `"start": 1`: the same JSON number, but a
  downloaded `.json` file differed byte for byte between the editions.
  Fixed spec-first as FR-83 (branch `fix/json-transcript-numbers`): Python
  now writes `1`, as JavaScript and canonical JSON do, and the shared cases
  compare the json format exactly. Python still writes very small numbers
  with an exponent sooner than JavaScript (`1e-05` against `0.00001`);
  word timings in seconds do not reach that range.

### Phase 4, step 4.2: transcript building

`tests/cases/transcript.json` held 16 cases (17 after the FR-84 fix below). Each gives the arguments of
`build_transcript`, and optionally speaker names applied afterwards. The
expected value is the result's `to_dict()`, compared by value. Both
`tests/unit/test_transcript_cases.py` and
`web/tests/unit/transcript-cases.test.ts` run every case.

The cases cover:

- speaker attribution by the largest overlap, summed over one speaker's
  turns;
- the nearest turn for a word in a gap;
- both tie rules: the speaker heard first wins an equal overlap, and the
  earlier turn wins an equal distance;
- speakers numbered by their first word, and turns without words not
  listed;
- no speaker identification, and identification that found no one;
- paragraphs never split inside a recogniser segment, split after 1.5 s of
  silence or past 500 characters;
- words sorted into time order, and a word that ends before it starts;
- rounding to the millisecond;
- a paragraph of only spaces dropped;
- names given by the user: stripped, blank ones and unknown speakers
  ignored.

The hand-written transcript tests stay.

**Red, against deliberate breaks:**

- Python's paragraph gap 1.5 → 2.0 s: one case failed;
- TypeScript's later speaker winning an equal overlap: one case failed;
- TypeScript's later turn winning an equal distance: one case failed.

The first run of the last break passed: with one word, either turn became
"Speaker 1". The case gained a word in the first turn.

**Counts after:** `./t.sh` 587 (571 + 16); `npm test` 320 (304 + 16).
With the FR-84 fix below: `./t.sh` 590, `npm test` 322.

**Question found by phase 4, step 4.2, since answered:**

- **A paragraph's length counted differently.** Python counted characters,
  TypeScript UTF-16 code units, so a character outside the Basic
  Multilingual Plane (𝄞, most emoji, rare CJK characters) counted 1 on the
  server and 2 in the web edition. A paragraph of them reached the
  500-character limit sooner in the web edition, and so did a subtitle cue
  its 84-character limit. Fixed spec-first as FR-84, on this same branch:
  the web edition counts characters (`characters()` in
  `web/src/domain/transcript.ts`). The held case is back in
  `tests/cases/transcript.json` (17 cases), and
  `tests/cases/rendering.json` gained a cue case (37). Both failed in
  TypeScript before the fix.

**Open questions found by phase 0** (behaviour, so not changed here):

- **QR-07 said "standard output"; the watcher and the worker logged to
  standard error.** Decided on 2026-12-21: standard output, and a rotated
  file per component as well; done in [logging.md](logging.md).
- **QR-08 is only tested for whisper.cpp.** faster-whisper on CUDA and
  pyannote on a GPU are not checked without the hardware (see `todo.md`).
- **QR-11's real backend report** (`engine.ts` reports the backend it
  loaded) is only covered with the fake engine, which always says `cpu`; the
  real path is for `web/verify`.

## Verification

Baseline measured on 2026-12-21 (tables above). Not verified: the GPU, Vulkan
and Metal paths (no such hardware here; see `todo.md`), and the real-model
web checks in `web/verify`, which are outside every automated suite.
