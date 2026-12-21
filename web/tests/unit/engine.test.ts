// The engine worker's job loop and message protocol, tested in node against
// the real IndexedDB store (fake-indexeddb) and the in-memory file store, with
// the fakes for the speech models: no speech model is loaded (QR-06). The
// browser-side halves (OPFS, the real engines, WebGPU) are exercised by the
// e2e journeys (plan, step 17).
//
// The engine's job loop runs on a timer; the tests drive it fast (tick_ms) and
// stop it afterwards, so the process exits.

import { test, describe, after, mock } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { Engine } from "../../src/engine/engine.ts";
import { InMemoryFileStore } from "../../src/adapters/memory.ts";
import {
  FAKE_LOAD_FAILURE,
  FakeDecoder,
  FakeDiarizer,
  FakeRecognizer,
  MICROPHONE_SAYS,
  recording,
} from "../../src/application/fakes.ts";
import { JobStatus, RecordingPolicy } from "../../src/domain/job.ts";
import type { Event } from "../../src/engine/protocol.ts";
import { Worker } from "../../src/application/worker.ts";

const running: Engine[] = [];
let db_names = 0;

// The fake decoder reads the recording's content from the in-memory file store.
const files_read = async (files: InMemoryFileStore, stored_path: string): Promise<string> =>
  new TextDecoder().decode(await files.read(stored_path));

after(() => {
  for (const engine of running) engine.stop();
});

const make_engine = async (overrides: Record<string, unknown> = {}) => {
  const files = new InMemoryFileStore();
  const recognizer = new FakeRecognizer();
  const diarizer = new FakeDiarizer();
  const events: Event[] = [];
  const engine = new Engine(
    {
      model: "fake",
      dtype: "fp32",
      files,
      max_attempts: 3,
      diarize: true,
      tick_ms: 5,
      // Each engine gets its own database, so the tests do not share state.
      db_name: `test-${(db_names += 1)}`,
      // The tests supply the fakes; the worker does not load real models.
      engines: () => ({
        decoder: new FakeDecoder((name) => files_read(files, name)),
        recognizer,
        diarizer,
        device: "cpu",
        speech_model: "fake",
        speaker_model: "fake",
      }),
      ...overrides,
    },
    (message) => events.push(message as Event),
  );
  running.push(engine);
  await engine.start();
  return { engine, files, recognizer, diarizer, events };
};

// Wait until `done` holds, polling the real clock; the engine's loop ticks on
// its own timer.
const wait_for = async (done: () => Promise<boolean>, timeout_ms = 5000): Promise<void> => {
  const deadline = Date.now() + timeout_ms;
  while (Date.now() < deadline) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timed out waiting");
};

