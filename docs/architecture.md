# Architecture

## System context

```mermaid
flowchart LR
    operator([Operator]) -- drops files --> inbox[(data/inbox)]
    script([Script]) -- HTTP: uploads,<br/>audio piece by piece --> api
    user([User]) -- browser: uploads,<br/>microphone, meeting or shared-tab recording --> api
    subgraph compose [Docker Compose]
        watcher -- queues jobs --> db[(PostgreSQL<br/>jobs = queue<br/>transcripts, drafts)]
        api -- jobs, status,<br/>text so far --> db
        worker -- claims jobs,<br/>saves drafts --> db
    end
    inbox --> watcher
    watcher -- stages files --> work[(data/.work)]
    api -- stores uploads and<br/>recordings as they arrive --> work
    work -- audio, also while<br/>it is still growing --> worker
    worker -- transcripts --> output[(data/output)]
    worker -- originals --> archive[(data/archive)]
    worker -. one-time model download .-> hf[(Hugging Face)]
```

Audio reaches the system in three ways, and all three end as a job in the
same queue:

| Way in | Arrives | Becomes a job |
| --- | --- | --- |
| File dropped in the inbox | complete | once it has stopped changing |
| File uploaded through the page or API | complete | at once |
| Recording made in the page or sent through the API | piece by piece, over the length of the meeting | at its first second, so it is transcribed while it is recorded |

## Containers

| Service | Image | Role |
| --- | --- | --- |
| `db` | `postgres:17-alpine` | Stores every job. The `jobs` table is also the queue. |
| `watcher` | `audio-scribe-api` | Scans the inbox, queues stable files, reclaims jobs from dead workers, returns orphaned files. |
| `api` | `audio-scribe-api` | HTTP API and web page. Stores uploads, and recordings piece by piece while they are made. |
| `worker` | `audio-scribe-worker` | Loads Whisper and pyannote, processes one job at a time. Between other jobs it makes passes over recordings that are still going on. Can be scaled. |

`api` and `watcher` share a small image without any ML dependency. Only the
worker image carries PyTorch and the models; it is built for CPU or for CUDA
through a build argument. A third variant, `audio-scribe-worker-vulkan`, adds
whisper.cpp built with Vulkan. For Apple Metal the worker runs on the host
(`scripts/host-worker.sh`) against the same database and data folder;
`scripts/mac.sh` starts and stops it together with the containers.

All services mount the same `data/` folder. Models are cached in the `models`
volume, the database in the `db` volume.

## Layers

The code follows the dependency rule of Clean Architecture: source code only
depends on layers further in.

```mermaid
flowchart LR
    E[entrypoints<br/>api · watcher · worker] --> B[bootstrap]
    B --> A[adapters<br/>postgres · filesystem · ffmpeg · whisper · pyannote · memory]
    A --> U[application<br/>use cases + ports]
    U --> D[domain<br/>Job · Transcript · Draft · rendering]
    E --> U
```

| Package | Contains | May import |
| --- | --- | --- |
| `scribe/domain` | `Job` and its state machine, `Transcript` and how it is built from words and speaker turns, `Draft` (the text of a recording so far), output rendering. Pure Python. | standard library |
| `scribe/application` | Use cases and the **ports** they need (`ports.py`): `InboxWatcher` (inbox to queue), `JobService` (uploads, recordings, everything the page and API offer), `JobProcessor` (one job, or one pass over a recording), `Worker`, `Housekeeper`. | domain |
| `scribe/adapters` | One implementation per port: PostgreSQL, local files, ffmpeg, faster-whisper, whisper.cpp, pyannote, plus an in-memory queue. | application, domain, third-party libraries |
| `scribe/bootstrap.py` | Composition root: decides which adapter fills which port. | everything |
| `scribe/entrypoints` | The three processes. Thin: parse input, call a use case, format output. | bootstrap, application, domain |

The rule is enforced by `tests/unit/test_architecture.py`, which fails the
build if, for example, a use case imports FastAPI or an adapter.

### Ports

