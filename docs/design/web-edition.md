# The web edition: design

The plan and its decisions are in [plans/web-edition.md](../plans/web-edition.md);
the requirements are the "Web edition" section of
[requirements.md](../requirements.md). This document records the mechanics
that differ from the server system, and the mapping table that keeps the two
domain layers in step.

## The domain mapping table

The domain is ported module for module, names and all, so that a change to
the server's domain changes the port and both test suites in the same change
(plan, decision 9). This table is the contract; it is checked by hand on
every domain change.

| Python (`scribe/domain`) | TypeScript (`web/src/domain`) | Tests (server) | Tests (web edition) |
| --- | --- | --- | --- |
| `job.py` | `job.ts` | `tests/unit/test_job.py` | `web/tests/unit/job.test.ts` |
| `draft.py` | `draft.ts` | `tests/unit/test_draft.py` | `web/tests/unit/draft.test.ts` |
| `transcript.py` | `transcript.ts` | `tests/unit/test_transcript.py` | `web/tests/unit/transcript.test.ts` |
| `rendering.py` | `rendering.ts` | `tests/unit/test_rendering.py` | `web/tests/unit/rendering.test.ts` |
| `worker_state.py` | `application/worker.ts` (minus the worker registry: the engine's state is the worker state, QR-13) | — | `web/tests/unit/engine.test.ts` |
| `application/ports.py` | `application/ports.ts` (step 6) | — | — |
| `tests/fakes.py` | `application/fakes.ts` (step 6) | — | — |

## How it runs

- **Static delivery is separate from processing.** The page can be served by
  any static host, with one contract: the JavaScript it serves must carry a
  JavaScript content type. The engine worker and the ort runtime's glue
  (`.mjs`) load as ES modules, and the browser runs a MIME check on every
  module load, refusing what is not served as JavaScript — so a host whose
  MIME table predates `.mjs` would fail the page exactly as the one it
  shipped in would. The bundled nginx pins `application/javascript` for `.mjs`
  in its config (its `mime.types` file has no entry for the extension), the
  e2e harness maps the same, and the CI smoke test asserts both the glue
  files' and the wasm binaries' content types. The optional `web` Compose
  profile builds the page into an nginx image; that container only serves
  files and never receives audio for processing. A one-shot initializer
  downloads missing, pinned diarization and VAD files into a persistent
  volume, verifies their SHA-256 checksums, and nginx mounts that volume
  read-only at `/artifacts/`. Compose waits for successful initialization
  before starting the page.
- **One worker, one page.** The engine is a module worker (plan, decision
  10): it owns the job store, the job loop and the speech models, so a
  long transcription never holds the UI. The page thread owns the interface
  and the recording capture; audio crosses as transferables.
- **The transport is the seam.** The build swaps the server's transport.js
  for the local one (decision 8): the page's modules import the same
  operations (health, list, upload, …) and never a URL or a message shape.
  The local transport posts to the worker and matches answers by id; an
  error becomes a thrown Error with the worker's words, exactly as the
  server's api() throws the server's detail.
- **The wire format is the server's.** The engine serialises every job the
  way the server's API does — timestamps as ISO strings, the computed
  recording and queue_position fields present — so the page cannot tell the
  editions apart: the library tabs, the tape labels and the queue line
  behave identically. A change to the domain lands once, in the port, and
  shows in both.
- **Storage is the browser's.** Jobs, transcripts, drafts and speaker names
  live in IndexedDB; audio in OPFS; the model choice in localStorage; the
  downloaded models in the Cache API (transformers.js's own cache). There
  is no server-side copy: clearing the site's data clears the library
  (FR-75), and the reload rule (FR-76) is what a new page does with the
  jobs the previous page was processing.
- **Models are downloaded, not shipped.** The first run fetches the Whisper
  ONNX exports from Hugging Face; the precision picker shows each choice's
  download size and the choice is remembered per device (FR-72). The
  backend — WebGPU where it is usable, the WASM CPU otherwise — is chosen
  at load and shown on the page, never discovered from the speed (QR-11).
  The recogniser turns off transformers.js's WASM pre-cache (`useWasmCache`):
  the library rewrites the glue URL into a `blob:` URL for the runtime to
  import, and WebKit refuses a module import of a `blob:` URL the page's
  `script-src` does not list, so the engine would die at startup (the same
  import passes in Chrome); the glue the runtime fetches directly instead is
  cached by the service worker, so nothing is lost offline (FR-80). The
  page's download line keeps its own per-file tally: the library's aggregate
  restarts on each phase of the download, so the line only ever moves
  forward. The diarization and VAD artifacts are self-hosted at the page's
  origin (decision 3); the how-to lists what to serve there.
- **The VAD pre-pass is on by default in the browser** (FR-14): Whisper
  hallucinates on silence, so Silero keeps it from the recogniser and a
  recording without speech makes an empty transcript, not invented words.
- **Offline after the first run** (FR-80): the service worker precaches the
  page shell — network-first, with the cache as the offline fallback — and
  its precache list is the build's own output, so it cannot drift from what
  the build assembles. The models are cached by transformers.js itself, not
  by the worker; caching them in the worker too would store every model
  twice.
- **One page, one user** (QR-13): there is no multi-worker queue; the
  engine's state is the worker state the page shows where the server page
  shows the worker's.

## Decisions the port made

- **Time is a plain number.** Python's timezone-aware `datetime` and
  `timedelta` become seconds since the epoch (`number`). The domain only adds
  and compares instants, so this loses nothing and keeps the arithmetic
  identical to the Python. The view layer (the page's job objects) still
  sees ISO strings, as before.
- **Names mirror the Python.** Field and method names are the Python's
  (`run_after`, `receive_audio`, `to_dict`), so the two implementations stay
  diffable line for line. That is deliberate, not an oversight.
- **Value objects are classes with `readonly` fields**, the counterpart of
  the frozen dataclasses; equality in tests is `assert.deepStrictEqual`, the
  counterpart of the dataclass `__eq__`. One nuance: Python's `Word.segment`
  is `compare=False` (excluded from equality); `deepStrictEqual` compares it.
  No test depends on the difference — every equality test uses segment 0 on
  both sides — but a future test that compares words differing only in
  segment must compare fields, not objects.
- **`JobStatus` is a const object plus a union type**, not an enum: enums
  are not erasable syntax, and the sources must run under Node's type
  stripping unchanged.
- **`round3` implements Python's `round()`** (banker's rounding to three
  places) for the places the Python rounds (`build_transcript`).

## Tests

- The ported unit tests run with `node --test` (type stripping, no build
  step): `cd web && npm test`. They mirror the server's unit tests; the
  helpers in `web/tests/unit/support.ts` are the counterparts of
  `pytest.raises(match=)` and `pytest.approx`.
- The Gherkin scenarios in `web/tests/features/` are run by a thin node
  runner (plan, decision 11), with the fakes of step 6; no speech model is
  loaded in any automated test.
- The browser journeys (`./web/e2e.sh`) run the built page in Chromium,
  with the fake speech engine (QR-06), in the same pytest-and-Playwright
  stack as the server's e2e — one browser-test stack serves both. The page
  asks for the fake engine with `window.__SCRIBE_ENGINE_OPTIONS__ = { model:
  'fake' }`; `model: 'fake-unloadable'` is its failing mode, which cannot
  load and says so (FR-79). Neither loads a speech model.
