# Real-model checks and measurements

Nothing here is shipped or run by CI. The unit and e2e suites use fake speech
models; these scripts use the real ones and depend on downloaded weights and
the machine's hardware. Run them from `web/` with `npm run`:

| Command | What it checks |
| --- | --- |
| `verify:node` | `measure.mjs`: ffmpeg.wasm decoding, Whisper on the CPU backend and diarization-js; writes `measurements.json`. The results are recorded in the plan's table (`docs/plans/web-edition.md`). |
| `verify:model-adapter` | `verify-model-adapter.mjs`: the real Whisper model through the production adapter: the model name resolves, six minutes of audio are transcribed to the end, a given language is honoured. |
| `verify:browser` | `verify-browser.mjs`: Chromium against `BASE` (default `http://127.0.0.1:8099/`) uploads the reference recording, reloads, tests the offline cache and records CDP memory counters. |
| `verify:all` | `run-all.sh`: builds and serves `dist/`, then runs the model-adapter and browser checks. |

The reports of the last two are written next to the scripts as
`*-report.json` and are not committed. Set `CHROMIUM_PATH` only when
Playwright cannot find Chromium.

Other files:

- `download-models.sh`: the model downloads (the gated ones need the
  `HF_TOKEN` from the repo's `.env`).
- `artifacts/`: the diarization-js ONNX artifacts (from
  `briox/diarization-js-community-1`), not committed.
- `models/`: the downloaded Whisper ONNX models, not committed.
- `diarization-turns.json`: the turns diarization-js found, the reference for
  comparing against the server's pyannote output.
- `verify-mic-journey.mjs`, `probe-*.mjs`: investigations of microphone
  capture in headless and headed browsers; run them with `node` directly.
