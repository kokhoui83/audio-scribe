#!/bin/sh
# The spike's model downloads, kept out of the way of the test runs.
set -e
cd "$(dirname "$0")/models"
fetch() {
  repo="$1"; file="$2"; out="$3"
  [ -f "$out" ] && { echo "$out already present"; return; }
  echo "downloading $repo/$file -> $out"
  curl -sL --max-time 1800 -o "$out.part" "https://huggingface.co/$repo/resolve/main/$file"
  mv "$out.part" "$out"
  echo "$out: $(stat -f%z "$out") bytes"
}
# whisper-small, the plan's working default: int8 and fp16.
for dtype in int8 fp16; do
  for part in encoder_model decoder_model; do
    fetch "Xenova/whisper-small" "onnx/${part}_${dtype}.onnx" "whisper-small-${part}-${dtype}.onnx"
  done
done
# large-v3-turbo, q4f16 and int8, for the turbo policy.
for dtype in q4f16 int8; do
  for part in encoder_model decoder_model; do
    fetch "Xenova/whisper-large-v3-turbo" "onnx/${part}_${dtype}.onnx" "whisper-turbo-${part}-${dtype}.onnx"
  done
done
echo "all downloads complete"
