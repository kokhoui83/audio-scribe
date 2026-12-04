# Getting started

## Prerequisites

- Docker with Docker Compose v2
- About 5 GB of disk for images and models
- For speaker identification: a free Hugging Face account

## 1. Configure

```sh
cp .env.example .env
```

Get the token for the speaker model (needed once, for the download):

1. Sign in at <https://huggingface.co>.
2. Open <https://hf.co/pyannote/speaker-diarization-community-1> and accept
   the conditions.
3. Create a token of type *Read* at <https://hf.co/settings/tokens>.
4. Put it in `.env`: `HF_TOKEN=hf_...`

No account? Set `DIARIZE=false`; transcripts then have no speaker labels.

## 2. Start

```sh
docker compose up -d --build
```

On a Mac this works too, but on the CPU only; to use the Mac's GPU, start
with `./scripts/mac.sh up` instead, as described in [Metal](metal.md).

The first build downloads PyTorch (several minutes). On first start the worker
downloads the Whisper model (about 1.6 GB for the default `large-v3-turbo`)
and the speaker model. Follow along with:

```sh
docker compose logs -f worker
```

## 3. Transcribe

- **Folder:** copy files into `data/inbox/`. Sub-folders are fine and are
  mirrored in the output.
- **Browser:** open <http://localhost:8090> and drop files on the page. You
  can set the language and the number of speakers per upload.

A file is picked up once it has stopped changing for 5 seconds.

## 4. Collect

| Folder | Content |
| --- | --- |
| `data/output/` | `name.md` (and other formats if configured) |
| `data/archive/` | The original, after success |
| `data/failed/` | The original and `name.error.txt`, after final failure |

In the web page, **View** shows the transcript under the tape label of the
job (name, length, language, number of speakers). Every turn is marked with the
time it starts and the speaker, in the speaker's colour. The speaker fields
let you name the speakers (the files on disk are updated), and the keys at the
top download any format.

### The tape library

Every job is a tape in the *Tape library*. Its label carries the name, size,
language and number of speakers (language and speakers are known once the job
is done); the state, progress, length, time and, for a failed job, the reason
are beside it. A job that waits says its place: *Next in line*, or how many
jobs are ahead of it.

Tapes are kept under tabs by the day they were added: **Today**,
**Yesterday**, **Last week** (2 to 7 days ago), **Last month** (8 to 30 days
ago) and **Older**. A lamp on a tab means that a job in it is being processed.
The chips *All*, *Active*, *Done* and *Failed* narrow the tab (a cancelled job
counts as failed). The page shows the 500 newest jobs.

### Archive and delete

The box button on a tape (for a done, failed or cancelled job) puts it in the
**Archive**, the last tab, without asking: the tape leaves the list but its
audio and transcripts stay on disk. A tape that waits or is being processed
has no such button; cancel it first. In the Archive tab (all archived tapes,
whatever their age, and the space they take) **Restore** puts a tape back, and
the red bin **deletes it permanently**: after a question that names the audio
and the transcripts that will be erased, and that this cannot be undone, the
job, its audio and its transcripts are removed from the disk.

(The page's Archive is not the folder `data/archive/`, which holds the
originals of all transcribed files.)

## 5. Stop

```sh
docker compose stop      # a running job goes back to the queue
docker compose down      # also removes the containers; data and models are kept
```

## Tips for better results

- If you know how many people speak, say so (web page field, or
  `num_speakers` in the API): it makes speaker identification more accurate.
- Set `DEFAULT_LANGUAGE` if all your recordings are in one language.
- On CPU, `WHISPER_MODEL=small` is several times faster than the default at
  some cost in accuracy.
