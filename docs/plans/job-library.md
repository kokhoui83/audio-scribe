# Plan: the job list as a tape library

Status: done (branch `feature/recording-deck`). Tried in Chromium against a
stand-in server with sample jobs, and in the end-to-end tests; not tried with a
long history of real jobs. See Verification.

## Why

The job list was a table with seven columns. The buttons moved from row to row
(a running job has no View), state was only coloured text, three columns were
empty while a job ran, the date repeated what the recording's name already
said, and nothing helped once the list was long: no grouping, no filter, no
sign of how many jobs were ahead of a queued one. It also did not look like
the recorder above it.

## Scope

In: FR-61 (tabs by period, filters, totals), FR-62 (place in the queue),
FR-63 (a tape per job that carries name, size, language and speakers; state
beside it; actions in fixed places).

Out: search by name; sorting; paging (the page asks for the 500 newest jobs, the
most the API gives); a place in the queue for a job that waits for its retry
delay being worked out from `run_after`; remembering the chosen tab or filter.

## Decisions

**1. Tabs by calendar day, not by 24 hours.** Today, yesterday, 2 to 7 days
ago, 8 to 30 days ago, older. Calendar weeks and months were rejected: on the
first of a month a job from the day before would already be "last month".
Days are counted on the calendar, so a change of the clock cannot move a job.
A job dated in the future (the clocks of server and browser differ) is shown
under today rather than hidden.

**2. Filters work inside a tab; a cancelled job counts as failed.** Both need
the same attention (run again, or remove). Opening another tab resets the filter,
so a tab never looks empty because of a filter set somewhere else.

**3. The tab to show.** The newest tab that holds a job, until the user opens
one. A lamp on a tab with a job being processed keeps a running job from being
out of sight under another tab.

**4. The place in the queue comes from the server.** `JobRepository.waiting_ids()`
returns the waiting jobs in the order `claim_next` takes them (contract test:
the two orders agree), and `JobService.queue_positions()` numbers them. The
page cannot work it out: it may not see all jobs, and the order is a rule of
the queue. A recording that is still going on holds no place, because it does
not occupy a worker (FR-57). Considered and rejected: counting the queued jobs
in the page (wrong with more than the 500 listed jobs, and a second copy of
the order), and a place in the `Job` itself (it changes whenever another job
does).

**5. The rows stay a table.** They are laid out as cards (CSS grid), which makes
browsers drop the table roles, so `role="table"`, `row` and `cell` are in the
markup. The header row is visually hidden. This keeps one row per job, the
focus handling of FR-43 and the screen-reader behaviour of QR-10 as they were.

**6. The tape carries what is known about the file** (name, size, language,
speakers); everything else is beside it. A recording is named by when it was
made ("Recording 4 Dec 15:00") and the file name stays in the tooltip, the
button labels and the transcript's title. The label says "detecting…" until a
job is done and a dash for what a failed job never learned.

**7. The status word is still the status.** The badge contains the status
itself (`done`, `queued`, `processing`) in an element `status-<status>`, so the
end-to-end tests and anyone reading the page see the real status; CSS
uppercases it. The queue place and the percentage are separate.

**8. Delete is an icon**, named "Delete <file>" for assistive technology and in
the tooltip. It still asks before it deletes.

## Steps

1. FR-61 to FR-63 in `docs/requirements.md`; scenarios in
   `management.feature`, `web_page.feature` and `e2e/web_page.feature`.
2. Red: contract tests for `waiting_ids`, API tests for `queue_position`,
   `tests/js/periods.test.mjs`, `library.test.mjs`, `jobs.test.mjs`.
3. Backend: `JobRepository.waiting_ids` (memory, PostgreSQL),
   `JobService.queue_positions`, `queue_position` in the job view.
4. Page: `periods.js`, `library.js`, the rows in `jobs.js`, `library.css`,
   markup, colours (and their contrast test).
5. Documentation: `design.md`, `architecture.md`, `how-to/api.md`,
   `how-to/getting-started.md`.

## Risks

| Risk | Handling |
| --- | --- |
| More than 500 jobs: the oldest are not shown | Stated in the documentation. The API's `limit` is capped at 500; paging is out of scope. |
| `queue_position` costs a query per job request | Only for a job that is queued and not live; the list asks once for all. |
| A job waiting for its retry delay is numbered although a later job is taken first | Documented in `design.md`; the number is a snapshot, not a promise. |
| The recording's friendly name hides the file name people look for on disk | The tooltip and the button labels keep it; the viewer's title is unchanged. |

## Verification

`./t.sh` (contract tests of `waiting_ids` against memory and PostgreSQL; API
and feature scenarios for the place; jsdom tests of the periods, tabs, filters,
totals, rows and focus; markup and contrast checks of the new colours) and
`./e2e.sh` (Chromium: the tab that holds a job, switching tabs, a filter, the
place in the queue, a tape that shows language and speakers).

Looked at in headless Chromium at desktop and phone width against a stand-in
server with sample jobs in all five periods.

Not verified: tabs with a long history of real jobs; the hubs turning and the
lamp blinking (only still frames were looked at); a screen reader on the tab
list and the status regions; Firefox and Safari; the tab strip scrolling on a
real phone.
