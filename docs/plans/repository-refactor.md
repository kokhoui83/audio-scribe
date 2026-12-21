# Plan: refactor the repository layout, guarded by tests

Status: **phase 1 done** except 1.3, which waits for the web edition's
step 19 (branch `fix/refactor-docs-phase-1`); phase 0 done (merged);
phases 2 to 4 not started. No production code has changed. See Progress at
the end.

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
   heading that exists when it has an anchor. Phases 1 and 4 move documents,
   and this test is what catches a broken link.
4. **No silent skips in the test image.** In Docker, the PostgreSQL, ffmpeg
   and page-script tests skip when their dependency is missing. A move of
   `package.json` or `node_modules` would make the page-script test skip and
   still leave `./t.sh` green. Set a variable in `compose.test.yaml` (for
   example `REQUIRE_ALL_TESTS=1`) that turns those skips into failures. Local
   runs without Docker keep skipping.
5. **Lazy import check.** `bootstrap.py` imports the speech adapters inside a
   function, so no test imports them. A test that parses `bootstrap.py` and
   checks that every module it imports exists keeps the adapter move (phase 4)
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

## Phase 3: shared test cases for the two domains (medium effort, high value)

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

Risk: the cases will find real differences. Each one is a behaviour question
for `requirements.md`, decided and fixed spec-first in its own change. The
refactor does not silently "fix" either side.

## Phase 4: structural moves (medium to high risk; only on need)

Each one only when a concrete problem asks for it. Each is its own branch and
commit, and needs all five baseline rows green.

| # | Change | Risk | Why it is risky | Recommendation |
| --- | --- | --- | --- | --- |
| 4.1 | Group `scribe/adapters/` into `speech/`, `storage/`, `media/`. | medium | Lazy imports in `bootstrap.py`; patch targets in tests (`mock.patch("scribe.adapters.…")`); the import rules in `test_architecture.py`. | Do it once there are more than about ten adapters. Guarded by phase 0, step 5. |
| 4.2 | One Node tooling root (fold the root `package.json` and `tests/js` into `web/` or a `frontend/` folder). | medium-high | The `Dockerfile` copies the root `node_modules`; the page-script test skips quietly when they are missing. | Only after phase 0, step 4. Alternative with no risk: explain in `development.md` why there are two. |
| 4.3 | Move the shared page scripts out of `scribe/entrypoints/static/js` into a neutral folder that both editions read. | high | The server serves them as static files, the web build swaps one of them, and both e2e suites depend on the paths. | Only if the two editions' pages start to diverge. Phase 1.1 documents the coupling in the meantime. |
| 4.4 | `design.md` → `design/server.md`. | low-medium | Many inbound links. | Guarded by the link test. Low value; optional. |
| 4.5 | Runner scripts into `scripts/`, with thin root wrappers. | medium | CI, the docs and habits call `./t.sh` and `./e2e.sh`. | Skip unless the root becomes a problem. |
| 4.6 | Compose overlays into `compose/`. | high | Every documented `-f` command changes, including in the GPU, Vulkan and Metal guides that nobody can test here. | Rejected for now: the cost falls on operators, the gain is a tidier root. |

## Order and rules

1. Phase 0 completely, as its own branch (`fix/test-safety-net`).
2. Phase 1, then Phase 2, then Phase 3; phase 4 only on need.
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
