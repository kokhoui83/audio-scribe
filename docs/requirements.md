# Requirements

Audio Scribe turns audio recordings into text transcripts that say who spoke
when. It runs unattended on one machine with Docker Compose.

Each requirement has an ID. The executable specifications in
[`tests/features/`](../tests/features) are tagged with the IDs they verify.

## 1. Stakeholders and context

| Who | Needs |
| --- | --- |
| Operator | Start the system with one command, drop files in a folder, get transcripts back. |
| Occasional user | Upload a file in a browser, or record a meeting there, and read and download the transcript. |
| Integrator | Submit files and fetch results from scripts over HTTP. |

Out of scope: identifying speakers while a recording is still going on,
user accounts and authentication, summarisation or any other language-model
post-processing, speaker recognition across files (a "Speaker 1" in one file
is unrelated to "Speaker 1" in another).

## 2. Functional requirements

### Intake

| ID | Requirement |
| --- | --- |
| FR-01 | The system watches an inbox folder, including sub-folders, and queues every new audio file it finds. |
| FR-02 | A file is only queued once it has stopped changing for a configurable time, so a file that is still being copied is never processed half-written. |
| FR-03 | Files that are not audio (by extension), hidden files and temporary download files are left untouched. |
| FR-04 | Popular audio formats are accepted (mp3, wav, m4a, aac, flac, ogg, opus, wma, aiff, amr, …), as are video containers (mp4, mkv, mov, webm, …), of which the audio track is used. |
| FR-05 | A file can also be submitted through the HTTP API or the web page, with per-file options: language, whether to identify speakers, and the expected number of speakers. |

### Transcription

| ID | Requirement |
| --- | --- |
| FR-10 | Speech is converted to text with timestamps. The spoken language is detected automatically unless one is given. |
| FR-11 | For conversations, each stretch of speech is attributed to a distinct speaker, labelled "Speaker 1", "Speaker 2", … in order of first appearance. |
| FR-12 | Speaker identification can be turned off globally or per file; the transcript then has no speaker labels. |
| FR-13 | Speech-to-text and speaker identification use dedicated local speech models. No large language model is used, and no audio or text leaves the machine. |
| FR-14 | A recording without speech produces an empty transcript, not a failure. |

### Live recording

| ID | Requirement |
| --- | --- |
| FR-50 | A recording can be made in the web page (see FR-59 for what it records) or sent through the HTTP API piece by piece; the audio is stored on the server as it arrives. |
| FR-51 | Speech-to-text starts while the recording is still going on, so that when it ends only the remainder is left to transcribe. |
| FR-52 | Text is kept only once it is settled: the newest seconds are transcribed again when more audio has arrived, and a piece ends where the recogniser ends a sentence, so no sentence is cut in two. |
| FR-53 | When the recording ends, speakers are identified over the whole recording, and the result is a job and a transcript like those of any file: all formats, archived original, speaker names, re-run. |
| FR-54 | The text transcribed so far can be read while the recording is going on. |
| FR-55 | Each piece of audio is stored exactly once and in order: a piece that is sent twice changes nothing, a piece that would leave a gap is refused. |
| FR-56 | A recording that receives no audio for a configurable time (a closed browser, a lost connection) is ended automatically and transcribed with what arrived. |
| FR-57 | A recording in progress does not occupy a worker: other jobs are processed in between. What has been transcribed survives a restart or crash of the worker. |
| FR-58 | A recording that has ended or was cancelled accepts no more audio; one that ends without any audio leaves no job, transcript or file behind; it is not reported as recording once it has failed or been cancelled. |
| FR-82 | When the user cancels a recording while it is being made, the page stops recording and says that the recording was cancelled; it reports no failure and offers no copy to save and upload, because the user chose to end it. |
| FR-59 | The web page lets the user choose what to record: a microphone or other input device (including a virtual loopback device), the audio of a shared browser tab or screen (such as a video call), or that audio together with the microphone. A source without any audio is reported instead of being recorded silently. The option to also record the microphone is always shown, and locked on while the microphone is the only source, so that the controls do not move. |
| FR-60 | While recording, the web page shows for every input that is being recorded (the microphone, the shared audio) whether sound is arriving: a level meter, a moving waveform and a word (receiving, quiet, waiting, no signal, too loud). An input that has been silent for 5 seconds or that distorts is reported on the page, in words, without stopping the recording. |
| FR-61 | The job list is divided by when each job was added into tabs: today, yesterday, last week (2 to 7 days ago), last month (8 to 30 days ago) and older. Every tab shows how many jobs it holds and whether one of them is being processed; the jobs of a tab can be narrowed to active, done or failed ones; the number of transcripts and the hours of audio shown are stated. |
| FR-62 | A job that waits for a worker says its place in the queue: next in line, or how many jobs are ahead of it. A recording that is still going on holds no place, because it does not occupy a worker (FR-57). |
| FR-63 | Each job is shown as a tape that carries its name, size, language and number of speakers (until they are known it says so). Its state, progress, length, time, reason for failing and queue place are shown beside the tape, and its actions are always in the same places. |
| FR-64 | The chosen input can be tested without recording: the page shows the same strips as during a recording, sends nothing to the server, and a key switches the test on and off. Pressing Record during a test records from the input that is already open, without asking for the source again. |
| FR-65 | A finished, failed or cancelled job can be archived: it leaves the list of jobs and is no longer counted, but its audio and transcripts stay where they are. All archived jobs are listed together, whatever their age, and each can be put back. An archived job cannot be run again until it has been put back. |
| FR-66 | An archived job can be deleted permanently: its audio, its transcripts and its record are all removed. The web page first says what will be erased and that it cannot be undone. |
| FR-67 | The web page has an icon of its own, a tape reel, for the browser tab and bookmarks. |
| FR-68 | A transcript is shown under the tape label of its job (name, length, language, number of speakers), with the speakers named in their own colours and every turn marked with the time at which it starts. |
| FR-69 | When a share has no audio (a browser that cannot share the audio of a tab, such as Firefox or Safari, or *Share audio* not ticked), the page says so next to the Record and Test keys, and says what to do instead: use Chrome or Edge, or a loopback device. |

