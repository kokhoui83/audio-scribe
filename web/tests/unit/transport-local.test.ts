// The local transport, end to end in node: the page-side proxy (engine/
// transport-local.ts) posting requests to a channel shim wired to the real
// Engine, with the fakes for the speech models (QR-06). This proves the
// operation names, the id matching and the error propagation agree on both
// sides of the seam; the browser halves (the real Worker, OPFS, the models)
// are the e2e journeys' work (plan, step 17).

import { test, describe, after, mock } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { Engine } from "../../src/engine/engine.ts";
import { InMemoryFileStore } from "../../src/adapters/memory.ts";
import { FakeDecoder, FakeDiarizer, FakeRecognizer, recording } from "../../src/application/fakes.ts";
import { JobStatus, RecordingPolicy } from "../../src/domain/job.ts";
import {
  archive,
  cancel,
  draft,
  erase,
  finish,
  get,
  health,
  list,
  piece,
  restore,
  retry,
  setSpeakers,
  startRecording,
  transcript,
  transcriptUrl,
  upload,
  use_worker,
  engine_options,
} from "../../src/engine/transport-local.ts";

const running: Engine[] = [];
let db_names = 0;

after(() => {
  for (const engine of running) engine.stop();
  use_worker(null);
});

// The channel shim: a stand-in for the Worker that transport-local talks to.
// It routes each request to the engine and delivers the answer as a message
// event, exactly as the worker would.
const make_channel = (engine: Engine) => {
  const listeners: Array<(event: { data: unknown }) => void> = [];
  return {
    addEventListener: (_type: string, fn: (event: { data: unknown }) => void) => {
      listeners.push(fn);
    },
    removeEventListener: (_type: string, fn: (event: { data: unknown }) => void) => {
      const at = listeners.indexOf(fn);
      if (at >= 0) listeners.splice(at, 1);
    },
    postMessage: (request: unknown) => {
      void engine.handle(request as never).then((response) => {
        for (const fn of listeners) fn({ data: response });
      });
    },
  };
};

// The fake decoder reads the recording's content from the in-memory file store.
const files_read = async (files: InMemoryFileStore, stored_path: string): Promise<string> =>
  new TextDecoder().decode(await files.read(stored_path));

const make_engine = async (overrides: Record<string, unknown> = {}) => {
  const files = new InMemoryFileStore();
  const recognizer = new FakeRecognizer();
  const engine = new Engine(
    {
      model: "fake",
      dtype: "fp32",
      files,
      max_attempts: 3,
      diarize: true,
      tick_ms: 5,
      db_name: `transport-${(db_names += 1)}`,
      engines: () => ({
        decoder: new FakeDecoder((name) => files_read(files, name)),
        recognizer,
        diarizer: new FakeDiarizer(),
        device: "cpu",
        speech_model: "fake",
        speaker_model: "fake",
      }),
      ...overrides,
    },
    () => {},
  );
  running.push(engine);
  await engine.start();
  use_worker(make_channel(engine) as never);
  return { engine, recognizer };
};

const wait_for = async (done: () => Promise<boolean>, timeout_ms = 5000): Promise<void> => {
  const deadline = Date.now() + timeout_ms;
  while (Date.now() < deadline) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timed out waiting");
};

const statuses = async (): Promise<string[]> =>
  ((await list()) as Array<{ status: string }> | undefined)?.map((job) => job.status) ?? [];

