# Development

## Run the tests

```sh
./t.sh                                   # lint + everything (starts PostgreSQL)
./t.sh tests/unit                        # a subset; arguments go to pytest
./t.sh -m FR-34                          # scenarios verifying one requirement
./t.sh tests/acceptance -k "crashed"     # by scenario name
```

Tests run in the `test` image (no speech models, about 1 GB). It also has
Node and jsdom for the web page's script tests in `tests/js`; the deployment
images do not. Source, tests
and `scripts/` are mounted, so no rebuild is needed after editing.

```sh
./e2e.sh                                 # the web page in a real browser
./e2e.sh -k recording                    # a subset
```

The end-to-end tests are in their own image (`e2e` stage of the Dockerfile:
the test image plus Chromium, about 1.5 GB more), so that `./t.sh` stays
small and fast. They run the real page against the real API with fake speech
models and a fake microphone. CI runs them in a separate job.

**Results.** Each run empties and fills `test-results/` (not committed):

| File | What it is |
| --- | --- |
| `junit.xml` | One entry per scenario, for tools that read JUnit. |
| `<scenario>.png` | A screenshot of the page at the moment a scenario failed. |
| `<scenario>.zip` | A Playwright trace of a failed scenario: every step, the page as it was before and after it, the network calls and the console. |

