# The web edition: running it

The web edition processes audio in the browser, with no application server,
database or worker required (FR-70). A static host serves the page; an optional
Docker Compose profile is provided below. Audio, transcripts and results never
leave the device (QR-12); the only network traffic is the one-time model
download. After it, the page works with the network off (FR-80).

What it is not: no inbox watching, no HTTP API, no multi-worker durability.
Those are the server system's; the plan's "Out of scope" section
([plans/web-edition.md](../plans/web-edition.md)) says what was dropped and
why.

## Build it

```sh
cd web
npm install            # once
npm run build          # assembles dist/
```

Node 22.22 or newer, as the [development](development.md) how-to says; the
tests run under Node's type stripping, with no build step of their own.

## Serve it

Any static file server works. The microphone needs a **secure context**:
`localhost` or HTTPS — the same constraint the server page has. Opened from
a file:// URL the page will not run at all: ES modules and the service
worker need an origin.

```sh
python3 -m http.server -d web/dist 8091    # then open http://localhost:8091
```

### Serve it with Docker Compose

The optional `web` profile builds the page into an nginx image. It serves only
static files; it does not start the Audio Scribe API, database or worker, and
audio remains in the browser. From the repository root:

```sh
docker compose --profile web up --build -d web
```

On first start, Compose downloads any missing diarization/VAD artifacts and
verifies their SHA-256 checksums before making them available to nginx. The
files are kept in the persistent `web-artifacts` volume; subsequent starts
verify and reuse them without downloading again. A failed download or
checksum check prevents the page container from starting.

Open <http://localhost:8091>. To stop it, run
`docker compose --profile web stop web`. Change the published port with
`WEB_PORT` (default `8091`) or its bind address with `WEB_BIND_ADDR` (default
`127.0.0.1`).

## The models

Two kinds of weights are involved, and they arrive differently:

- **Whisper** downloads itself on first use, from Hugging Face, through
  transformers.js — public, no token. The precision picker shows each
  choice's download size and remembers it per device (FR-72); the precisions
  offered depend on the backend (the CPU has no fp16 acceleration, so fp16
  and q4f16 wait for WebGPU). The backend — WebGPU where it is usable, the
  WASM CPU otherwise — is chosen at load and shown on the page (QR-11),
  never discovered from the speed.
- **Speaker diarization and the VAD** are self-hosted artifacts (plan,
  decision 3): the engine fetches them from the page's origin, at
  `/artifacts/` by default. Serve these four files there:

| File | Pinned source | License |
| --- | --- | --- |
| `segmentation-3.0.onnx` | Hugging Face `briox/diarization-js-community-1`, revision `7f02c43` | MIT |
| `embedding-resnet34.onnx` | Same Hugging Face revision | CC-BY-4.0 |
| `plda-params-vbx.json` | Same Hugging Face revision | CC-BY-4.0 |
| `silero_vad.onnx` | GitHub `snakers4/silero-vad`, commit `446da2a` | MIT |

Without them the engine cannot load and takes no jobs, reporting why (FR-79)
— the VAD pre-pass is what keeps silence from reaching Whisper (FR-14):
whisper hallucinates on silence, so a recording without speech makes an
empty transcript, not invented words.

For manual static hosting, serve these files under `/artifacts/` alongside
the built page. `npm run build` empties `dist/`, so copy them in after each
build or serve them from a separate directory.

## Install it as an app

The page is a PWA: the browser's install menu puts it on the desktop or
home screen, and it opens offline once the models are cached (FR-80). The
service worker caches the page shell; the models are cached by
transformers.js itself — the worker does not cache them twice.

## Notes

- **Battery.** A long live recording keeps the model running; the VAD
  pre-pass skips silence, and the model and backend are a visible choice.
  The server system, with its worker and its queue, is the better tool for
  hour-long meetings.
- **Browsers.** The journeys are verified in Chromium, and the engine's
  startup and the model download in WebKit (Safari); the full journey in
  WebKit and everything in Firefox are not verified (the plan says so, rather
  than leaving it out).
- **What happened.** There are no log files: the page and its engine write
  errors, warnings and the main events to the browser's console (F12, then
  Console; filter by `scribe:`). The engine's lines say which model it
  loads, on which device it is ready, and the cause of a failure, stack
  included. They never include transcript text.
- **Your library is the browser's.** Jobs, transcripts, drafts and speaker
  names live in IndexedDB, audio in OPFS; clearing the site's data clears
  the library. There is no server-side copy to fall back on.
- **Tests.** `cd web && npm test` (unit and acceptance, under
  `node --test`), `npm run typecheck`, and `./web/e2e.sh` (the built page
  in a real browser, with the fake speech engine).

## The models' licenses

The models it downloads have their own licenses, independent of this
repository's MIT source: the Whisper models are MIT, the Silero VAD model
is MIT, and the speaker-diarization weights (wespeaker embeddings, PLDA)
are CC-BY-4.0. The page carries the same line in its footer.