describe("the local transport", () => {
  test("the browser's engine options turn the VAD pre-pass on by default", () => {
    // FR-14: whisper hallucinates on silence, so the browser's default must
    // run the VAD pre-pass; a page-set option still wins over the default.
    const g = globalThis as { __SCRIBE_ENGINE_OPTIONS__?: Record<string, unknown> };
    const saved = g.__SCRIBE_ENGINE_OPTIONS__;
    delete g.__SCRIBE_ENGINE_OPTIONS__;
    try {
      assert.equal(engine_options().vad, true);
      assert.equal(engine_options().model, "small");
      g.__SCRIBE_ENGINE_OPTIONS__ = { model: "fake" };
      assert.equal(engine_options().model, "fake");
      assert.equal(engine_options().vad, true);
    } finally {
      if (saved === undefined) delete g.__SCRIBE_ENGINE_OPTIONS__;
      else g.__SCRIBE_ENGINE_OPTIONS__ = saved;
    }
  });

  test("operations refuse while the engine is not running", async () => {
    use_worker(null);
    await assert.rejects(() => health(), /the engine is not running/);
    await assert.rejects(() => list(), /the engine is not running/);
  });

  test("an uploaded file travels to the engine and comes back as a job", async () => {
    await make_engine();
    const job = (await upload(new File([new TextEncoder().encode(recording(["anna", "Hello there."]))], "call.mp3"), {})) as {
      id: string;
      status: string;
    };
    assert.ok(job.id);
    assert.equal(job.status, JobStatus.QUEUED);
    await wait_for(async () => (await statuses()).includes(JobStatus.DONE));
    const fresh = (await get(job.id)) as { status: string };
    assert.equal(fresh.status, JobStatus.DONE);
  });

  test("a recording's pieces, draft and finish travel through the seam", async () => {
    await make_engine({ recording: new RecordingPolicy(30, 120, 1) });
    const started = (await startRecording("standup.webm", {})) as { id: string };
    await piece(
      started.id,
      new Blob([new TextEncoder().encode(recording(["anna", "Good morning Ben."], ["ben", "Morning."]))]),
      0,
    );
    await wait_for(async () => ((await draft(started.id)) as { text: string }).text.includes("Good morning Ben."));
    await finish(started.id);
    await wait_for(async () => (await statuses()).includes(JobStatus.DONE));
  });

  test("a refused piece surfaces as a rejected promise with the engine's words", async () => {
    await make_engine();
    const started = (await startRecording("standup.webm", {})) as { id: string };
    await assert.rejects(() => piece(started.id, new Blob([new TextEncoder().encode("x")]), 100), /audio is missing/);
  });

  test("the transcript is readable in every format, and the download URL is a string", async () => {
    await make_engine();
    const job = (await upload(new File([new TextEncoder().encode(recording(["anna", "Hello there."]))], "call.mp3"), {})) as {
      id: string;
    };
    await wait_for(async () => (await statuses()).includes(JobStatus.DONE));
    for (const format of ["md", "txt", "json", "srt", "vtt"]) {
      const text = (await transcript(job.id, format)) as string;
      assert.ok(text.length > 0, format);
    }
    const url = await transcriptUrl(job.id, "txt");
    assert.equal(typeof url, "string");
    assert.ok(String(url).length > 0);
  });

  test("the management operations reach the engine", async () => {
    await make_engine();
    const job = (await upload(new File([new TextEncoder().encode(recording(["anna", "Hello there."]))], "call.mp3"), {})) as {
      id: string;
    };
    await wait_for(async () => (await statuses()).includes(JobStatus.DONE));
    const renamed = (await setSpeakers(job.id, { SPEAKER_00: "Anna" })) as { speaker_names: Record<string, string> };
    assert.equal(renamed.speaker_names.SPEAKER_00, "Anna");
    await archive(job.id);
    assert.equal(((await list({ archived: true })) as unknown[]).length, 1);
    await restore(job.id);
    assert.equal(((await list()) as unknown[]).length, 1);
    await erase(job.id);
    assert.equal(((await list()) as unknown[]).length, 0);
  });

  test("the page's form-format options arrive at the engine typed", async () => {
    // The page's option fields are form-format strings (camelCase keys), as on
    // the server; the engine boundary parses them the way the server's API does.
    await make_engine();
    const job = (await upload(new File([new TextEncoder().encode(recording(["anna", "Hello there."]))], "call.mp3"), {
      language: "EN",
      numSpeakers: "3",
      diarize: "false",
    })) as { id: string };
    await wait_for(async () => (await statuses()).includes(JobStatus.DONE));
    const fresh = (await get(job.id)) as {
      options: { language: string | null; num_speakers: number | null; diarize: boolean | null };
    };
    assert.equal(fresh.options.language, "en");
    assert.equal(fresh.options.num_speakers, 3);
    assert.equal(fresh.options.diarize, false);
  });

  test("a queued job can be cancelled and retried", async () => {
    // A slow tick keeps the job queued long enough to cancel it; the engine's
    // loop would otherwise process it within milliseconds.
    await make_engine({ tick_ms: 1_000_000 });
    const job = (await upload(new File([new TextEncoder().encode(recording(["anna", "Hello there."]))], "call.mp3"), {})) as {
      id: string;
    };
    assert.equal((await get(job.id) as { status: string }).status, JobStatus.QUEUED);
    await cancel(job.id);
    assert.equal((await get(job.id) as { status: string }).status, JobStatus.CANCELLED);
    // A cancelled job may be retried, which re-queues it.
    await retry(job.id);
    assert.equal((await get(job.id) as { status: string }).status, JobStatus.QUEUED);
  });
});
describe("the engine's unsolicited events", () => {
  test("reach the page as window events", async () => {
    // The progress callback fires during a real model download (verified with
    // the real models, plan step 19); here the seam's half of the contract is
    // pinned: an event from the worker becomes a window CustomEvent the page
    // modules listen for.
    const seen: Array<{ detail: unknown }> = [];
    const g = globalThis as { window?: unknown };
    g.window = { dispatchEvent: (event: unknown) => { seen.push(event as { detail: unknown }); } };
    const listeners: Array<(event: { data: unknown }) => void> = [];
    use_worker({
      addEventListener: (_type: string, fn: (event: { data: unknown }) => void) => {
        listeners.push(fn);
      },
      removeEventListener: () => {},
      postMessage: () => {},
    } as never);
    try {
      for (const fn of listeners) fn({ data: { event: "progress", status: "progress_total", progress: 42 } });
      assert.equal(seen.length, 1);
      assert.deepEqual((seen[0] as { detail: unknown }).detail, {
        event: "progress",
        status: "progress_total",
        progress: 42,
      });
    } finally {
      delete g.window;
      use_worker(null);
    }
  });
});

