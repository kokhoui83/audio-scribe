# Plan: archive a job, and delete it for good

Status: done (branch `feature/recording-deck`). Checked in headless Chromium
against a mock-up; not tried on a long real history or a PostgreSQL database
that already holds jobs from before this change (the column is added on start,
see Risks).

## Why

The bin button on a tape only forgot the job: the transcripts in `output/` and
the original in `archive/` stayed on disk, with nothing in the page to find or
remove them. It behaved like an archive, and there was no way to really delete.

## Scope

In: FR-65 (archive, list the archive, restore) and FR-66 (delete for good, with
the audio and the transcripts); the archive as a tab of the tape library.

Out: deleting several tapes at once; emptying the archive; deleting
automatically after some time; an undo after a permanent delete.

## Decisions

**1. The bin becomes an archive button, and permanent delete lives in the
archive.** The user asked for it: archiving is harmless, so it is one press;
the destructive action is one step further away and asks first. Considered and
rejected: one bin with a choice in a dialog (a destructive choice next to a
harmless one); two buttons on every tape (a fourth place on every row).

**2. Archived is a flag, not a status.** `archived_at` on the job, set by
`Job.archive` and cleared by `Job.restore`. A status would have lost whether the
job was done or failed, which the archive still shows. Only a job that has
ended can be archived, so a worker never loses a file in use; an archived job
cannot be retried until it is restored.

**3. `DELETE /api/jobs/{id}` now deletes for good.** It used to forget the
job. Keeping both meanings behind a parameter would have kept a way to leave
orphan files behind that nothing in the page can find. The recorder's clean-up
of an empty recording uses the same call, which is right: it has no files.

**4. The repository keeps the two lists apart.** `list(archived=False)` and
`counts()` leave archived jobs out, so the queue, the health report and the
tabs by day need no change; `list(archived=True)` returns only them.

**5. Erasing is a `FileStore` operation.** `erase(job)` removes the audio at the
job's stored path, the failure note, the transcripts in `job.outputs` and the
folders left empty (never the main folders), ignores what is already gone and
never leaves the data folder.

**6. The question is a dialog of the page's own**, not the browser's
`confirm`, so that it can list what is erased and match the deck.

## Steps

1. Requirements FR-65, FR-66; scenarios in `management.feature`, `web_page.feature`
   and the end-to-end feature.
2. `Job.archive`, `restore`, the guard in `retry`; repository `list`, `counts`;
   `FileStore.erase`; `JobService.archive`, `restore`, `delete`; endpoints.
3. The page: archive button, Archive tab, restore, `erase.js`.
4. Documentation.

## Risks

- A PostgreSQL database that holds jobs gets the column on start
  (`ADD COLUMN IF NOT EXISTS`); existing jobs are not archived.
- Callers of `DELETE /api/jobs/{id}` that relied on the files staying now lose
  them. This is announced in `docs/how-to/api.md`.
- The page's Archive and `data/archive/` share a name and are different
  things; the documentation says so.

## Verification

`./t.sh`: 440 passed. `./e2e.sh`: 17 passed (archive, restore, delete for good
with the answer no and yes, the keyboard focus on the archive button). Not
verified: Firefox and Safari, a screen reader reading the dialog, a database
upgraded from an earlier version.
