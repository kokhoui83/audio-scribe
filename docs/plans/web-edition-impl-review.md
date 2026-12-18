# Review: `feature/web-edition-impl`

96 files, +11,513/−64, 44 commits. The branch adds a "web edition" — the same
transcription system running entirely in the browser (TypeScript, no framework,
no build server), ported from the Python server, with the page's calls gathered
behind a `transport.js` seam that the web edition swaps for a local transport
over an engine worker.

## Test status (all green locally)

| Suite | Result |
|---|---|
| Server unit/integration/acceptance (`./t.sh`) | 442 passed |
| Server e2e (`./e2e.sh`) | 18 passed |
| Web edition unit + acceptance (`npm test`) | 240 passed |
| Web edition e2e (`./web/e2e.sh`) | 6 passed |
| `npm run typecheck` | clean |

The transport seam refactor is behaviour-identical (server e2e green), and the TS
is fully type-strippable (`erasableSyntaxOnly` + `verbatimModuleSyntax`).

## HIGH — correctness bugs

**1. `web/src/adapters/idb.ts:173-196` — `open()` erases the stored transcript
and draft of every PROCESSING job on each page load.** `open()` reads each
PROCESSING record with `to_job(record, false)`, which yields
`transcript: null, draft: null`, calls `release()` (which never touches those
fields), then writes `to_record(job)` back — so `transcript: null, draft: null`
overwrite the stored values. Unlike `update()` (lines 322-325), which explicitly
restores the stored transcript/draft, `open()` has no such restoration. Every
reload therefore destroys the draft of an in-progress recording — the "text so
far" is lost and the next pass re-transcribes from zero, violating FR-75.
*Fix: load with `to_job(record, true)`, or restore `record.transcript`/
`record.draft` before writing, exactly as `update()` does.*

**2. `web/src/engine/transport-local.ts:112` vs `viewer.js:29` — the transcript
download links are broken in the web edition.** The shared page code treats
`transcriptUrl` as synchronous (`href: transcriptUrl(jobId, f)`), correct for the
server edition where `transport.js:77` is a plain `function` returning a path.
But `transport-local.ts:112` exports it as `async`, returning a `Promise`.
`viewer.js` does not await, so the href is set to the stringified promise —
`"[object Promise]"` — and every download link navigates to a 404. FR-77 is dead
in the web edition. No test catches this: the unit test *awaits* the call, the
acceptance steps call `world.service.transcript_text` directly, and the e2e
journeys never click a download link.
*Fix: the local transport cannot be a synchronous drop-in (the text lives in the
worker); either make `viewer.js` await, or have the page read the transcript from
the store and build the blob URL synchronously.*

## MEDIUM

**3. `web/src/domain/transcript.ts:263-270` — `round3()` diverges from Python
`round()`.** The TS version multiplies by 1000 first, then applies banker's
rounding to the *scaled* value. Python's `round(x, 3)` rounds the exact decimal
value of the double. Verified: `0.1235` → Python `0.123`, TS `0.124`; `2.6755`
→ `2.675` vs `2.676`; `-0.1235` → `-0.123` vs `-0.124`. This affects
`word.start`, `word.end`, `word.probability` and `duration` in every transcript,
so the two editions can emit different bytes for the same audio.

**4. `web/src/adapters/diarizer.ts:19,35` — the adapter's local interface lies
about the diarization-js progress contract, so diarization progress is reported
as `NaN`.** The adapter declares `onProgress?: (fraction: number) => void` and
passes the app's number-taking `Progress` callback straight through. The real
package's `run()` calls `onProgress` with a `PipelineProgress` **object**
(`{step, current, total, fraction}`). So `Math.max(fraction, 0.0)` on an object
yields `NaN`, and `job.progress` becomes `NaN` for the whole diarization stage.
*Fix: wrap the callback — `onProgress: (p) => progress(p.fraction)` — and type
the interface to match the package.*

**5. `.github/workflows/ci.yml` — the web edition's test suites never run in
CI.** The `test` job runs ruff + pytest (the `test` image doesn't even mount
`web/`); the `e2e` job runs the *server's* `tests/e2e`; the `web-container` job
does only curl smoke tests. Nothing runs `web/tests/unit`,
`web/tests/acceptance`, or `webe2e`.
*Fix: add a CI step that runs `cd web && npm test` and `./web/e2e.sh`.*

**6. `web/src/engine/transport-local.ts:24,37-53` — a dead worker hangs the page
forever; pending calls are never rejected.** `pending` promises have no timeout,
and nothing listens for the worker's `error`/`messageerror`/`disconnect`. If the
worker dies (e.g. OOM during a ~400 MB model load), every in-flight operation
hangs and the page shows "loading" with no error.
*Fix: reject all pending calls on `worker.onerror`/`onmessageerror`, and add a
per-call timeout.*

