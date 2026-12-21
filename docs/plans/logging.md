# Plan: logging to files, the console and the browser console

Status: **done** (branch `feature/logging`). Verified in Chromium; see
Verification.

## Why

When something goes wrong, the operator and whoever helps them need a record
of what happened. Today:

- The watcher and the worker log to standard error, and only while the
  container exists: `docker compose logs` loses the lines when a container is
  recreated, and there is no file to send to someone.
- The API never configures logging. Its own `scribe.*` lines below WARNING
  are lost; only uvicorn's lines appear.
- The page writes nothing to the browser console, in either edition. A user
  who reports "it stopped working" has nothing to show.
- QR-07 says "standard output", which the code did not do (found by the
  refactor's phase 0, see [repository-refactor.md](repository-refactor.md)).

## Scope

In: the server's console and file logs (API, watcher, worker; the Mac host
worker too, as it runs the same worker), and the browser console of both
editions' page and of the web edition's engine.
Out: shipping logs anywhere else (a log server, the API), a log viewer on the
page, changing what the application layer logs today.

## Decisions

The operator chose 1, 2 and 4 on 2026-12-21; the rest follow from them.

1. **Server console: standard output.** QR-07's wording, and what log
   collectors expect for ordinary lines. Rejected: standard error (Python's
   default; many collectors treat it as error output).
2. **Server files: `data/logs/<component>.log`, rotated by size, 10 MB per
   file, 5 old files kept.** At most about 60 MB per component; the data
   folder is what the operator already looks after. No setting: nobody has
   asked to change the numbers (AGENTS.md). Rejected: daily rotation (one busy
   day makes one large file), no rotation (the disk fills).
3. **One file per process.** Python's rotating file handler is not safe when
   two processes write one file: at rotation, the other keeps writing into
   the renamed file. So the API and the watcher, which run once, write
   `api.log` and `watcher.log`; each worker writes `worker-<worker id>.log`,
   with the id the page shows on the worker's chip. Rejected: one shared
   `worker.log` (lines misplaced or lost at rotation when several workers
   run); a lock across processes (complexity for a rare setup).
   Consequence: a recreated worker container has a new id, so the files of
   old ones stay behind, each at most 60 MB. They are listed as a known
   limit in the operations guide; removing them is a later change if it
   proves a problem.
4. **Browser console: errors, warnings and key events.** Errors: a failed
   server or engine call, a microphone or recorder failure, an engine that
   cannot load. Warnings: the connection lost (and an info line when it is
   back). Key events: a file submitted, a recording started and stopped, a
   job finished or failed, the worker or engine ready or failing. No debug
   detail, no setting. Rejected: errors only (no trail of what the user did
   before a problem); everything with a debug switch (a setting nobody asked
   for).
5. **One small page module, `static/js/log.js`,** for both editions' page:
   every line starts with `scribe:` so it can be filtered, and the level
   maps to `console.error`, `console.warn` or `console.info`. The web
   edition's engine runs in a Web Worker, whose console output appears in
   the same browser console; it logs with the same prefix.
6. **A log file that cannot be opened does not stop the service.** It logs a
   warning on the console that says why and where, and goes on with the
   console alone. The work matters more than the record of it.
7. **uvicorn's own lines go to `api.log` too**, so the file has the start-up
   messages and the request lines that `docker compose logs api` shows.

## Steps

- [x] 1. Requirements: QR-07 reworded; QR-14 for the browser console.
- [x] 2. Scenarios and tests (red): `tests/unit/test_logs.py` (stdout, the
  file, rotation, a file that cannot be opened); the API, watcher and worker
  each configure their component; the page's `log.js` and the events it is
  called for (`tests/js`); a browser journey that reads the console
  (`tests/e2e`, `web/tests/e2e`).
- [x] 3. Server: `logs.configure(component, folder)`; the three entrypoints.
- [x] 4. Page: `log.js`, and the calls in the modules that own each event.
- [x] 5. Web edition engine: the same prefix and levels.
- [x] 6. Documentation: `architecture.md` (data folder), `operations.md`
  (where the logs are, the known limit), `development.md` if needed.
- [x] 7. All five suites green.

## Risks

| Risk | Mitigation |
| --- | --- |
| A worker's file grows a new name with every new container. | Bounded per file (60 MB); documented in `operations.md`. |
| The data folder is not writable by the container's user. | Decision 6: a warning, and the console keeps working. |
| The browser console fills with lines on every refresh. | Only events, never the 2-second refresh itself (decision 4); a test checks that a quiet page writes nothing. |
| Log lines leak transcript text or audio names into a file someone shares. | File names are logged today already; transcript text is never logged. The page logs job names, never text. |

## Verification

All on 2026-12-21:

| Suite | Result |
| --- | --- |
| `./t.sh` | 500 passed, 0 skipped (was 492) |
| `./e2e.sh` | 20 passed (was 18): two scenarios read the browser console |
| `npm run typecheck` | clean |
| `npm test` | 267 passed (was 262) |
| `./web/e2e.sh` | 9 passed (was 8) |

The server's set-up is tested in child processes (standard output only, the
file and its folder, the rotation's numbers, a folder that cannot be
written, uvicorn's lines taken over), and each entrypoint names its file.
The page's lines are tested in jsdom (`tests/js/log.test.mjs`) and in
Chromium; the browser checks were run once against a `log.js` that logs
nothing, and failed as they should.

**Found on the way:** the web edition's engine said "ready" while its models
were still loading, so the page showed a ready chip with no device during
the first run's download. It now says "loading" until the device is known,
as the server's worker does (`web/src/application/worker.ts`, with a test).

**The engine's lines in the unit tests:** every engine in the suite logs, so
`tests/quiet-log.ts` drops the `scribe:` lines from the test output
(`SCRIBE_LOG=1 npm test` shows them). The tests that check the lines mock the
console themselves.

**Not verified:** a real rotation at 10 MB (the numbers are checked, not a
10 MB run); the log files on a Mac host worker (no Mac at hand; see
`todo.md`); the browser console in Firefox and Safari.