describe("the engine worker", () => {
  test("an uploaded file is queued, processed and done", async () => {
    const { engine } = await make_engine();
    const job = await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."]))] });
    assert.ok(job.ok, job.error);
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    assert.ok((await list_status(engine)).includes(JobStatus.DONE));
  });

  test("jobs reach the page in the server's wire format", async () => {
    // A slow tick keeps the job queued, so its queue position can be checked.
    const { engine } = await make_engine({ tick_ms: 60_000 });
    await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."]))] });
    const list = await engine.handle({ id: 2, op: "list" });
    const job = (list.result as Array<Record<string, unknown>>)[0];
    // Timestamps are ISO strings, the way the server's JSON sends them: the
    // page does new Date(created_at), and a bare number would be read as
    // epoch milliseconds — January 1970, the "older" tab.
    assert.equal(typeof job.created_at, "string");
    assert.ok(Math.abs(Date.parse(job.created_at as string) - Date.now()) < 60_000);
    // The computed fields the page reads are present, as on the server.
    assert.equal(job.status, JobStatus.QUEUED);
    assert.equal(job.recording, false);
    assert.equal(job.queue_position, 1);
  });

  test("a recording is transcribed while it goes on", async () => {
    // As the server's recording.feature holds back the newest second, the test
    // holds back 1 second; the settled words show up while the recording is
    // still going on, as in the server's scenarios.
    const { engine } = await make_engine({ recording: new RecordingPolicy(30, 120, 1) });
    const started = await engine.handle({ id: 1, op: "startRecording", args: ["standup.webm"] });
    assert.ok(started.ok, started.error);
    const job_id = (started.result as { id: string }).id;
    await engine.handle({
      id: 2,
      op: "piece",
      args: [
        job_id,
        0,
        new TextEncoder().encode(
          recording(["anna", "Good morning Ben."], ["ben", "Morning. Shall we start?"], ["anna", "Yes."]),
        ),
      ],
    });
    await wait_for(async () => {
      const so_far = await engine.handle({ id: 3, op: "draft", args: [job_id] });
      return so_far.ok && (so_far.result as { text: string }).text.includes("Good morning Ben.");
    });
    await engine.handle({ id: 4, op: "finish", args: [job_id] });
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    assert.ok((await list_status(engine)).includes(JobStatus.DONE));
  });

  test("a piece that would leave a gap is refused", async () => {
    const { engine } = await make_engine();
    const started = await engine.handle({ id: 1, op: "startRecording", args: ["standup.webm"] });
    const job_id = (started.result as { id: string }).id;
    const refused = await engine.handle({ id: 2, op: "piece", args: [job_id, 100, new TextEncoder().encode("x")] });
    assert.ok(!refused.ok);
    assert.ok(refused.error!.includes("audio is missing"));
  });

  test("the health operation has the shape the page's status module reads", async () => {
    const { engine } = await make_engine();
    const health = await engine.handle({ id: 1, op: "health" });
    assert.ok(health.ok);
    const body = health.result as {
      status: string;
      jobs: Record<string, number>;
      formats: string[];
      workers: Array<{ id: string; status: string; alive: boolean }>;
    };
    assert.equal(body.status, "ok");
    assert.ok("queued" in body.jobs);
    // The download menu offers every format (FR-77), not just the page default.
    assert.deepEqual(body.formats, ["md", "txt", "json", "srt", "vtt"]);
    // The engine is the one worker the status area shows (QR-13).
    assert.equal(body.workers.length, 1);
    assert.ok(body.workers[0].alive);
  });

  test("a model that cannot be loaded takes no jobs and reports the reason", async () => {
    // FR-79: the failure reaches the page through the worker entry, the way
    // the server reports it, and queued jobs wait rather than fail.
    const { engine } = await make_engine({
      engines: () => {
        throw new Error("the download failed");
      },
    });
    const job = (await engine.handle({
      id: 1,
      op: "upload",
      args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."])), {}],
    })) as { ok: boolean; result: { id: string } };
    assert.ok(job.ok);
    await wait_for(async () => {
      const health = (await engine.handle({ id: 2, op: "health" })) as {
        ok: boolean;
        result: { workers: Array<{ status: string; message: string | null }> };
      };
      return health.ok && health.result.workers[0].status === "error";
    });
    const health = (await engine.handle({ id: 3, op: "health" })) as {
      result: { workers: Array<{ status: string; message: string | null }>; jobs: Record<string, number> };
    };
    assert.equal(health.result.workers[0].message, "the download failed");
    // The job is still queued, not failed: the worker takes no jobs while the
    // model cannot be loaded.
    const status = (await engine.handle({ id: 4, op: "get", args: [job.result.id] })) as {
      ok: boolean;
      result: { status: string };
    };
    assert.equal(status.result.status, JobStatus.QUEUED);
  });

  test("the engine logs that it loads and on which device it is ready (QR-14)", async () => {
    const info = mock.method(console, "info", () => {});
    try {
      await make_engine();
      await wait_for(async () => info.mock.calls.some((call) => String(call.arguments[1]).startsWith("engine ready")));
    } finally {
      info.mock.restore();
    }
    // Other tests' engines are still running and log too; this one's lines come in this order.
    const lines = info.mock.calls.map((call) => call.arguments.slice(0, 2).join(" "));
    const loading = lines.indexOf("scribe: engine loading fake (fp32)");
    assert.ok(loading >= 0 && lines.indexOf("scribe: engine ready on cpu: fake", loading) > loading, String(lines));
  });

  test("a model that cannot be loaded is logged as an error, with its cause (QR-14)", async () => {
    const error = mock.method(console, "error", () => {});
    const info = mock.method(console, "info", () => {});
    const cannot_load = () =>
      error.mock.calls.find((call) => call.arguments[1] === "the engine cannot load:" && (call.arguments[2] as Error).message === "the download failed");
    try {
      await make_engine({
        engines: () => {
          throw new Error("the download failed");
        },
      });
      await wait_for(async () => cannot_load() !== undefined);
    } finally {
      error.mock.restore();
      info.mock.restore();
    }
    const [prefix, text, cause] = cannot_load()!.arguments;
    assert.equal(`${prefix} ${text}`, "scribe: the engine cannot load:");
    assert.equal((cause as Error).message, "the download failed");
  });

  test("an attempt that fails is logged as an error, with its cause (QR-14)", async () => {
    const error = mock.method(console, "error", () => {});
    const info = mock.method(console, "info", () => {});
    // Other tests' engines are still running and may log errors of their own.
    const attempt_failed = () => error.mock.calls.find((call) => String(call.arguments[1]).endsWith("attempt failed"));
    try {
      const { engine, recognizer } = await make_engine();
      recognizer.failures.push("out of memory");
      await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hi."]))] });
      await wait_for(async () => attempt_failed() !== undefined);
    } finally {
      error.mock.restore();
      info.mock.restore();
    }
    const [prefix, text, cause] = attempt_failed()!.arguments;
    assert.match(`${prefix} ${text}`, /^scribe: job [\w-]+: attempt failed$/);
    assert.equal((cause as Error).message, "out of memory");
  });

  test("an unknown operation is answered with an error", async () => {
    const { engine } = await make_engine();
    const response = await engine.handle({ id: 1, op: "nonsense" });
    assert.ok(!response.ok);
    assert.ok(response.error!.includes("unknown operation"));
  });

  test("a finished transcript is available in every format", async () => {
    const { engine } = await make_engine();
    await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."]))] });
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    const list = await engine.handle({ id: 2, op: "list" });
    const job_id = (list.result as Array<{ id: string }>)[0].id;
    for (const format of ["md", "txt", "json", "srt", "vtt"]) {
      const text = await engine.handle({ id: 3, op: "transcript", args: [job_id, format] });
      assert.ok(text.ok, `${format}: ${text.error}`);
      assert.ok((text.result as string).length > 0, format);
    }
  });
});