// A worker that only records what is posted and lets the test raise events, to
// see what the page side does with a worker that never answers.
const silent_worker = () => {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const posted: Array<{ request: { op: string; args: unknown[]; transfer: number[] }; transfer: unknown[] }> = [];
  return {
    posted,
    raise: (type: string, event: unknown) => (listeners.get(type) ?? []).forEach((fn) => fn(event)),
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type: string, fn: (event: unknown) => void) =>
      listeners.set(type, (listeners.get(type) ?? []).filter((other) => other !== fn)),
    postMessage: (request: never, transfer: unknown[]) => posted.push({ request, transfer }),
  };
};

describe("the local transport and a worker that goes wrong", () => {
  test("a worker that dies rejects the calls waiting for it (finding 6)", async () => {
    // The call's own time limit is mocked, so a call that is never rejected
    // fails this test at once instead of holding the process for five minutes.
    mock.timers.enable({ apis: ["setTimeout"] });
    const worker = silent_worker();
    use_worker(worker as never);
    try {
      const waiting = health();
      worker.raise("error", { error: new Error("out of memory") });
      const outcome = await Promise.race([
        waiting.then(() => "was answered", (error: Error) => error.message),
        Promise.resolve().then(() => Promise.resolve()).then(() => Promise.resolve()).then(() => "was still waiting"),
      ]);
      assert.equal(outcome, "out of memory");
    } finally {
      mock.timers.reset();
      use_worker(null);
    }
  });

  test("a worker that never answers is given up on after the call's time limit (finding 6)", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const worker = silent_worker();
    use_worker(worker as never);
    try {
      const waiting = health();
      mock.timers.tick(5 * 60 * 1000);
      await assert.rejects(waiting, /did not answer in time/);
    } finally {
      mock.timers.reset();
      use_worker(null);
    }
  });

  test("the list asks for up to 500 jobs, as the server's transport does (finding 14)", async () => {
    const worker = silent_worker();
    use_worker(worker as never);
    try {
      void list({ archived: true }).catch(() => {});
      assert.deepEqual(worker.posted[0].request.args, [{ archived: true, limit: 500 }]);
    } finally {
      worker.raise("error", {});
      use_worker(null);
    }
  });

  test("an uploaded file's bytes move to the worker instead of being copied (finding 18)", async () => {
    const worker = silent_worker();
    use_worker(worker as never);
    try {
      void upload(new File(["hello"], "a.mp3")).catch(() => {});
      await wait_for(async () => worker.posted.length > 0);
      const { request, transfer } = worker.posted[0];
      assert.deepEqual(request.transfer, [1]);
      assert.equal(transfer.length, 1);
      assert.equal(transfer[0], (request.args[1] as Uint8Array).buffer);
    } finally {
      worker.raise("error", {});
      use_worker(null);
    }
  });

  test("a recorded piece's bytes move to the worker instead of being copied (finding 18)", async () => {
    const worker = silent_worker();
    use_worker(worker as never);
    try {
      void piece("job-1", new Blob(["pcm"]), 0).catch(() => {});
      await wait_for(async () => worker.posted.length > 0);
      const { request, transfer } = worker.posted[0];
      assert.deepEqual(request.transfer, [2]);
      assert.equal(transfer[0], (request.args[2] as Uint8Array).buffer);
    } finally {
      worker.raise("error", {});
      use_worker(null);
    }
  });
});

describe("the download links", () => {
  test("are blob URLs made by the page from the transcript text, not by the worker", async () => {
    // A worker that only answers "transcript": it has no way to make a URL.
    const listeners: Array<(event: { data: unknown }) => void> = [];
    const asked: string[] = [];
    use_worker({
      addEventListener: (_type: string, fn: (event: { data: unknown }) => void) => listeners.push(fn),
      removeEventListener: () => {},
      postMessage: (request: { id: number; op: string }) => {
        asked.push(request.op);
        const answer = request.op === "transcript" ? { id: request.id, ok: true, result: "Grüße, Anna." } : { id: request.id, ok: false, error: "unknown operation" };
        queueMicrotask(() => listeners.forEach((fn) => fn({ data: answer })));
      },
    } as never);
    const made: Blob[] = [];
    const original = URL.createObjectURL;
    URL.createObjectURL = (blob: Blob) => (made.push(blob), original(blob));
    try {
      const urls = [await transcriptUrl("job-1", "txt"), await transcriptUrl("job-1", "md")];
      assert.deepEqual(asked, ["transcript", "transcript"]);
      for (const url of urls) assert.match(url, /^blob:/);
      assert.equal(await made[0].text(), "Grüße, Anna.");
      assert.match(made[0].type, /charset=utf-8/);
    } finally {
      URL.createObjectURL = original;
      use_worker(null);
    }
  });
});