### Output

| ID | Requirement |
| --- | --- |
| FR-20 | For every finished file a transcript is written to the output folder, mirroring the sub-folder the file was dropped in. |
| FR-21 | Supported formats are Markdown, plain text, JSON (with word timings), SRT and WebVTT. Markdown is the default; the set of formats written is configurable. |
| FR-83 | The JSON transcript writes a whole number without a fraction (`1`, not `1.0`), as JavaScript and canonical JSON do, so both editions write the same file for the same transcript. |
| FR-84 | The length limits of a paragraph (500 characters) and of a subtitle cue (84 characters) count characters, the same in both editions: an emoji or another character outside the Basic Multilingual Plane counts as one. |
| FR-22 | Any supported format can be fetched for any finished job through the API, regardless of which formats were written to disk. |
| FR-23 | A transcript never overwrites the transcript of a different file with the same name. |
| FR-24 | After success the original file is moved to an archive folder (or deleted, if so configured). |
| FR-25 | Speakers can be given real names after the fact; the names appear in every format and the files on disk are updated. |

### Queue and robustness

| ID | Requirement |
| --- | --- |
| FR-30 | Work is managed as jobs in a durable queue. Queued and finished jobs survive a restart of any or all containers. |
| FR-31 | A job is processed by exactly one worker at a time, also when several workers run. |
| FR-32 | A job that fails for a transient reason is retried automatically with increasing delay, up to a configurable number of attempts. |
| FR-33 | A file that cannot be decoded as audio fails immediately, without retries. |
| FR-34 | If a worker dies or hangs while processing, its job is detected and returned to the queue; a job that repeatedly kills its worker is failed once its attempts are used up. |
| FR-35 | When a job fails for good, the original is moved to a failed folder together with a text file explaining why. |
| FR-36 | Stopping a worker gracefully returns its job to the queue without using up an attempt. |
| FR-37 | A file that was taken from the inbox but never registered as a job (crash in between) is put back in the inbox on the next start. |
| FR-38 | A worker whose models cannot be loaded (for example a missing Hugging Face token) takes no jobs, reports the reason, and keeps trying; queued jobs wait instead of failing. |

### Operation

| ID | Requirement |
| --- | --- |
| FR-40 | Jobs can be listed with status, stage and progress; a failed, cancelled or finished job can be re-run; a queued or running job can be cancelled; a job can be deleted for good, with its audio and its transcripts (FR-66). |
| FR-41 | A web page shows the queue and worker state, accepts uploads and recordings, and shows and downloads transcripts. |
| FR-42 | A health endpoint reports whether the database is reachable, the number of jobs per status, and the state of every worker. |
| FR-43 | The web page keeps itself up to date without getting in the user's way: a refresh replaces only the jobs that changed, a button the user has focused keeps its focus, and nothing is fetched while the page is hidden. |
| FR-44 | The web page reports a problem on the page itself, in a place that is announced to screen readers and can be dismissed, instead of in a pop-up; a server that cannot be reached is reported as such. Only deleting a job asks for confirmation in a dialog. |

## 3. Quality requirements

