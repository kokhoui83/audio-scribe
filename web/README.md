# The web edition: the system running entirely in the browser.

This package holds the TypeScript sources of the web edition and its tests.
The page's shared modules live in the server's `static/js` folder; the web
edition builds from the same folder with one file swapped (see
`docs/plans/web-edition.md`, decision 8).

- `src/domain` — the business rules, ported from `scribe/domain` module for
  module. A change to the server's domain changes the port and both test
  suites in the same change.
- `src/application` — the use cases and the ports they need, mirroring
  `scribe/application/ports.py`.
- `tests/unit` — the ported unit tests, run with `node --test` (type
  stripping); they mirror `tests/unit` of the server.
- `tests/features` — the Gherkin scenarios, tagged FR-70 ff.

Nothing here is shipped as TypeScript: `npm run build` bundles the sources
with esbuild into plain ES modules under `dist/`, which is what the page
loads.