| Port | Purpose | Adapters |
| --- | --- | --- |
| `JobRepository` | Durable job store and queue (also tells which jobs wait, in the order they will be taken, and keeps archived jobs apart from the list); also holds each transcript and the draft of each recording | `PostgresJobRepository`, `InMemoryJobRepository` |
| `WorkerRegistry` | What workers report about themselves | `PostgresWorkerRegistry`, `InMemoryWorkerRegistry` |
| `FileStore` | Inbox, staging (including recordings as they arrive), output, archive, failed; also erases everything a job has on disk | `LocalFileStore` |
| `AudioDecoder` | Any media file to 16 kHz mono samples, from a given second on | `FfmpegDecoder` |
| `SpeechRecognizer` | Samples to timed words | `WhisperRecognizer` |
| `Diarizer` | Samples to speaker turns | `PyannoteDiarizer` |
| `Clock` | Current time | `SystemClock` |

## Job life cycle

```mermaid
stateDiagram-v2
    [*] --> queued: file stable in inbox / upload /\nrecording started
    queued --> processing: worker claims
    processing --> done: transcript written
    processing --> queued: transient failure (with delay)\nlease expired\nworker stopping
    processing --> queued: pass over a recording finished,\nmore audio expected (short delay)
    processing --> failed: unreadable audio\nout of attempts
    queued --> cancelled: cancel
    processing --> cancelled: cancel
    failed --> queued: retry
    cancelled --> queued: retry
    done --> queued: re-run
    done --> [*]
```

### Recordings

A recording is a job from its first second, so it moves through the states
above while its audio is still arriving. Whether more audio is expected is a
separate fact about the job (`audio_complete`), not a state of the queue:

```mermaid
stateDiagram-v2
    direction LR
    [*] --> receiving: recording started
    receiving --> receiving: piece of audio stored
    receiving --> complete: finished by the user\nno audio for RECORDING_IDLE_SECONDS\nre-run of a cancelled recording
    complete --> [*]
    note right of receiving: audio_complete = false
    note right of complete: audio_complete = true, where every file starts
```

The two combine as follows:

| Audio | What the worker does when it claims the job | The job then goes to |
| --- | --- | --- |
| receiving | One *pass*: transcribes what arrived since the last pass and saves it in the job's draft. | `queued`, runnable again in `RECORDING_PASS_SECONDS`. Not counted as an attempt. |
| complete | Transcribes what the draft does not cover yet (for a file: everything), identifies speakers over all of the audio, writes the transcript. | `done` |