| ID | Requirement |
| --- | --- |
| QR-01 | **Deployment:** the whole system starts with `docker compose up`; the only prerequisite is Docker (plus the NVIDIA Container Toolkit for CUDA). The one exception is Apple Metal, which containers cannot reach: there the worker runs on the host (QR-09). |
| QR-02 | **Hardware:** runs on CPU only by default; a GPU is enabled by configuration, without code changes: NVIDIA (CUDA) and AMD/Intel (Vulkan) with a compose override file, Apple (Metal) with a host worker. |
| QR-08 | **No silent slow-down:** a worker configured for a GPU that it cannot use reports this and takes no jobs, rather than computing on the CPU. |
| QR-09 | **One command on a Mac:** with Docker Desktop and Homebrew present, a single command installs whatever else the host worker needs, starts the containers and runs the worker in the background; a second command stops everything. |
| QR-03 | **Privacy:** after the one-time model download the system works with no network access. |
| QR-04 | **Security:** the web page and API are reachable from the local machine only, unless the operator opts in to exposing them. |
| QR-05 | **Maintainability:** business rules do not depend on frameworks, the database or the speech models; these sit behind interfaces and can be replaced. |
| QR-06 | **Testability:** all behaviour above is covered by automated tests that run without downloading any model. The main journeys through the web page are also run in a real browser against the real API (`./e2e.sh`). |
| QR-07 | **Observability:** the API, the watcher and every worker log to standard output and to their own file in the data folder's `logs/` (`api.log`, `watcher.log`, `worker-<worker id>.log`), rotated at 10 MB with 5 old files kept; a log file that cannot be written does not stop the component. Failures are visible in the web page and on disk. |
| QR-14 | **Browser console:** the page, in both editions, writes to the browser console every error (a failed call, a microphone, recorder or engine failure), a warning when the connection is lost and a line when it is back, and one line per key event: a file submitted, a recording started and stopped, a job finished or failed, the worker or engine ready or failing. Each line starts with `scribe:`. It writes nothing else: no line for the regular refresh, no transcript text. |
| QR-10 | **Accessibility:** the web page can be used with a keyboard and a screen reader. Banners and the recording state are announced when they change; every button and column says what it is for, including which file a button in the job list acts on; text, buttons and speaker names have a contrast of at least 4.5:1 in the light and the dark theme. |

## 4. Constraints

- Speaker identification uses the `pyannote` community model, which needs a
  free Hugging Face token once, to download it.
- Accuracy and speed are those of the chosen Whisper model and the hardware.
- Transcribing while recording only helps where speech-to-text is faster than
  real time, and it does not shorten speaker identification, which on a CPU
  is the larger part of the work.
- A browser only gives access to the microphone on `localhost` or over HTTPS.

## 5. Web edition

The web edition runs the same pipeline entirely in the browser: the same page,
the same rules, and needs no application server, database or worker. It is a
reduced edition: no inbox watching (FR-01 to FR-03), no HTTP API, and no
multi-worker durability. It can be delivered by any static host, including an
optional Docker container; audio processing remains in the browser. The
requirements below refer to the server ones for the values they share (the
formats of FR-21, the speaker labels of FR-11, the queue rules of FR-30 ff.).
The executable specifications are in
[`web/tests/features/`](../web/tests/features).

### Functional requirements

| ID | Requirement |
| --- | --- |
| FR-70 | The web edition processes audio entirely in the browser and can be delivered as static files without an application server, database or worker. |
| FR-71 | Audio files can be taken in through the page (chosen or dropped, folders included) and are transcribed on the device. |
| FR-72 | Speech-to-text uses a local Whisper model (small, the spike's settled choice); the precision is selectable, with the download size shown; the choice is remembered per device. |
| FR-73 | Speaker identification uses the same pyannote community-1 pipeline as the server, in the browser; it can be turned off globally or per job. |
| FR-74 | A recording made in the page is transcribed while it goes on, and the text so far can be read. |
| FR-75 | Jobs, transcripts, drafts and speaker names persist in the browser and survive a reload of the page. |
| FR-76 | After a reload, a job that was processing returns to the queue without using an attempt; a recording that receives no more audio is finished by the idle rule. |
| FR-77 | A transcript can be downloaded in every supported format; a kept original can be downloaded. |
| FR-78 | A finished, failed or cancelled job can be re-run, archived, restored and deleted for good, as on the server. |
| FR-79 | A model that cannot be loaded takes no jobs and reports the reason and what to do, as on the server. |
| FR-80 | After the one-time model download, the web edition works without network access. |
| FR-81 | The optional Compose web profile keeps its diarization and VAD artifacts in a persistent volume, downloads missing pinned files, and refuses to serve incomplete or checksum-invalid files. |

### Quality requirements

| ID | Requirement |
| --- | --- |
| QR-11 | The compute mode (GPU-accelerated or CPU) is shown on the page, not discovered from the speed. |
| QR-12 | Nothing — audio, text or results — leaves the device, not even to localhost. |
| QR-13 | One page, one user: there is no multi-worker queue; the "worker state" is the local engine's state. |
