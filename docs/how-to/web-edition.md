# The web edition: running it

The web edition is the whole system in a static page: the same domain rules,
the same page, no server process, no database, no container (FR-70). Audio,
transcripts and results never leave the device (QR-12); the only network
traffic is the one-time model download. After it, the page works with the
network off (FR-80).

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

| File | From | License |
| --- | --- | --- |
| `segmentation-3.0.onnx` | the `briox/diarization-js-community-1` mirror on Hugging Face, or upstream `pyannote/segmentation-3.0` | MIT |
| `embedding-resnet34.onnx` | the same mirror, or upstream `pyannote/wespeaker-voxceleb-resnet34-LM` | CC-BY-4.0 |
| `plda-params-vbx.json` | the same mirror | CC-BY-4.0 |
| `silero_vad.onnx` | the `snakers4/silero-vad` project | MIT |

Without them the engine cannot load and takes no jobs, reporting why (FR-79)
— the VAD pre-pass is what keeps silence from reaching Whisper (FR-14):
whisper hallucinates on silence, so a recording without speech makes an
empty transcript, not invented words.

`npm run build` empties `dist/`, so copy the artifacts in after each build
(or keep them beside it and serve a directory that maps `/artifacts/` to
them).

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
- **Browsers.** The journeys are verified in Chromium; Firefox and Safari
  are not verified (the plan says so, rather than leaving it out).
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
