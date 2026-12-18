#!/bin/sh
# Run the web edition's end-to-end tests: the built page in a real browser
# (Chromium, in Docker), with the fake speech engine. Extra args go to pytest:
#   ./web/e2e.sh                 every journey
#   ./web/e2e.sh -k upload       a subset
#
# The page is assembled first (web/dist), then mounted into the browser image,
# which is the server's e2e one: one browser-test stack serves both (plan,
# decision 11). Results are written to test-results/ like the server's e2e; the
# folder is emptied at the start of each run.
cd "$(dirname "$0")/.." || exit 1
rm -rf test-results && mkdir test-results
(cd web && npm run build) || exit 1
if [ $# -eq 0 ]; then
  docker compose -f compose.test.yaml run --rm webe2e
else
  docker compose -f compose.test.yaml run --rm webe2e pytest web/tests/e2e --junitxml=test-results/junit.xml "$@"
fi
