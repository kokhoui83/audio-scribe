# Plan: the web edition (the system running entirely in the browser)

Status: **proposed** (branch `feature/web-edition`). The measurements table at
the end is filled by the spike, the rest by the verification.

## Why

The server system is built around unattended operation: a folder to watch, a
durable queue in PostgreSQL, workers that can crash and be replaced, an HTTP
API for scripts. A user who wants none of that — one person, one machine,
their own microphone — pays for all of it: Docker, a database, a daemon, a
port. And even on localhost, the audio crosses a network boundary once.

A web edition removes the whole server side: the same page, the same
experience, and the pipeline runs in the tab. The audio never leaves the
device, not even to localhost; there is nothing to install but the page
itself; and the system is as easy to give to someone as a URL.

This repository is unusually well placed to try it:

- Every external dependency already sits behind a port
  ([architecture](../architecture.md#ports)), and the backend is about
  3,500 lines, the domain layer 811. A browser edition is new adapters, not
  a rewrite of the rules.
- The web page is already 100% browser-native (plain ES modules, no build
  step, no framework), and its calls to the server go almost entirely
  through one `api()` helper in `js/dom.js`; two raw `fetch` calls sit
  outside it — the health poll in `status.js`, the recording-piece POST
  in `recorder.js` — and the seam gathers them too.
- Whisper already runs in browsers. The ONNX exports of `whisper-small`
  (int8 ≈ 250 MB, fp16 ≈ 490 MB) and `whisper-large-v3-turbo` (q4f16 ≈
  560 MB, int8 ≈ 1.1 GB) run on WebGPU, with WebAssembly on the CPU as the
  fallback; Hugging Face reports up to about 100× for WebGPU over plain
  WASM, and independent benchmarks land at 5–10×. The official
  `whisper.cpp` WASM port is documented as good up to the `small` model on
  the CPU.
- The diarization model has a maintained in-browser port: `diarization-js`
  is an ONNX export of the very `pyannote/speaker-diarization-community-1`
  pipeline the server uses (segmentation-3.0 ≈ 6 MB, wespeaker-resnet34 ≈
  26 MB, PLDA parameters ≈ 1 MB), running on WebGPU or WASM, and validated
  at 1.73% DER against the Python reference on a 7-minute recording.

The web edition is a **reduced edition, not a replacement**: no inbox
watching, no HTTP API, no multi-worker durability. The server system stays
the full one. See Out of scope.

## Goal

A static web page (installable as a PWA) that, with no server process,
database or container, does the core of the system on the device:

- takes audio files (chosen or dropped, folders included) and transcribes
  them with a local Whisper model,
- makes a recording (microphone, or a shared tab or screen, as on the
  server) and transcribes it while it goes on,
- identifies the speakers with the same pyannote community-1 pipeline,
- keeps the tape library: tabs by day, filters, state, archive, restore,
  delete for good,
- shows and downloads the transcript in all five formats, with speaker
  names.

Jobs, transcripts, drafts and speaker names persist in the browser and
survive a reload. After the one-time model download, nothing needs the
network.

## Out of scope

- Watching an inbox folder (FR-01 to FR-03): a browser cannot watch a folder
  it was not given. Dropping a folder covers bulk upload; a directory handle
  is a later option, Chromium only.
- The HTTP API and the integrator stakeholder.
- Multiple users, multiple workers, scaling; durability beyond a page
  reload. Leases, heartbeats and crash recovery have no counterpart in one
  tab, and nothing user-visible is lost by dropping them.
- Writing to output and archive folders (FR-20, FR-24): results are
  downloaded, originals are kept in the browser's storage and downloadable.
- The CUDA / Vulkan / Metal matrix: the browser split is WebGPU or CPU.
- Running the Python stack in the browser (Pyodide): faster-whisper's
  CTranslate2 backend does not build for it, and PyTorch-on-WASM would be an
  order of magnitude slower than the native CPU.
- A `whisper.cpp`-WASM engine. Kept as a later option behind the same
  `SpeechRecognizer` port if the ONNX path's word timings or runtime prove
  insufficient.
- Mobile-specific layout work; automated tests of shared-tab recording
  (needs a person, as on the server).
- The expected-speaker-count hint (part of FR-05): `diarization-js`
  0.1.0 exposes no such input — its options are windowing and clustering
  thresholds. The web edition offers only the on/off switch (FR-73); the
  spike confirms, and if a way to honour the hint appears, FR-73 gains it.

## Decisions

**1. A separate edition, not a mode of the server app.** The web edition
lives in `web/`, has its own `package.json` and tests, and shares with the
server system only the page (decision 8) and the domain rules (decision 9).
The server system is untouched except for the seam in decision 8. Considered
and rejected: a "browser mode" of the same FastAPI app (it keeps the server,
so nothing is removed), and Pyodide (see Out of scope; it would also carry
a whole Python runtime to run a slower pipeline).

**2. One ONNX speech engine, two backends.** The `SpeechRecognizer` adapter
runs the ONNX Whisper models through `@huggingface/transformers` on
onnxruntime-web: WebGPU where it is usable, the WASM CPU otherwise, chosen
at load and **shown on the page** (the web edition's no-silent-slow-down,
QR-11). Model and precision are the user's choice, with the download size
shown; the defaults are set by the spike's measurements (working
assumption: `small` int8; `large-v3-turbo` offered only with WebGPU,
because on the CPU it is both too slow and too large for a tab's memory).
Considered and rejected: `whisper.cpp` compiled to WASM as the primary
engine — the official example is CPU-only and documented as good up to
`small`, which would cap the edition at the weakest useful model, and it is
a second engine to maintain for the slow path; and a CTranslate2-WASM port
(it targets NMT, and faster-whisper is its only consumer).

**3. Diarization with `diarization-js`, the same model as the server.** The
adapter loads the three artifacts (self-hosted, ≈ 33 MB, no token needed)
into onnxruntime-web in the engine worker (decision 10) and runs the
pipeline at the end of a job or a recording, as on the server; the job's
speaker hints map to its options where the package exposes them (see Out
of scope: the expected-speaker-count hint has no counterpart there).
Keeping the very community-1 pipeline means the two editions
produce comparable transcripts, and the package's exported DER metric makes
that checkable. Considered and rejected: exporting the models ourselves
(the package is that export, already validated; re-deriving it is pure
work); sherpa-onnx's browser diarization (a different model stack and
runtime — the fallback, not the first choice).

**4. Decoding with ffmpeg.wasm.** The `AudioDecoder` adapter runs the
single-threaded `@ffmpeg/core` in the engine worker: the first audio track
of anything it can read, to 16 kHz mono float32, with the same
`decode(start)` offset the passes need, and a file that is still growing
decoded up to its last complete packet. The single-threaded build needs no
cross-origin isolation, so the page works on any static host. Considered
and rejected: WebCodecs and `decodeAudioData` (no demuxing of mp3, m4a, wma
or video containers — they would cover part of FR-04 at best).

**5. The queue is an in-memory loop over IndexedDB.** One context, one
worker: "claiming" is the engine loop taking the oldest runnable job.
`SKIP LOCKED`, leases, heartbeats and the housekeeper have no counterpart
and are dropped; what remains is the domain — status, attempts with
backoff, `run_after`, the draft, `audio_complete`, outputs, archived — in
an IndexedDB store written at every transition. A reload returns a
`processing` job to `queued` without using an attempt (the server's
"worker stopped" rule, FR-36, in the form a tab gives it), and a recording
that receives no more audio is finished by the idle rule. Considered and
rejected: porting the lease machinery (complexity with no observable
difference in one context), and OPFS as the job store (no transactions, no
queries).

**6. Files in OPFS, transcripts in IndexedDB.** Staged audio (uploads, and
recordings piece by piece at a byte offset — exactly the server's protocol)
and the kept originals live in the browser's origin-scoped
`navigator.storage.getDirectory()`; transcripts, speaker names and the jobs
themselves are small and live in IndexedDB. Both persist without a user
gesture and work in all current browsers. Considered and rejected: the File
System Access API directory as the main store (a per-session grant,
Chromium-only, and it turns a feature into a prerequisite).

**7. Live recording keeps the pass design, in the page.** The existing
`recorder.js` pieces are appended to the job's OPFS file at their offset; a
timer every `RECORDING_PASS_SECONDS` runs a pass — decode from the draft's
position, recognise, settle by the ported `Draft.extended` rule, save, and
offer the job again. A recording that stops receiving pieces is finished by
the idle rule, on load as well as while open. Considered and rejected:
transcribing each five-second piece on its own (no context, and the
settling rule has nothing to settle), and one long inference over the whole
stream (no incremental text, and a context that grows with the meeting).

**8. The page shares one code base behind `js/transport.js`.** The server
page's calls to `/api/…` are gathered in a single `transport.js` module —
operations: list, create, upload, start recording, piece, finish, draft,
transcript, speakers, retry, cancel, archive, restore, delete, health —
implemented over the existing `api()` helper, including the two raw
`fetch` calls outside it (health, recording piece). The shared page
modules call only the operations; the web edition builds from the same
`static/` folder with one file swapped: `transport.js` is the local
implementation over the engine. (The seam is `transport.js`, not
`source.js`: the page already uses that name for the recording-source
picker.) One source of truth for the deck, the library and the viewer. The
server commit is behaviour-identical and must keep `./t.sh` and `./e2e.sh`
green on its own before anything else starts. Considered and rejected:
forking the page into the web edition (two decks drifting apart), and an
entry-point swap by import map (a moving part the markup must understand,
for one file).

**9. The domain is ported to TypeScript, the tests first.** The ported unit
tests run (node, type stripping) and are watched failing before the ported
modules exist; then `job`, `draft`, `transcript`, `rendering` are ported
module for module until they pass. The ports are copied as interfaces with
the same names, the fakes as fakes. A mapping table (Python module ↔
TypeScript module ↔ tests) goes in the design document, and the rule: a
change to the server's domain changes the port and both test suites in the
same change. Considered and rejected: re-deriving the logic from the Gherkin
scenarios (the unit tests are the sharper specification, and a fresh
implementation has no check against the server's behaviour), and plain
JavaScript with JSDoc (the settling rule, speaker attribution and cue
cutting are exactly the logic that wants types). The build is esbuild, one
command, output plain ES modules — the server page keeps its no-build
character.

**10. The models live in one engine worker.** A dedicated module worker
owns the decoder, the recogniser, the diariser and the job loop; the page
thread owns storage and the UI. Audio arrays cross as transferables;
progress and results come back as messages, so a ten-minute transcription
never holds the UI. Considered and rejected: the main thread (inference
blocks the page), and one worker per model (no job runs two models
concurrently, so the extra workers buy nothing).

**11. Tests: the same discipline, in the edition's own tools.** The ported
unit tests (node `--test`); the Gherkin scenarios in `web/tests/features`,
tagged FR-70 ff., run by a thin node runner (the `@cucumber/gherkin` parser
and a step table, about 100 lines) — the same phrasing and tags as the
server's scenarios where the behaviour is the same; and Playwright
end-to-end journeys against the built page with a fake engine, in pytest
like the server's e2e, so one browser-test stack serves both. No speech
model is loaded in automated tests. Considered and rejected: cucumber-js
(a build and configuration machine for what the step table already is), and
a second JavaScript Playwright runner (two ways to test a browser).

**12. Requirements and documentation get a section, not a second file.**
`docs/requirements.md` gains a "Web edition" section with new IDs
(FR-70 ff., QR-11 ff.); the mechanics are documented in
`docs/design/web-edition.md`, referenced from `architecture.md`; a how-to
covers running and installing it. The web edition's requirements refer to
the server ones for the values they share; no ID is reused or changed.

## Requirements added

New section in [requirements](../requirements.md) (draft; final wording
lands with step 1):

| ID | Requirement |
| --- | --- |
| FR-70 | The web edition runs entirely in the browser as a static web page: no server process, no database, no container. |
| FR-71 | Audio files can be taken in through the page (chosen or dropped, folders included) and are transcribed on the device. |
| FR-72 | Speech-to-text uses a local Whisper model; the model and precision are selectable, with the download size shown; the choice is remembered per device. |
| FR-73 | Speaker identification uses the same pyannote community-1 pipeline as the server, in the browser; it can be turned off globally or per job. |
| FR-74 | A recording made in the page is transcribed while it goes on, and the text so far can be read. |
| FR-75 | Jobs, transcripts, drafts and speaker names persist in the browser and survive a reload of the page. |
| FR-76 | After a reload, a job that was processing returns to the queue without using an attempt; a recording that receives no more audio is finished by the idle rule. |
| FR-77 | A transcript can be downloaded in every supported format; a kept original can be downloaded. |
| FR-78 | A finished, failed or cancelled job can be re-run, archived, restored and deleted for good, as on the server. |
| FR-79 | A model that cannot be loaded takes no jobs and reports the reason and what to do, as on the server. |
| FR-80 | After the one-time model download, the web edition works without network access. |
| QR-11 | The compute mode (GPU-accelerated or CPU) is shown on the page, not discovered from the speed. |
| QR-12 | Nothing — audio, text or results — leaves the device, not even to localhost. |
| QR-13 | One page, one user: there is no multi-worker queue; the "worker state" is the local engine's state. |

## Steps

Each step follows the workflow in [AGENTS.md](../../AGENTS.md): requirement,
scenario, failing test, code, refactor — step 3 excepted: it is a spike, it
measures and ships nothing. `./t.sh` stays green throughout; step 4 is the
only change to the server side.

- [ ] 1. Requirements: the "Web edition" section above, final wording, in
      `docs/requirements.md`.
- [ ] 2. Scenarios: `web/tests/features/` (intake, transcription, recording,
      management), tagged FR-70 ff.; the step vocabulary reuses the
      server's phrasing where the behaviour is the same.
- [ ] 3. Spike: in `web/spike/`, decode samples (mp3, m4a, webm, opus, a
      cut-off WebM) with ffmpeg.wasm; transcribe the reference 6-minute
      clip and a longer file with the ONNX pipeline (small int8/fp16, turbo
      q4f16/int8; WebGPU and WASM); diarize the clip with `diarization-js`,
      compare its turns with the server's pyannote output using its DER
      metric, and confirm whether an expected-speaker-count hint can be
      honoured. Fill in the measurements table below; fix the default
      model/precision and the turbo policy from the numbers.
- [ ] 4. The page seam (server side, its own commit): the operations in
      `static/js/transport.js` over `api()`, absorbing the raw `fetch`
      calls in `status.js` and `recorder.js`; the modules call the
      operations; `./t.sh` and `./e2e.sh` green with no behaviour change.
- [ ] 5. The domain port: the ported unit tests first, watched failing;
      then `job.ts`, `draft.ts`, `transcript.ts`, `rendering.ts` until
      green; the mapping table in the design document.
- [ ] 6. Ports and fakes in `web/src/application/` (`ports.ts`,
      `fakes.ts`), mirroring `ports.py` and `tests/fakes.py`.
- [ ] 7. Job stores: the in-memory and the IndexedDB repositories, with
      unit tests for the transitions, the reload rules and archive/delete.
- [ ] 8. Use cases (service, processing, management) and the feature steps;
      the scenarios green with the fakes.
- [ ] 9. Adapters: the ffmpeg.wasm decoder (`decode(start)`, a growing
      WebM), the ONNX recogniser (model and precision, backend, progress,
      language, an empty transcript for silence), the fake engine for page
      tests.
- [ ] 10. The engine worker: the job loop, transferable audio, progress and
      state messages.
- [ ] 11. `transport-local.ts` and the page on it: the library, uploads and
      folder drops, the transcript dialog, downloads in all formats,
      speaker names, archive/restore/delete, the engine state in the status
      place.
- [ ] 12. Live recording: pieces into the OPFS file at their offset, the
      pass loop, the text so far, the idle rule on load.
- [ ] 13. The diariser adapter (in the engine worker, progress, the
      speaker hints); the end-of-recording and per-job scenarios.
- [ ] 14. The VAD pre-pass (Silero, inside the recogniser) so that silence
      makes an empty transcript, not invented words; the FR-14-analogue
      scenario.
- [ ] 15. Model management on the page: the choice with sizes, the download
      and load states, the "takes no jobs" banner, the per-backend model
      guard.
- [ ] 16. The PWA: the manifest, the service worker caching the page and
      the models, offline after the first run (FR-80).
- [ ] 17. End-to-end: the journeys against the built page with the fake
      engine, in pytest and Playwright as the server's e2e; `web/e2e.sh`.
- [ ] 18. Documentation: `docs/design/web-edition.md`, the
      `architecture.md` reference, a how-to, the README table, the CC-BY
      attribution line.
- [ ] 19. Verification with the real models, below.

## Risks

| Risk | Handling |
| --- | --- |
| WebGPU is missing or flaky on some hardware and drivers. | The WASM backend is the automatic fallback in the same runtime; the mode is shown, never hidden (QR-11); the default model differs per mode; the spike measures both. |
| The CPU WASM backend is too slow to keep up with a live recording. | The passes decouple the work: the text lags but is not lost, and it is all there at the end. Stated on the page; a "transcribe at the end" mode is a later option. |
| A long live recording burns the battery. | The model and backend are a visible choice; the VAD pre-pass (step 14) skips silence; the how-to says so. |
| `diarization-js` is young (0.1.0, alpha, a few hundred downloads a week). | It sits behind the `Diarizer` port; the version is pinned; the artifacts are plain ONNX and JSON and can be self-hosted; the package's DER metric is the check. If it fails: sherpa-onnx's browser diarization, or the clustering (about 300 lines; `vbx.py` is the reference) on our own ONNX export. |
| The ONNX Whisper transcribes differently from the server's faster-whisper. | Step 19 compares word for word on the same audio, as the live-recording plan did; the default follows the measurements, not the expectation. |
| A one-time download of 250 MB to 1.1 GB. | The size is shown at the choice; it is cached after the first run (FR-80); the default is the small quantized model. |
| The tab's ≈ 4 GB memory limit. | The per-backend guard: turbo is refused on the CPU with a reason; an hour of audio is ≈ 230 MB in samples, as on the server. |
| The Python domain and the TypeScript port drift. | The ported tests run in both; the mapping table; a domain change updates both in the same change (decision 9). |
| The seam commit breaks the server page. | It is its own commit, behaviour-identical, and `./t.sh` and `./e2e.sh` are green before anything else starts. |
| ffmpeg.wasm single-threaded is slow on very long files. | Decoding is a small share of the total, as on the server; the multi-threaded core is a later option behind the same adapter (it needs cross-origin isolation). |
| The microphone is refused on a non-secure origin. | The same constraint as the server page: `localhost` or HTTPS; stated in the how-to. |
| The weights are CC-BY-4.0 (wespeaker embeddings, PLDA). | An attribution line on the page and in the documentation, as the server's README carries it. |

## Verification

**Measurements (step 3):** the reference 6-minute clip (the one the
live-recording plan used) and a longer file, on the reference machine; each
row is the real-time factor (processing time ÷ audio length) and the peak
memory of the tab. Word-level timestamps and language detection are checked
on the same runs.

| Run | Backend | Model | RTF | Peak memory |
| --- | --- | --- | --- | --- |
| Clip, transcribe | WebGPU | small, int8 | | |
| Clip, transcribe | WASM | small, int8 | | |
| Clip, transcribe | WebGPU | turbo, q4f16 | | |
| Clip, transcribe | WebGPU | turbo, int8 | | |
| Long file, transcribe | the settled default | | | |
| Clip, diarize | WebGPU and WASM | community-1 | | DER against the server's turns |

**With the real models (step 19):** the same clip, transcribed by the
server system and by the web edition with its default choice, compared word
for word and recorded here; the live-recording journey in Chromium (real
microphone, or a fake capture device — stated either way); a reload in the
middle of a recording and in the middle of a transcription; an offline run
after the models are cached.

**Not verified (stated honestly):** Firefox and Safari (the journeys are
Chromium); a real shared-tab recording (needs a person); mobile; anything
that needs a server, by definition.
