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
