# Design

How the mechanisms described in the [architecture](architecture.md) work.

## Domain model

- **`Job`** (`domain/job.py`) — one audio file on its way to a transcript.
  Holds status, attempts, the lease (`locked_by`, `heartbeat_at`), `run_after`
  (earliest start, used for retry delays) and the result summary. Every state
  change is a method (`start`, `renew`, `complete`, `fail`, `release`,
  `expire_lease`, `cancel`, `retry`) that either applies the change or raises
  `InvalidTransition` / `NotOwner`.
- **`Draft`** (`domain/draft.py`) — what has been transcribed of a recording
  so far: the words, the second up to which they are settled, the language.
  `Draft.extended` decides which newly recognised words are kept.
- **`Transcript`** (`domain/transcript.py`) — language, duration, speakers and
  a list of `Segment`s (a paragraph by one speaker, made of timed `Word`s).
- **`render`** (`domain/rendering.py`) — a transcript as md, txt, json, srt or
  vtt.

## The queue

### Claiming

```sql
SELECT … FROM jobs
WHERE status = 'queued' AND run_after <= :now
ORDER BY created_at, id
FOR UPDATE SKIP LOCKED
LIMIT 1
```

In the same transaction the row is loaded into a `Job`, `job.start(worker)` is
applied, and it is saved. `SKIP LOCKED` makes concurrent workers pick
different rows without waiting. A contract test starts four threads against
real PostgreSQL and asserts twenty jobs are claimed exactly once each.

### The place in the queue

`JobRepository.waiting_ids()` lists the jobs that wait for a worker in the order
they will be claimed (`created_at, id`, the order of the query above), without
a recording that is still going on, which does not occupy a worker. The API
numbers them from 1 (`queue_position`) and the page says "Next in line" or
"2 jobs ahead of this one". The place is a snapshot: a job that is waiting for
its retry delay keeps its place in the list even though a later job may be
taken first. A contract test checks that the list is in the order in which
`claim_next` hands the jobs out.

### Atomic updates

`JobRepository.update(job_id, mutate)` is the only way state changes:

1. `SELECT … FOR UPDATE` the row,
2. apply `mutate(job)` — a domain method,
3. save, commit.

If `mutate` raises, nothing is saved. Because worker actions check ownership
(`locked_by == worker` and `status == processing`), a worker that lost its job
cannot overwrite the work of the worker that now holds it.

### Leases and crash recovery

| Setting | Default | Meaning |
| --- | --- | --- |
| `HEARTBEAT_SECONDS` | 10 | How often a worker renews its lease |
| `LEASE_SECONDS` | 120 | Silence after which the job is taken back |

The worker renews from two places: the progress callbacks of the models, and
a timer thread (so a long model call that reports nothing still renews). The
watcher's housekeeper lists processing jobs with an old heartbeat and, under
the row lock, re-checks and calls `job.expire_lease`: back to `queued`, or
`failed` when the attempts are used up — which is what stops a file that
crashes the worker every time ("poison pill") from looping forever.

### Retries

`Job.fail(retryable=True)` re-queues with `run_after = now + backoff × 2^(attempt−1)`
(30 s, 60 s, … by default) until `MAX_ATTEMPTS`. Unreadable audio
(`UnreadableAudio` from the decoder) is not retryable and fails at once.

### Stopping and cancelling

- `docker compose stop` sends SIGTERM; the worker sets a flag, the next
  progress callback raises, and the job is **released** (back to `queued`,
  attempt not counted).
- Cancelling or deleting a running job makes the worker's next renewal raise
  `NotOwner`; it abandons the job and writes nothing.

### A worker that cannot start

If the models cannot be loaded (typically: no `HF_TOKEN`), the worker records
the reason in the `workers` table, claims nothing, and tries again every
minute. Jobs stay queued; the web page shows the reason.

## File handling

```mermaid
sequenceDiagram
    participant I as inbox/
    participant W as .work/<id>/
    participant Q as jobs table
    participant O as output/
    participant A as archive/
    Note over I: file unchanged for STABLE_SECONDS
    I->>W: 1. atomic rename
    W->>Q: 2. insert job (queued)
    Q->>Q: 3. worker claims, transcribes
    Q->>O: 4. write transcripts (temp file + rename)
    O->>Q: 5. mark done, store transcript
    W->>A: 6. move original
```

