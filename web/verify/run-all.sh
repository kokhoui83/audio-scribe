#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
npm run build

python3 -m http.server 8099 --directory dist >/tmp/audio-scribe-verify.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT HUP INT TERM

for _ in $(seq 1 50); do
  if curl -fsS http://127.0.0.1:8099/ >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

npm run verify:model-adapter
npm run verify:browser
