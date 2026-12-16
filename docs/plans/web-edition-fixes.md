# Plan: web edition review fixes

Status: **in progress** (branch `feature/web-edition-impl`). Of the 20 findings,
14 are fixed, 2 are partial (16, 19) and 4 are not fixed (8, 12, 13, 20). Only
two findings got the regression test this plan calls for (1, 3). See Progress.

The full review lives in `web-edition-impl-review.md` at the repo root; this
plan turns it into a work order.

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

State of the working tree against the review's 20 findings. Decision 1 requires a
regression test per fix; only findings 1 and 3 have one, three findings are
untouched, and one fix (8) is ineffective as written.

**Fixed, with the test Decision 1 requires** (3)

- **1** (HIGH) `idb.ts`: `open()`/`release()` restore the stored transcript and
  draft before writing back, mirroring `update()`. Test: "reload keeps a
  processing job's stored draft."
- **3** (MEDIUM) `transcript.ts`: `round3()` reproduces Python's exact
  banker's rounding. Test: the review's divergence cases (`0.1235`, `2.6755`,
  `-0.1235`).
- **20** (LOW) `models.ts`: the precision dropdown's MB figure is read off the
  hub's file list when the page is built, not a snapshot typed into the module.
  Test: `sizes_from_files` adds the two files the hub lists for a precision.

**Fixed in code, but no regression test was added** (12)

- **2** (HIGH) `viewer.js` awaits `transcriptUrl`; no acceptance/e2e test that
  the href is a real URL and the click downloads.
- **4** `diarizer.ts` wraps `onProgress` and retypes the interface; no
  fake-package test.
- **5** `.github/workflows/ci.yml` adds the `web-tests` job.
- **6** `transport-local.ts` rejects pending calls on the worker's
  `error`/`messageerror` and adds a per-call timeout; no test.
- **7** `engine.ts` reports the job loop's errors via a `state` event instead of
  `catch(() => {})`; no test.
- **9** `docker/init-web-artifacts.sh` retries a corrupt download (bounded, 3
  attempts) instead of exiting.
- **10** `rendering.ts` `timestamp()` uses exact banker's rounding.
- **11** `processing.ts` `created` timestamp uses second precision and `+00:00`.
- **14** `transport-local.ts` `list` sends `limit: 500`.
- **15** `sw.ts` `network_first` only caches a response when `response.ok`.
- **17** `docker/web-nginx.conf` adds CSP and security headers.
- **18** `transport-local.ts` passes a transfer list for the audio-carrying
  operations (`upload`, `piece`); `protocol.ts` comment updated.

**Partial** (2)

- **16** `viewer.js` now revokes the blob URL 1s after a click, but the engine
  still creates a new URL per `transcriptUrl` call, so an unclicked URL lives
  until unload.
- **19** the `"queue"` event type (`protocol.ts`) and the `on_stage` hook
  (`processing.ts`, `worker.ts`) are removed, but the unused Gherkin step
  definitions remain.

**Not fixed** (3)

- **8** the cache name in `build.mjs` is a hash of the file *list*, not the file
  *contents*: edit a file and rebuild, and the path list — hence the name — is
  unchanged, so `activate` never evicts the stale copy. The fix as written does
  not version the cache.
- **12** `service.ts` `add_audio` still splits the atomic one-step update into
  three awaits.
- **13** `processing.ts` `#progress` still defers lost-owner detection
  (`void ...update(...).catch(...)`); Python renews synchronously and raises
  `_Abandon` immediately.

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
- All four suites green before the branch is called done: `./t.sh` (442),
  `./e2e.sh` (18), `cd web && npm test` (240), `./web/e2e.sh` (6), plus
  `npm run typecheck`.
- The `web-tests` CI job is seen to run on the branch.
- Findings 3, 10, 11 verified against the review's recorded divergence cases;
  the divergence table in `web-edition-impl-review.md` is the reference.
- Not verified: real models on real audio (the open step 19 of
  `web-edition.md`); the CI job's runtime on GitHub's runners.