# The spike (plan, step 3)

It measures and ships nothing. `measure.mjs` runs the measurements on the
reference machine and writes `measurements.json`; the results, and what they
settle, are recorded in the plan's verification table
(`docs/plans/web-edition.md`).

- `measure.mjs` — the measurements: ffmpeg.wasm decode, Whisper
  transcription (model and precision, on the CPU backend), diarization-js.
- `download-models.sh` — the model downloads (the gated ones need the
  HF_TOKEN from the repo's `.env`).
- `artifacts/` — the diarization-js ONNX artifacts (segmentation, embedding,
  PLDA), from `briox/diarization-js-community-1`.
- `models/` — the downloaded Whisper ONNX models (not committed; gitignored).
- `diarization-turns.json` — the turns diarization-js found, for the step-19
  DER comparison against the server's pyannote output.

The WebGPU rows of the plan's table need a browser and are filled by running
the page (step 19).

## Step 19 verification

The automated unit and e2e suites use fake speech models. The real-model
checks are opt-in and hardware-dependent:

```sh
cd web
npm run verify:node
npm run verify:model-adapter
npm run verify:browser
```

`verify:node` measures the CPU/WASM and diarization adapters.
`verify:model-adapter` verifies the real Whisper model through the production
adapter. `verify:browser` opens Chromium against `BASE` and uploads the
reference recording, reloads it, tests the service-worker cache offline, and
records CDP memory counters. Run `npm run verify:step19` to build and serve
`dist/`, then run the model-adapter and browser journeys together.

Set `CHROMIUM_PATH` only when Playwright cannot find the Chromium installation
on the machine. The browser command takes `BASE` from the environment; the
default is `http://127.0.0.1:8099/`.