What a crash at each point leaves behind, and how it heals:

| Crash after | State | Recovery |
| --- | --- | --- |
| 1 | File in `.work`, no job | On start the watcher returns files without a job to the inbox |
| 2–4 | Job `processing`, file in `.work` | Lease expires, job is re-queued; transcripts are overwritten on the re-run |
| 5 | Job `done`, original still in `.work` | Harmless: transcript exists; re-run still possible |

The job is recorded as done *before* the original is moved, so no ordering of
failures can lose the audio.

Other rules:

- A transcript never overwrites another job's file: on a name clash the job
  id is appended (`call-1a2b3c4d.md`). Re-running a job overwrites its own.
- File names from uploads are reduced to their base name; sub-folder names are
  cleaned of `..`, so nothing is written outside the data folder.
- Files created by the containers are given the owner of the data folder, so
  they are not root-owned on the host.

## From audio to transcript

1. **Decode** — ffmpeg converts the first audio track to 16 kHz mono float
   samples. This is why every format ffmpeg knows is supported.
2. **Recognise** — faster-whisper with voice-activity detection and word
   timestamps. The language is detected from the audio unless given. On a GPU
   the batched pipeline is used. With `DEVICE=vulkan` or `metal` the
   whisper.cpp program does this step instead: the samples are handed over
   as a WAV file, progress is read from its log, and its sub-word tokens are
   joined into words. Its marker for silence (`[BLANK_AUDIO]`) is dropped.
3. **Diarize** — pyannote returns speaker turns (`start`, `end`, `label`). The
   *exclusive* output (no overlapping turns) is used when available. An
   expected number of speakers can be passed as a hint.
4. **Attribute** (`domain/transcript.py`) — each word goes to the speaker whose
   turns overlap it the most; a word in a gap takes the nearest turn. Labels
   are renamed "Speaker 1…N" in order of first appearance.
5. **Paragraphs** — consecutive words of one speaker form a segment; a
   monologue is additionally split at a sentence boundary after a pause of
   1.5 s or about 500 characters.
6. **Render** — one document per configured format; subtitle cues are cut at
   84 characters / 7 seconds and never span two speakers.

## Live recording

```mermaid
sequenceDiagram
    participant P as web page
    participant A as api
    participant F as .work/<id>/file
    participant Q as jobs table
    participant W as worker
    P->>A: POST /api/recordings
    A->>Q: job (queued, audio_complete = false)
    loop every 5 s while recording
        P->>A: piece of audio + byte offset
        A->>F: write at offset
    end
    loop every RECORDING_PASS_SECONDS
        W->>Q: claim
        W->>F: decode from draft.position
        W->>W: recognise, keep settled words
        W->>Q: save draft, pause (back to queued)
    end
    P->>A: POST …/finish
    A->>Q: audio_complete = true, runnable now
    W->>Q: claim
    W->>W: recognise the rest, identify speakers on all audio
    W->>Q: done, as for any file
```

### Storing the audio

The browser's `MediaRecorder` produces one continuous file (WebM/Opus in
Chrome and Firefox) in pieces. The server appends them to one file in the
job's staging folder. Each piece comes with the byte offset it belongs at,
and is written *at* that offset under the job's row lock:

- sent twice (a retry after a lost answer): the same bytes land on the same
  place, nothing changes;
- sent too early (a piece before it is missing): refused with `409` and the
  offset the server expects.

A file in this state has no index and may end in the middle of a packet.
ffmpeg decodes it up to the last complete packet, which an integration test
checks with files cut off at arbitrary bytes.

### A pass

1. Load the draft; decode the file from `draft.position` to its current end
   (`AudioDecoder.decode(path, start)`).
2. Recognise that audio. After the first pass the language found then is
   passed in, so it cannot flip between passes.
3. `Draft.extended` keeps the words up to the last boundary between two
   recogniser segments (roughly sentences) that lies at least five seconds
   before the end of the audio, and moves `position` into the pause after
   them. Everything later is recognised again in the next pass, with more
   context. Speech that runs for a minute without a segment boundary is cut
   between two words instead.
