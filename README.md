# Audio Scribe

Drop an audio file in a folder, get back a transcript that says who spoke
when. Runs entirely on your own machine with Docker Compose.

- **Speech to text** with Whisper (faster-whisper or whisper.cpp), **speaker
  identification** with pyannote. Both are dedicated local speech models; no
  large language model and no cloud service is involved.
- **Any common format**: mp3, wav, m4a, flac, ogg, opus, aac, wma, … and the
  audio track of mp4, mkv, mov, webm.
- **Folder watching**, plus a web page and an HTTP API for uploads.
- **Live recording** in the web page: speech is transcribed while you record,
  so less is left to do when the meeting ends. Level meters and a waveform
  show, for each input, whether sound is arriving, and a **Test** key tries an
  input without recording.
- **A tape library** for your jobs: tabs by day, filters, queue place, and an
  archive from which a job can be restored or deleted for good.
- **Durable job queue** (PostgreSQL): automatic retries, recovery from worker
  crashes, nothing lost on restart.
- **Output** as Markdown (default), plain text, JSON with word timings, SRT
  and WebVTT.
- **CPU by default.** NVIDIA GPUs (CUDA) and AMD/Intel GPUs (Vulkan) with one
  extra compose file; Apple GPUs (Metal) with the worker running on the Mac.

## Quick start

```sh
cp .env.example .env        # then set HF_TOKEN (see below)
docker compose up -d --build
```

1. Speaker identification needs a free Hugging Face token **once**, to
   download the model: accept the conditions at
   <https://hf.co/pyannote/speaker-diarization-community-1>, create a read
   token at <https://hf.co/settings/tokens>, and put it in `.env` as
   `HF_TOKEN=...`. (Or set `DIARIZE=false` to skip speaker labels.)
2. Copy audio files into `data/inbox/`.
3. Transcripts appear in `data/output/`; originals move to `data/archive/`.
4. Watch progress, upload files and read transcripts at
   <http://localhost:8090>.

## Using the web page

Open <http://localhost:8090>. The page is a tape recording deck.

![The recorder: reels, a level meter and waveform for the microphone, and the Record and Test keys](docs/images/recorder.png)

**Record a meeting or a call.** Choose *Microphone* or *Meeting: shared audio*
(a browser tab or screen, with its sound; optionally with your microphone
too). Press **Test** first to see that sound arrives (the meter and the word
*RECEIVING* say so), then **Record**. The text is made while you record;
speakers are identified when you press Stop.

**Transcribe files.** Drop audio or video on *Insert tape*, or copy files
into `data/inbox/`. Language and number of speakers can be set per upload.

![The tape library: tabs by day, filters, and a tape for every job with its state and queue place](docs/images/library.png)

**Follow your jobs in the tape library.** Every job is a tape with its name,
size, language and speakers; beside it are its state, progress and, when it
waits, its place in the queue. Tabs group tapes by *Today*, *Yesterday*,
*Last week*, *Last month* and *Older*; the chips narrow them to active, done
or failed jobs. **View** shows the transcript, lets you name the speakers and
download Markdown, text, JSON, SRT or WebVTT.

![The archive tab: archived tapes with Restore and a permanent delete](docs/images/archive.png)

**Archive and delete.** The box button on a tape files it in the *Archive*
tab; nothing is erased. From there **Restore** puts it back, and the red bin
deletes it permanently, with its audio and transcripts, after a question that
says what will go.

More: [recording in detail](docs/how-to/recording.md),
[getting started](docs/how-to/getting-started.md).

## Other hardware

With an NVIDIA GPU:

```sh
docker compose -f compose.yaml -f compose.gpu.yaml up -d --build
```

On a Mac, to use its GPU (needs Docker Desktop and Homebrew; see
[Metal](docs/how-to/metal.md)):

```sh
./scripts/mac.sh up
```

Other GPUs: [AMD and Intel through Vulkan](docs/how-to/vulkan.md).

## Documentation

| | |
| --- | --- |
| [Requirements](docs/requirements.md) | What the system must do, with IDs the tests trace back to |
| [Architecture](docs/architecture.md) | Containers, layers, the dependency rule, key decisions |
| [Design](docs/design.md) | Queue mechanics, file handling, speaker attribution, test strategy |
| [Getting started](docs/how-to/getting-started.md) | First run, step by step |
| [Configuration](docs/how-to/configuration.md) | Every setting |
| [GPU](docs/how-to/gpu.md) | Running on an NVIDIA GPU |
| [Vulkan](docs/how-to/vulkan.md) | Running on an AMD or Intel GPU |
| [Metal](docs/how-to/metal.md) | Running on a Mac GPU |
| [Recording](docs/how-to/recording.md) | Recording a meeting in the web page: microphone, shared tab or screen, loopback device, OBS, and the deck that shows whether sound arrives |
| [HTTP API](docs/how-to/api.md) | Endpoints with examples |
| [Operations](docs/how-to/operations.md) | Monitoring, log files and the browser console, scaling, backup, troubleshooting |
| [Web edition](docs/how-to/web-edition.md) | Browser-based processing, served as static files or with the optional Docker Compose web profile |
| [Development](docs/how-to/development.md) | Running tests, the TDD workflow, extending the system |
| [AGENTS.md](AGENTS.md) | The rules for changing this repository, for people and coding agents |

## Tests

```sh
./t.sh          # lint + all tests in Docker, including the PostgreSQL contract tests
```

## License

[MIT](LICENSE). The models it downloads have their own licenses: the Whisper models
are MIT, and the pyannote speaker model is CC-BY-4.0.