While a recording is receiving, the page shows it as *recording* whatever its
queue state. A job that is cancelled, failed or deleted accepts no more
audio. How a pass decides which words to keep is described in the
[design](design.md#live-recording).

## Data folder

```
data/
  inbox/      drop audio here (sub-folders allowed)
  output/     transcripts, mirroring the inbox sub-folders; a recording
              made in the page is named "Recording <date> <time>"
  archive/    originals that were transcribed, recordings included
  failed/     originals that could not be, each with <name>.error.txt
  logs/       api.log, watcher.log, worker-<id>.log, each rotated at
              10 MB with 5 old files kept
  .work/      internal: <job id>/<file> while queued or processing;
              a recording grows here, piece by piece, until it has ended
```

## The web edition

The same system also runs entirely in the browser, as a static page: the same
domain rules ported to TypeScript (a change to the domain changes the port and
both test suites in the same change), the same page with its transport swapped
for a local one over an engine worker. It needs no application server,
database or worker; any static host can deliver it, including the optional
nginx container. The Compose profile includes a one-shot initializer that
downloads missing pinned diarization/VAD artifacts into a persistent volume;
the nginx service starts only after initialization succeeds and mounts that
volume read-only. Audio processing stays in the browser. It is a reduced
edition — no inbox watching, no HTTP API, no multi-worker durability.

**What the two editions share, and what that means for a change:**

| Shared | How | A change to it |
| --- | --- | --- |
| The page: `scribe/entrypoints/static/` (markup, styles, every module in `js/`) | `web/build.mjs` copies it into `web/dist/` unchanged, with two exceptions: `js/transport.js` is replaced by the local transport over the engine worker (`web/src/engine/transport-local.ts`), and `index.html` gains the web app manifest link and the models' license line. | Changes both editions at once. It needs `./t.sh` and `./e2e.sh` for the server and `npm test` and `./web/e2e.sh` for the web edition. The page must call the server only through `transport.js`; a direct `fetch` of `/api/…` elsewhere would work on the server and break the web edition. `tests/unit/test_page_transport_seam.py` enforces this, and checks that the local transport offers every operation of the server's. |
| The domain rules: `scribe/domain` | Ported by hand, module for module, to `web/src/domain`. Nothing generates or checks one from the other. | Must change the port and both test suites in the same change. |
| The application's ports and use cases | Mirrored in `web/src/application`, reduced to one page and one local engine. | Usually changes both; the web edition leaves out what it does not have (inbox, multi-worker queue). |

So the page code that both editions run lives under the server's
`entrypoints/`, although the web edition is not served by the server. It
stays there because the server serves it as it is, with no build step. The
moves that would change this are weighed in
[plans/repository-refactor.md](plans/repository-refactor.md) (phase 5).

The mechanics are in
[design/web-edition.md](design/web-edition.md); running it is in
[how-to/web-edition.md](how-to/web-edition.md).

## Key decisions

**Dedicated speech models, no LLM.** Whisper is an encoder–decoder speech
recogniser and pyannote a segmentation + speaker-embedding pipeline. Both run
locally; nothing generative post-processes the text.

**PostgreSQL is the queue.** The system needs a durable record of every job
anyway (status, history, transcript). Using the same table as the queue, with
`SELECT … FOR UPDATE SKIP LOCKED`, gives exactly-one-worker-per-job and
crash-safe state changes in a single transaction, with one less service to
run than a broker plus a database. Throughput is bounded by transcription
(seconds to minutes per job), so broker-grade message rates are irrelevant.

**Leases instead of acknowledgements.** A worker must keep renewing its claim.
This covers the failure a broker cannot see: a worker that is alive but hung.

**Polling the inbox instead of file events.** inotify events do not cross
Docker bind mounts on Windows, macOS or network shares. A two-second scan
works everywhere, and the "unchanged for N seconds" rule also solves
half-copied files.

**One data mount.** Inbox, staging, output and archive are on one file system,
so taking a file from the inbox is one atomic rename. It is also what lets
the worker read a recording that the API is still writing.

**A recording is an ordinary job with one extra fact.** It is not a new kind
of job or a new queue state: it is queued like a file, and only carries the
flag that more audio is coming. Everything built for jobs (leases, retries,
cancelling, crash recovery, the page) therefore applies to recordings
without a second code path, and a file is simply a job whose audio was
complete from the start.

**Two Whisper engines behind one port.** faster-whisper is the default: it
is the fastest on CPU and CUDA and has the most precise word timings, but it
supports nothing else. whisper.cpp covers Vulkan and Metal. `DEVICE` selects
the engine; both implement `SpeechRecognizer`, so nothing above the adapters
knows which one runs. whisper.cpp is run as a program per recording, like
ffmpeg, rather than linked in: a GPU driver crash then costs one attempt of
one job instead of the worker.

**A recording is transcribed in passes, not by a worker that waits.** The
worker takes the job, transcribes what has arrived, saves that, and puts the
job back in the queue for half a minute. The alternative, one worker holding
the job for the whole meeting, would block the queue for hours while idle
five sixths of the time. With passes other files run in between, a crash
loses one pass at most, and leases, retries and cancelling work as for any
job. The decision record is in [plans/live-recording.md](plans/live-recording.md).

**pyannote for diarization.** Best open accuracy; the price is a one-time
Hugging Face token. The `Diarizer` port keeps this replaceable.

**Rules in the domain, not in SQL.** The PostgreSQL adapter only locks, loads
and saves rows. Whether a failed job is retried or given up is decided by
`Job.fail`, which is unit-tested without a database.