Passing scenarios leave only `junit.xml`. Open a trace with
`npx playwright show-trace test-results/<scenario>.zip` (any machine with
Node; the browser it opens is Playwright's own). In CI the same folder is
attached to the run as the `e2e-results` artifact, kept for 14 days.

`./t.sh` stops the PostgreSQL container when it ends. If you run
`docker compose -f compose.test.yaml run --rm --build test` yourself (needed
after changing `requirements/*.txt` or the `Dockerfile`), the database keeps
running; remove it with `docker compose -f compose.test.yaml down`.

Without Docker: `pip install -r requirements/base.txt -r requirements/dev.txt`
and `pytest`; the PostgreSQL contract tests are skipped unless
`TEST_DATABASE_URL` is set, the ffmpeg tests unless ffmpeg is installed, the
web page's script tests unless Node 22.22 or newer is installed and `npm ci`
has been run (`npm test` runs them alone). In Docker nothing may skip:
`compose.test.yaml` sets `REQUIRE_ALL_TESTS=1`, which turns a skip into a
failure, because there a skip can only mean that something broke.

**Requirements and tests.** `tests/unit/test_requirements_traced.py` fails
while a requirement in `docs/requirements.md` is named by no scenario and no
test. Tag scenarios with `@FR-nn`; mark a pytest test with
`@verifies("FR-nn")` from `tests/verifies.py`, which also makes
`./t.sh -m FR-nn` find it. `tests/unit/test_docs_links.py` checks every
relative link in the documentation, headings included.

**Where a test goes.**

| Folder | What it tests |
| --- | --- |
| `tests/unit` | The domain, the adapters, the entrypoints and the repository's own rules (layers, links, traceability), each in isolation. |
| `tests/cases` | Domain cases as JSON (input, then the expected output or error), run by both `tests/unit` and `web/tests/unit`, so the two domains cannot drift apart. Rendering and transcript building so far. |
| `tests/contract` | What every `JobRepository` must do, run against each implementation. |
| `tests/integration` | The API over HTTP, the file store, and the programs the server drives (ffmpeg, whisper.cpp, `scripts/mac.sh`), real or stand-ins. It also starts the `tests/js` run. |
| `tests/acceptance` | The steps for the scenarios in `tests/features`. |
| `tests/e2e` | The steps for the browser journeys in `tests/features/e2e`, run by `./e2e.sh`. |
| `tests/js` | The page's scripts under jsdom. |
| `tests/tooling` | The files around the code: the CI workflow, the web profile's nginx config and its artifact download script. |

Which user flows run in a real browser, in each edition, and where the others
are checked: see [Browser journey coverage](../plans/repository-refactor.md#browser-journey-coverage).
Update that table when you add or remove a browser test.

**The web edition** (`web/`) has its own tests, which `./t.sh` does not run:

```sh
cd web && npm ci
npm run typecheck
npm test                                 # unit and acceptance, under node --test
./web/e2e.sh                             # the built page in Chromium (Docker)
```

CI runs them in the `web-tests` job.

The rules in short, for people and coding agents alike, are in
[AGENTS.md](../../AGENTS.md).

## Continuous integration and releases

Two GitHub Actions workflows live in `.github/workflows/`:

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | every pull request, every push to `main` | Builds the `test` image (cached) and runs `docker compose -f compose.test.yaml run --rm test`: the same format check, lint and tests as `./t.sh`. |
| `release.yml` | a pushed tag `v*` | Runs `ci.yml`, then pushes the `api` and the CPU `worker` images to `ghcr.io/<owner>/audio-scribe-api` and `-worker`, tagged `1.2.3`, `1.2` and `latest`. |

To release: `git tag v1.2.0 && git push origin v1.2.0`. The GPU and Vulkan
workers are not published; build them with the compose override files.
Making `ci` a required status check for `main` is a repository setting
(Settings, Branches), not part of the code.

## Workflow: specification first

1. **Requirement** — add or change a line in `docs/requirements.md`.
2. **Scenario** — describe the behaviour in `tests/features/*.feature`, tagged
   with the requirement ID. Add step definitions in
   `tests/acceptance/test_features.py` if new phrases are needed.
3. **Red** — run it and see it fail for the right reason.
4. **Unit tests** for the domain rule or adapter behaviour the scenario needs.
5. **Green** — the simplest code that passes, in the innermost layer where it
   makes sense.
6. **Refactor**, then `./t.sh` (lint, format check, all tests).

## Where things go

| You want to… | Change |
| --- | --- |
| Add an output format | A renderer in `domain/rendering.py` + entry in `FORMATS`; tests in `tests/unit/test_rendering.py`. API, settings and web page pick it up. |
| Change retry or lease rules | `domain/job.py`; `tests/unit/test_job.py` and `reliability.feature`. |
| Use another speech-to-text engine | A new adapter implementing `SpeechRecognizer`; wire it in `bootstrap.load_engines`. |
| Use another diarizer | A new adapter implementing `Diarizer`; same place. |
| Store jobs elsewhere | A new `JobRepository`; add it to the `stores` fixture in `tests/contract/test_job_repository.py` so it must pass the same contract. |
| Change how a recording in progress is cut into pieces | `Draft.extended` in `domain/draft.py`; `tests/unit/test_draft.py` and `recording.feature`. |
| Change the web page | The markup in `static/index.html`, styles in `static/app.css`, behaviour in the module under `static/js/` that owns it (see [design](../design.md#the-web-page)); scenarios in `tests/features/web_page.feature`, script tests in `tests/js`, a journey in `tests/features/e2e/web_page.feature` (steps in `tests/e2e`). The recorder and the source picker are only covered by the one recording journey with the default microphone. |
| Add an API endpoint | A method on `JobService` (with a scenario), then a route in `entrypoints/api.py` and a test in `tests/integration/test_api.py`. |

## Conventions

- The dependency rule (see [architecture](../architecture.md#layers)) is
  checked by `tests/unit/test_architecture.py`.
- Use cases receive their collaborators through the constructor; only
  `bootstrap.py` creates adapters.
- Time comes from the `Clock` port, never from `datetime.now()` in domain or
  application code — this is what lets the scenarios "wait" 120 seconds
  instantly.
- Formatting and lint: `ruff format .` and `ruff check .` (run by `./t.sh`).

## Trying the real models locally

The automated tests fake the speech models. To exercise the real ones:

```sh
WHISPER_MODEL=tiny docker compose up -d --build
cp some-recording.mp3 data/inbox/
docker compose logs -f worker
```

`tiny` downloads in seconds and is enough to see the pipeline work end to end.

To exercise whisper.cpp without a GPU, use the Vulkan image on the CPU:

```sh
WHISPER_MODEL=tiny SPEECH_ENGINE=whisper-cpp docker compose \
  -f compose.yaml -f compose.vulkan.yaml run --rm -e DEVICE=cpu worker
```

## Verifying the web edition with real models

The normal web tests use fake speech models. Real-model, WebGPU, and browser
measurements are opt-in because they depend on downloaded weights and machine
hardware:

```sh
cd web
npm run verify:node
npm run verify:model-adapter
npm run verify:browser
npm run verify:all        # build, serve dist/, then the last two
```

The scripts and what each writes are described in
[web/verify/README.md](../../web/verify/README.md).

`verify:node` measures decoding, CPU/WASM transcription, and diarization.
`verify:model-adapter` checks the real Whisper adapter and six-minute chunking.
`verify:browser` builds no fake-engine substitution: against a running built
page, it uploads the reference recording, reloads it, checks the offline cache,
and records Chromium memory counters. Set `CHROMIUM_PATH` if Playwright needs
an explicit Chromium executable.
