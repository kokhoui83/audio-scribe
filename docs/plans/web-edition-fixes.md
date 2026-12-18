# Plan: web edition review fixes

Status: **done** (branch `feature/web-edition-impl`,
fixes in 5bf5746). Of the 20 findings of the implementation review, recorded in
full at the end of this plan, 19 are fixed in code (each read against the
code on 2026-12-18) and finding 12 is kept as written on purpose. Every fix has the regression test Decision 1
asks for except one half noted under Progress (the build's cache name), and the
viewer's revoking of URLs is covered only by the upload journey.

## Why

The web edition is ~5,000 lines of TypeScript the pipeline never runs: CI has
no job for `web/tests`, and the two highest-severity bugs (a reload erases the
stored transcript and draft of an in-progress recording; every transcript
download link navigates to a 404) are invisible to the four suites that do
run. Fixing the code without first wiring the suites into CI would leave the
same blind spots.

## Scope

In: all 20 findings of the review, in severity order, plus the regression tests
that catch each one, and the CI job that runs them on every push.

Out: new behaviour beyond the fixes; changing the server edition's transport;
touching `static/js/` for anything besides the `transcriptUrl` await (finding
2), which is shared by both editions.

## Decisions

**1. Bugs are fixed test-first, finding by finding.** Each fix gets a failing
test (unit where a rule is involved, acceptance where the bug is a scenario
step, e2e where the bug is a click), then the smallest code that passes.
This is the repo's existing rule; it also guarantees the CI job added in
finding 5 has something to catch.

**2. `open()` restores the stored transcript and draft before writing
(finding 1).** Chosen over loading with `to_job(record, true)`: the restore
mirrors what `update()` already does (lines 322–325), keeps one pattern in the
file, and cannot silently change what a freshly loaded job reports.

**3. The page awaits `transcriptUrl` (finding 2).** Chosen over building the
blob URL synchronously from a cached copy of the text: `await` on a non-Promise
path is safe, so the shared `viewer.js` needs one change that works against
both editions, while the local transport stays the only place that knows the
text lives in the worker. Rejected: making the local transport synchronous —
the text is in the engine worker, so a sync drop-in is impossible without a
second copy of the state.

**4. The rounding fixes emulate Python exactly (findings 3, 10, 11).** Python's
`round(x, 3)` is banker's rounding on the exact value of the double; the TS
code multiplies by 1000 first and half-ups. The fixes reproduce the Python
semantics (round the scaled value half-to-even on its exact value, and format
timestamps with second precision and `+00:00`), with the review's verified
divergence cases (`0.1235`, `2.6755`, `-0.1235`) as unit tests. Rejected:
"close enough" — the two editions are supposed to emit the same bytes.

**5. CI mirrors the local commands (finding 5).** One `web-tests` job runs
`npm ci`, `npm run typecheck`, `npm test` and `./web/e2e.sh` — the same four
commands a developer runs, in the same e2e image the server job uses. Rejected:
folding the web suites into the existing `test`/`e2e` jobs (the Docker `test`
image doesn't mount `web/`; mixing runtimes in one job hides which suite
failed).

## Steps

Ordered by severity; each step is one logical change (test first, then fix),
except the CI step, which comes with the first fix so nothing lands unverified.

1. **CI: run the web suites** (finding 5). Add the `web-tests` job to
   `.github/workflows/ci.yml`.
2. **HIGH: `open()`/`release()` keep the stored transcript and draft**
   (finding 1). Unit test: a job with a stored transcript and draft, reloaded
   via `open()`, still reports both. Then restore before writing back.
3. **HIGH: the transcript download links work** (finding 2). Acceptance/e2e
   test: the download href of a COMPLETED job is a real URL (no
   `[object Promise]`), and clicking it (e2e) downloads the text. Then make
   `viewer.js` await the transport.
4. **MEDIUM: `round3()` matches Python `round()`** (finding 3). Unit tests for
   the divergence cases; then implement half-to-even on the exact value.
5. **MEDIUM: the diarizer adapter wraps `onProgress`** (finding 4). Unit test
   with a fake package that calls `onProgress` with a `PipelineProgress`
   object; then wrap and retype the interface.
6. **MEDIUM: a dead worker rejects pending calls** (finding 6). Unit test:
   killing the worker rejects in-flight calls with an error, not a hang. Then
   reject on `error`/`messageerror` and add a per-call timeout.
7. **MEDIUM: the job loop reports its errors** (finding 7). Unit test: a
   repository that throws surfaces the error on the page instead of stalling.
   Then report through the `state`/`error` event instead of `catch(() => {})`.
8. **MEDIUM: the SW cache is versioned** (finding 8). Change the cache name to
   include the build; verify by hand that `activate` drops the old cache.
9. **MEDIUM: a corrupt download is retried, not fatal** (finding 9). Bounded
   retry in `docker/init-web-artifacts.sh`: on mismatch, delete the `.part` and
   re-download.
10. **LOW: the remaining findings** (10–20), one commit each where the change
    is a rule (10, 11, 14), one cleanup commit where it is dead code (19).

## Progress

State of the code at the end of the branch (2026-12-18) against the 20
findings. Decision 1 asks for a regression test per fix; the tests that exist
are named below, the rest are fixed in code without a new test.

**Fixed, with a regression test** (each test was seen to fail with its fix
removed)

- **1** (HIGH) `idb.ts`: "reload keeps a processing job's stored draft."
- **2** (HIGH) `viewer.js` awaits `transcriptUrl`: the upload journey in
  `web/tests/e2e` asserts the download links are `blob:` URLs, five of them.
- **3** `transcript.ts`: the divergence cases `0.1235`, `2.6755`, `-0.1235`.
- **4** `test-diarizer.test.ts`: the package's progress objects arrive as
  fractions, never NaN.
- **5** `tests/unit/test_ci_workflow.py`: the `web-tests` job runs `npm ci`,
  typecheck, `npm test` and `./web/e2e.sh`. (That the job runs on GitHub is
  not verified.)
- **6** `test-transport-local.test.ts`: a worker error rejects the waiting
  call; a call is given up on after its time limit.
- **7** `test-engine.test.ts`: a failing tick reaches the page as an error
  `state` event.
- **9** `tests/unit/test_web_artifacts_script.py`: a corrupt download is
  fetched again and accepted; one that stays corrupt fails and leaves no file.
- **10** `test_rendering.test.ts`: 62.5 ms and 187.5 ms round to the even
  millisecond, as Python does.
- **11** `test-engine.test.ts`: `created` has second precision and `+00:00`.
- **13** `test_processor_renewal.test.ts`: a lost owner surfaces before the
  result is used.
- **14, 18** `test-transport-local.test.ts`: the list asks for 500; upload and
  piece move their buffers to the worker.
- **15, and the eviction half of 8** `test-service-worker.test.ts`: an error
  response is not cached; activating deletes caches of older builds.
- **16** `test-transport-local.test.ts`: the engine never makes or revokes a
  download URL. The first fix revoked every earlier URL whenever a new one was
  requested, which killed four of the viewer's five links ("file not found" in a
  new tab); found by use. A second fault, also found by use: a browser's
  download manager refused a blob URL made in the worker ("check internet
  connection"). Now the page builds the blob from the transcript text, the
  viewer revokes the URLs when it re-renders or closes, and the links carry a
  `download` name. Checked by hand: downloads work in Brave (where the faults
  were seen), Chrome and Edge; the upload journey downloads the first and last
  link in Chromium.
- **17** `tests/unit/test_web_nginx.py`: the security headers and a CSP that
  allows only its own scripts and no framing.
- **20** `models.ts`: `sizes_from_files` adds the two files the hub lists.

**Fixed in code, without a regression test**

- **8** (the other half) `build.mjs` names the cache by a hash of the build
  output; nothing tests that an edit changes the name.

**Kept as written**

- **12** `service.ts` `add_audio` is still three awaits instead of Python's one
  atomic update. It runs under the job's lock and QR-13 gives one writer, so the
  weaker atomicity cannot be observed; the code comments why.

**Also fixed**

- **19** the `"queue"` event type and the `on_stage` hook are removed, and every
  one of the 56 step definitions in `web/tests/acceptance/steps.ts` matches a
  line of some scenario.

## Risks

- **The rounding fixes change emitted bytes.** Any stored transcript written by
  the web edition may differ in the last millisecond digit from one written
  before the fix. Accepted: the target is the server edition's output, and the
  library holds no user data (QR-12).
- **The `transcriptUrl` await changes shared page code.** The server edition
  awaits a plain path; verified safe by the server e2e suite, which must stay
  green.
- **The new CI job adds ~10 minutes.** Accepted: the model-download e2e is the
  slow part locally; CI runs the fake engine.

## Verification

- Every step's test fails before the fix and passes after.
- All suites green, re-run 2026-12-18: `./t.sh` (447), `./e2e.sh` (18),
  `cd web && npm test` (262), `./web/e2e.sh` (6), plus `npm run typecheck`.
- The `web-tests` CI job is seen to run on the branch: not verified.
- Findings 3, 10, 11 verified against the review's recorded divergence cases;
  the cases are listed under finding 3 below.
- Not verified: real models on real audio (the open step 19 of
  `web-edition.md`); the CI job's runtime on GitHub's runners.

## Appendix: the review's findings

The review covered the whole branch when it had 96 files (+11,513/−64) and 44
commits; every finding below was written against that state and describes the
code *before* the fixes above. The transport seam refactor was behaviour-identical
(server e2e green) and the TypeScript is type-strippable (`erasableSyntaxOnly` +
`verbatimModuleSyntax`). The review's overall verdict: the architecture is sound
and mirrors the server's layering, the docs are honest about what was dropped,
and the test discipline matches the repo; its two high-severity bugs and the
missing CI were what needed fixing.

### High — correctness bugs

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

### Medium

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

### Low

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

### Privacy claim (QR-12), verified

There is **no telemetry, analytics, beacon, or upload of audio/text/results**
anywhere. Audio and results move only via `postMessage` to the worker and via
blob URLs for download. The service worker intercepts only same-origin `GET`s;
cross-origin requests (the Hugging Face model download) are left alone. The only
outbound traffic is *inbound* model/artifact downloads. No `eval`, no remote code
loading beyond the documented model sources, no hardcoded credentials.