4. Save the draft and `pause` the job: back to `queued`, runnable in
   `RECORDING_PASS_SECONDS`, attempt not counted.

A pass that finds the file not decodable yet (only part of the header has
arrived) just pauses. Once the recording has ended, the same condition fails
the job like any unreadable file.

### The end

`finish` sets `audio_complete` and makes the job runnable at once. The next
pass is the last: nothing is held back, the whole file is decoded once more
for speaker identification, and words and turns are merged by the same
`build_transcript` as for a file. An ordinary file takes this very path with
an empty draft, so there is one pipeline, not two.

If no audio arrives for `RECORDING_IDLE_SECONDS`, the next pass ends the
recording itself. The web page keeps the recording in memory until the server
has confirmed all of it, and offers it as a download if the server refuses a
piece (job deleted or ended) or stays unreachable. When a piece fails, the page
first asks for the job: if the user cancelled it, the page stops recording and
says so, without a failure or a copy to save (FR-82). It asks the job rather
than reading the refusal because the web edition's engine refuses in its own
words, without an HTTP status.

### What a failure leaves behind

| Failure | Result |
| --- | --- |
| Worker crashes during a pass | Lease expires, job re-queued; the next pass resumes from the saved draft. Counts as an attempt, so a recording that crashes every pass is failed in the end. |
| Worker stopped during a pass | Job released; nothing lost but that pass. |
| No worker, or a long queue | Audio keeps being stored. The recording is transcribed later, in fewer and larger passes. |
| Browser closed, connection lost | Recording ended after the idle time and transcribed. |
| Job cancelled while recording | Further pieces are refused; the page stops recording and says the recording was cancelled. |
| Job deleted while recording | Further pieces are refused; the page offers its copy as a download. |

## The web page

The page is plain HTML, one style sheet and ES modules, served by the API from
`scribe/entrypoints/static/`. There is no build step and no framework.

| File | Role |
| --- | --- |
| `index.html` | The markup only. |
| `app.css` | Styles, light and dark theme, one set of colour variables (the `--deck-*` ones do not change with the theme). |
| `deck.css`, `library.css` | The recorder (tape deck) and the cassette slot for files; the job list (tabs, tapes). |
| `js/main.js` | Wires the parts to their elements and starts refreshing. |
| `js/refresh.js` | The refresh loop; parts register a task. |
| `js/status.js`, `js/jobs.js` | Worker state and banners; the rows of the job list (a tape per job). |
| `js/upload.js` | Files chosen or dropped. |
| `js/source.js`, `js/recorder.js` | The audio source picker, which also names the separate inputs; recording and sending pieces. |
| `js/library.js`, `js/periods.js` | The job list as a library: tabs, filters, totals; which tab a date belongs under. |
| `js/inputtest.js` | Trying the input without recording: the Test key. |
| `js/signal.js`, `js/levels.js`, `js/meters.js`, `js/deck.js` | Is sound arriving: the rules; reading a level; the frame loop; drawing the strips. |
| `js/viewer.js` | The transcript dialog and speaker names. |
| `js/problems.js`, `js/dom.js` | Problem messages; small helpers. |

**Refreshing.** Every two seconds, and only while the page is visible, the
page asks for the health report and the job list. A table row is kept as long
as its job (compared as JSON) has not changed; only changed rows are replaced,
and if the replaced row held the keyboard focus, focus goes to the same button
in the new row, or to the first button when that action no longer exists.
Banners are only touched when their text changes, because a live region
announces whatever is put into it.

**Problems** are shown in a region with `role="alert"` and stay until the user
dismisses them; one raised inside the transcript dialog is shown inside it,
since a modal dialog makes the rest of the page inert. The only dialog the page
opens besides the transcript is the question before a job is deleted for good (`erase.js`). A server that cannot be
reached is a banner of its own, separate from a database that cannot be.

**The transcript dialog** (`viewer.js`, `viewer.css`) is dark like the deck in
both themes. The header is the tape label of the job (`format.js` writes the
kind, the length and the number of speakers the way the job list does), the
download formats and Close are keys; every speaker is a channel with a lamp, a
field for the name and one colour (`--deck-speaker-1` to `-8`, checked for
contrast on the dark panel), which is also the edge and the name of the speaker's
turns; every turn carries the time it starts in the red display of the deck.
The colour never carries the meaning alone: the name is always written.