**7. `web/src/engine/engine.ts:174-176` — the job loop swallows every error.**
`void this.#worker?.tick().catch(() => {})` discards any failure from
`claim_next` or `process_next`. A persistent IndexedDB error (quota, corruption)
silently stalls the queue with no operator-visible signal.
*Fix: report the error (e.g. post a `state`/`error` event) instead of dropping it.*

**8. `web/src/page/sw.ts:16,56-64` — the cache is never versioned, so stale
entries outlive the files they came from.** `CACHE = "scribe-page-v1"` is a fixed
string; `activate` only deletes caches whose *name* differs. Files removed or
renamed between builds stay in `scribe-page-v1` forever, and offline visits keep
serving the old copy.
*Fix: derive the cache name from the build (e.g. a content hash), or delete
same-named caches on activate.*

**9. `docker/init-web-artifacts.sh:40-45` — a checksum mismatch ends the run
instead of re-downloading.** `curl --retry 3` covers transient network errors,
but a complete-yet-corrupt download fails the SHA-256 check and the script exits,
leaving the operator to re-run by hand.
*Fix: on mismatch, delete the `.part` and retry the download a bounded number of
times before giving up.*

## LOW

**10. `web/src/domain/rendering.ts:34` — `timestamp()` uses half-up where Python
uses banker's rounding.** `Math.round` is half-up; Python's `round()` is
half-to-even. They disagree when `seconds*1000` is an exact half-integer with an
even integer part, changing SRT/VTT millisecond fields.

**11. `web/src/application/processing.ts:163` — the `created` timestamp format
differs.** TS builds `new Date(...).toISOString()` → millisecond precision with
`Z`; Python uses `isoformat(timespec="seconds")` → second precision with
`+00:00`. The string is rendered verbatim in output, so the two editions emit
different bytes for the same instant.

**12. `web/src/application/service.ts:132-145` — `add_audio` loses the atomicity
of the Python one-step update.** Python performs
`expect_audio() → append_audio() → receive_audio()` inside a single
`jobs.update()` under the job's lock; the TS splits this into three awaits. Safe
under the single-writer premise (QR-13), but weaker.

**13. `web/src/application/processing.ts:252-265` — `#progress` defers lost-owner
detection.** Python's `_progress` calls `_renew` synchronously and raises
`_Abandon` immediately; the TS fires the renewal as `void ...update(...).catch(...)`,
so a `NotOwner` surfaces only asynchronously on the next `#check()`.

**14. `web/src/engine/transport-local.ts:77` vs `transport.js:21-24` — the `list`
operation drops the limit.** The server transport hardcodes `limit=500`; the local
one sends no limit, so `idb.ts:225` defaults to 100.

**15. `web/src/page/sw.ts:77-87` — `network_first` caches error responses.**
`cache.put(request, response.clone())` runs without checking `response.ok`, so a
404/500 is cached and served on the next offline visit.

**16. `web/src/engine/engine.ts:304-307` — blob URLs are created and never
revoked.** Each `transcriptUrl` call makes a new `Blob` + object URL; neither side
ever calls `revokeObjectURL`.

**17. `docker/web-nginx.conf` — no security headers at all** (no CSP,
`X-Content-Type-Options`, `X-Frame-Options`).

**18. `web/src/engine/protocol.ts:12-13` / design doc — "audio crosses as
transferables" is not what the code does.** Every operation calls `call(op, args)`
with no third argument, so `transfer` defaults to `[]` and `postMessage`
structured-clones (copies) the audio buffers.

**19. Dead code.** `processing.ts:45` `on_stage?` hook is never wired;
`protocol.ts:32` `"queue"` event type is declared but never dispatched; several
Gherkin step definitions are used by no scenario.

**20. `web/src/page/models.ts:15` — `SIZES_MB` is a hardcoded snapshot** that will
drift without any test noticing.

## Privacy claim (QR-12) — verified

There is **no telemetry, analytics, beacon, or upload of audio/text/results**
anywhere. Audio and results move only via `postMessage` to the worker and via
blob URLs for download. The service worker intercepts only same-origin `GET`s;
cross-origin requests (the Hugging Face model download) are left alone. The only
outbound traffic is *inbound* model/artifact downloads. No `eval`, no remote code
loading beyond the documented model sources, no hardcoded credentials.

## Overall assessment

The architecture is sound and faithfully mirrors the server's layering, the docs
are thorough and honest about what was dropped, and the test discipline matches
the repo's conventions. But the branch has **two HIGH-severity correctness bugs**
(the reload-wipes-draft bug and the broken download links) that no current test
catches, and **CI never runs the web edition's test suites at all** — so the
~5,000 lines of new TypeScript are effectively unverified by the pipeline.
