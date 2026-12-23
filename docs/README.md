# Documentation

**Understand the system**

- [Requirements](requirements.md) — what it must do
- [Architecture](architecture.md) — how it is structured and why
- [Design](design.md) — how the important mechanisms work; for the browser edition, [its own design](design/web-edition.md)

**Use it**

- [Getting started](how-to/getting-started.md)
- [Record a meeting](how-to/recording.md)
- [Use the HTTP API](how-to/api.md)
- [Run the whole system in the browser (web edition)](how-to/web-edition.md) — static hosting or the optional Docker Compose web profile

**Run and operate it**

- [Configuration](how-to/configuration.md)
- [Run on an NVIDIA GPU](how-to/gpu.md)
- [Run on an AMD or Intel GPU (Vulkan)](how-to/vulkan.md)
- [Run on a Mac GPU (Metal)](how-to/metal.md)
- [Operate and troubleshoot](how-to/operations.md) — including where the logs are

**Change it**

- [Development](how-to/development.md)
- [Rules for contributors and coding agents](../AGENTS.md)
- [To do](todo.md) — open work, such as checks on hardware nobody had at hand

**Plans of larger features** (why, decisions with rejected alternatives, steps, what was verified)

| Plan | Status |
| --- | --- |
| [Logging to files, the console and the browser console](plans/logging.md) | done |
| [Repository refactor, guarded by tests](plans/repository-refactor.md) | phases 0 to 2 done (1.3 waits for the web edition's step 19); phase 3 (browser journeys) done; phase 4 (shared domain cases): rendering and transcript building done, job next; phase 5 open |
| [The web edition](plans/web-edition.md) | in implementation; step 19 (real-model verification) open |
| [The web edition's review fixes](plans/web-edition-fixes.md) | done |
| [Archive and delete](plans/archive.md) | done |
| [The deck controls](plans/deck-controls.md) | done |
| [The job library](plans/job-library.md) | done |
| [The recording deck](plans/recording-deck.md) | done |
| [End-to-end tests](plans/e2e-tests.md) | done |
| [Web page usability](plans/web-page-usability.md) | done |
| [Audio source](plans/audio-source.md) | done |
| [Live recording](plans/live-recording.md) | done |

Each plan opens with a `Status:` line; keep this table in step with it.