**The icon.** `static/icon.svg` (a cream reel on the dark of the deck) is the icon of the tab and of bookmarks, named by a `<link rel="icon">` in `index.html`; it is a vector, so one file serves every size. Without it browsers ask for `/favicon.ico` and get a 404.

**The archive of jobs.** A job that has ended (done, failed or cancelled) can
be archived: `Job.archive` sets `archived_at`, and nothing else changes, so its
audio and transcripts stay where they are. The repository lists archived jobs
only when asked (`archived=True`) and then only those, and `counts()` leaves
them out, so the list, the health report and the queue never see them. The
page shows them under the *Archive* tab, without the filters, with the size
they take on disk; a job can be restored there or deleted for good.
Deleting for good (`JobService.delete`) removes the record and then asks the
`FileStore` to `erase` the job: the audio at its stored path (in `archive/`,
`failed/` or staging), the failure note, every transcript in `job.outputs` and
the folders that this leaves empty. Only paths inside the data folder are
touched. This is separate from `data/archive/`, which keeps the originals of
all transcribed files. A queued or running job cannot be archived; it is
cancelled first, so that a worker never loses its file.

**The deck.** While recording, `meters.js` reads the level of every input once
per animation frame (an `AnalyserNode` on the stream that is recorded; for a
meeting the shared audio and the microphone are read before they are mixed)
and `signal.js` turns the level and the time into one of `waiting`,
`receiving`, `quiet`, `no-signal` and `too-loud`. `deck.js` draws it: a needle,
a peak bar, a waveform, and a badge with the state in words. An input that
has been silent for 5 seconds or that reached full scale in the last second
changes the title of the deck and puts a sentence in a status region; the
recording is not touched. Frames stop in a background tab, so a gap of more
than a second is skipped instead of counted as silence. Before and after a
recording the strips are dimmed previews of the chosen source.

**Testing the input.** The Test key opens the chosen source and runs the same
meters with the title TESTING, without a job or a recorder. `inputtest.js` takes
what needs a browser (opening, reading a level, releasing) as arguments, so its
rules are tested without one. A recording that starts during a test takes over
the open input (`adopt`), so a shared tab is not asked for twice. Changing the
microphone restarts the test; changing to or from a meeting stops it, because
opening a share needs the user's attention again. Ending the share, leaving the
page and starting a recording all end the test.

**The library.** `library.js` fetches up to 500 jobs, puts each under a tab by
the calendar day it was added (`periods.js`: today; yesterday; 2 to 7, 8 to 30
and more than 30 days ago) and shows the rows of the selected tab that match
the filter (all, active, done, failed; a cancelled job counts as failed). The
newest tab that holds a job is shown until the user opens one; opening a tab
resets the filter. Counts, the lamp on a tab with a job being processed, the
totals and the empty message are updated in place and only when their text
changes, so that keyboard focus and screen readers are left alone. The rows
are still a table: they are laid out as cards, which makes browsers forget that
they are table rows, so the roles are set in the markup. Each row shows a tape
whose label carries what is known about the file (name, size, language,
speakers: "detecting…" until the job is done); state, progress, length, time,
queue place and failure reason are beside it; the actions have three fixed
places. The older tabs are only as complete as the 500 newest jobs.

**Colours** are variables; text and button colours are checked for a contrast
of 4.5:1 in both themes by `tests/acceptance/test_web_page.py`.

**Tests** are in `tests/js` (`node --test`, jsdom, the real `index.html` and the
real modules; only `fetch` is replaced). jsdom is not a browser: it has no
layout, and it reports a page as hidden unless it is told to pretend otherwise.

**Caching.** The page and its files are sent with `Cache-Control: no-cache`, so
an upgraded system is not hidden behind a cached script.

## Logging

Each server process (API, watcher, worker) logs to standard output and to its
own file in `data/logs/` (QR-07). The process first sets up the console, so
that a configuration error is logged, then adds its file once the settings
say where the data folder is (`scribe/entrypoints/logs.py`). uvicorn
configures its own loggers before it calls the API's factory, writing to
standard error; the API takes them over, so its start-up and request lines go
to the console and to `api.log` like every other line.