describe("what the engine reports and hands out", () => {
  test("a failure of the job loop reaches the page as an error state (finding 7)", async () => {
    const original = Worker.prototype.tick;
    Worker.prototype.tick = async () => {
      throw new Error("the browser's storage is full");
    };
    try {
      const { events } = await make_engine();
      await wait_for(async () =>
        events.some((e) => (e as { event?: string; status?: string }).event === "state" && (e as { status?: string }).status === "error"),
      );
      const failure = events.find((e) => (e as { status?: string }).status === "error") as unknown as { message: string };
      assert.match(failure.message, /storage is full/);
    } finally {
      Worker.prototype.tick = original;
    }
  });

  test("a transcript is stamped with second precision and +00:00, as the server does (finding 11)", async () => {
    const { engine } = await make_engine();
    await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."]))] });
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    const job_id = (((await engine.handle({ id: 2, op: "list" })).result as Array<{ id: string }>)[0]).id;
    const json = await engine.handle({ id: 3, op: "transcript", args: [job_id, "json"] });
    assert.match(JSON.parse(json.result as string).created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/);
  });
});

// The engine's fake mode (model === "fake"): no speech model is loaded (QR-06),
// which is what the browser e2e runs against.
describe("the engine's fake mode", () => {
  const make_fake_engine = async () => {
    const files = new InMemoryFileStore();
    const engine = new Engine(
      { model: "fake", dtype: "fp32", files, max_attempts: 3, diarize: true, tick_ms: 5, db_name: `fake-${(db_names += 1)}` },
      () => {},
    );
    running.push(engine);
    await engine.start();
    return engine;
  };

  test("a text recording is transcribed without any speech model", async () => {
    const engine = await make_fake_engine();
    await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."]))] });
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    const list = await engine.handle({ id: 2, op: "list" });
    const job_id = (list.result as Array<{ id: string }>)[0].id;
    const text = await engine.handle({ id: 3, op: "transcript", args: [job_id, "txt"] });
    assert.ok(text.ok, text.error);
    assert.ok((text.result as string).includes("Hello there."));
  });

  // FR-79: the e2e's way to see the page report models that cannot be loaded.
  test("in its failing mode it cannot load, says why, and takes no jobs", async () => {
    const files = new InMemoryFileStore();
    const engine = new Engine(
      { model: "fake-unloadable", dtype: "fp32", files, max_attempts: 3, tick_ms: 5, db_name: `fake-${(db_names += 1)}` },
      () => {},
    );
    running.push(engine);
    await engine.start();
    await engine.handle({ id: 1, op: "upload", args: ["call.mp3", new TextEncoder().encode(recording(["anna", "Hello."]))] });
    const worker = async () =>
      ((await engine.handle({ id: 2, op: "health" })).result as { workers: Array<{ status: string; message: string | null }> })
        .workers[0];
    await wait_for(async () => (await worker()).status === "error");
    assert.equal((await worker()).message, FAKE_LOAD_FAILURE);
    assert.deepEqual(await list_status(engine), [JobStatus.QUEUED]);
  });

  test("real audio stands in for one known sentence", async () => {
    const engine = await make_fake_engine();
    // Bytes that are not valid UTF-8: the fake decoder cannot read them as a
    // recording, so the microphone "says" the one sentence.
    await engine.handle({ id: 1, op: "upload", args: ["call.webm", new Uint8Array([0xff, 0xfe, 0x00, 0x80, 0x10])] });
    await wait_for(async () => (await list_status(engine)).includes(JobStatus.DONE));
    const list = await engine.handle({ id: 2, op: "list" });
    const job_id = (list.result as Array<{ id: string }>)[0].id;
    const text = await engine.handle({ id: 3, op: "transcript", args: [job_id, "txt"] });
    assert.ok(text.ok, text.error);
    assert.ok((text.result as string).includes(MICROPHONE_SAYS));
  });
});

const list_status = async (engine: Engine): Promise<string[]> => {
  const list = await engine.handle({ id: 0, op: "list" });
  return (list.result as Array<{ status: string }> | undefined)?.map((j) => j.status) ?? [];
};

