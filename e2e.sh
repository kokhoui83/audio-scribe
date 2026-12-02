#!/bin/sh
# Run the end-to-end tests: the real web page in a real browser (Chromium, in
# Docker), against the real API with fake speech models. Extra args go to pytest:
#   ./e2e.sh                 every scenario
#   ./e2e.sh -k recording    a subset
cd "$(dirname "$0")" || exit 1
if [ $# -eq 0 ]; then
  docker compose -f compose.test.yaml run --rm e2e
else
  docker compose -f compose.test.yaml run --rm e2e pytest tests/e2e "$@"
fi