One file per process, because Python's rotating file handler is not safe
across processes: when one rotates the file, the others go on writing into
the renamed one. Workers can run several at a time, so each writes
`worker-<worker id>.log`. A file that cannot be opened leaves the process
logging to the console: the work matters more than the record of it.

The page writes to the browser console through `static/js/log.js` (QR-14):
`showProblem` logs every problem it shows as an error, `status.js` logs a
banner that appears as a warning and one that goes as resolved, and a worker
that becomes ready. `library.js` logs a job that finishes or fails while the
page is open; it remembers the last status of every job, archived ones
included, so that the jobs already there, a tab opened later and a job put
back from the archive are not logged as news. The web edition's engine runs
in a Web Worker, whose console lines appear in the same console; it logs its
load, its device, a load that fails and an attempt that fails, with the
cause.

## Testing strategy

| Level | Where | What it proves | Needs |
| --- | --- | --- | --- |
| Acceptance (Gherkin) | `tests/features`, steps in `tests/acceptance` | Each requirement, through the real use cases and a real data folder | fake clock, fake speech models, in-memory queue |
| Unit | `tests/unit` | Domain rules, settings, adapter translation logic, the dependency rule; the shared domain cases in `tests/cases`, which the web edition's unit tests run as well | nothing |
| Contract | `tests/contract` | In-memory and PostgreSQL repositories behave identically | PostgreSQL for one of the two runs |
| Web page, served files | `tests/features/web_page.feature` | What can be read from the served markup, style sheet and script: roles and labels, colour contrast, that the mechanisms for refreshing in place and for pausing while hidden are there | nothing |
| Web page, scripts | `tests/js`, started by `tests/integration/test_web_scripts.py` | What the scripts do to the page's real markup in jsdom: rows kept or replaced, keyboard focus, one refresh at a time, banners and problems, the call to the server. The strips of the deck and the rules for sound, with a hand-turned clock and fake levels. Not the recorder or the source picker, which need a real browser | node and jsdom (the `test` image has them) |
| End to end | `tests/features/e2e`, steps in `tests/e2e`, run by `./e2e.sh` | The main journeys of the web page in Chromium: upload with its options, transcript, download, speaker names, a failed job and its reason, retry and re-run, cancel, archive and delete for good, a worker that cannot load its models, a keyboard-only journey, the text so far while recording, a cancelled recording, a meeting with a stubbed tab share, keyboard focus across refreshes, problems, an unreachable server, recording with the default microphone and that its strip hears sound | the `e2e` image (a browser); the real API in a thread, fake models, a fake microphone |
| Integration | `tests/integration` | HTTP API, file-store safety, ffmpeg decoding of real files, the command-line contract with whisper.cpp (against a stand-in program) | ffmpeg |

The speech models are never loaded in tests; they sit behind ports and are
replaced by fakes that turn a small text "recording" into timed words and
speaker turns. The fake queue is trustworthy because it must pass the same
contract tests as the real one.

## Known limitations

- Recording from a shared tab or screen, mixing it with the microphone,
  Firefox, Safari and what a screen reader announces are not covered by the
  automated tests; see the notes at the end of
  [the web page plan](plans/web-page-usability.md) and
  [the end-to-end plan](plans/e2e-tests.md).
- A whole recording is decoded into memory (about 230 MB per hour of audio).
- Live recording: every pass decodes the file from the beginning to reach
  its start position (cheap next to recognition, but it grows with the
  length of the recording); the text can differ slightly from transcribing
  the finished file in one go, because the recogniser sees less context per
  pass; speaker identification is not started early; only WebM/Opus
  recordings are covered by tests.
- Speakers are numbered per file; there is no recognition across files.
- Overlapping speech is attributed to one speaker.
- With whisper.cpp (Vulkan, Metal): word timings are less precise than with
  faster-whisper, there is no voice-activity detection, and the model is
  loaded again for every recording (a few seconds).
- Speaker identification is not accelerated under Vulkan.
- No authentication; the port is bound to localhost by default.
- Schema changes are applied with `CREATE … IF NOT EXISTS`; a schema change to
  an existing column would need a migration tool.
