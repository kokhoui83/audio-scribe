// The worker's life: the models load once, not once per tick. The engine's
// loop ticks every couple of seconds; while the models are arriving (a
// download of hundreds of megabytes on the first run), every tick must wait
// for the load already in flight instead of starting another one — concurrent
// attempts at the same files contend until none of them finishes (step 19
// measured: the job stayed queued forever while the attempts piled up).

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { ERROR, LOADING, READY, Worker } from "../../src/application/worker.ts";
import { InMemoryFileStore, InMemoryJobRepository } from "../../src/adapters/memory.ts";
import { FakeClock, fake_engines } from "../../src/application/fakes.ts";
import { RetryPolicy } from "../../src/domain/job.ts";

const make_worker = (load_engines: () => Promise<unknown>) =>
  new Worker({
    worker_id: "w",
    jobs: new InMemoryJobRepository(),
    files: new InMemoryFileStore(),
    clock: new FakeClock(),
    load_engines: load_engines as never,
    policy: new RetryPolicy(3),
    default_language: null,
  });

describe("the worker's model load", () => {
  test("starts once while a load is in flight, however many ticks arrive", async () => {
    let loads = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const files = new InMemoryFileStore();
    const worker = make_worker(async () => {
      loads += 1;
      await gate;
      return fake_engines(files);
    });
    // Five ticks while the load is in flight: one load, not five.
    const ticks = Array.from({ length: 5 }, () => worker.tick());
    release();
    await Promise.all(ticks);
    assert.equal(loads, 1);
  });

  test("retries on the next tick after a failed load", async () => {
    let loads = 0;
    const files = new InMemoryFileStore();
    const worker = make_worker(async () => {
      loads += 1;
      if (loads === 1) throw new Error("the network is down");
      return fake_engines(files);
    });
    assert.equal(await worker.tick(), false); // the first load fails; the queue is left alone
    assert.equal(await worker.tick(), false); // the retry loads the models; the queue is empty
    assert.equal(loads, 2);
  });
});

describe("the worker's state", () => {
  // QR-11, QR-13: the page shows the engine's state as the worker's. It is
  // "ready" only once the models are loaded and the device is known; before
  // that it is "loading", as the server's worker says (a first run's download
  // takes minutes).
  test("is loading until the models are there, then ready on its device", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const files = new InMemoryFileStore();
    const worker = make_worker(async () => {
      await gate;
      return fake_engines(files);
    });
    assert.equal(worker.state.status, LOADING);
    const tick = worker.tick();
    assert.equal(worker.state.status, LOADING);
    release();
    await tick;
    assert.deepEqual([worker.state.status, worker.state.device], [READY, "cpu"]);
  });

  test("is an error, with the reason, when the models cannot be loaded", async () => {
    const worker = make_worker(async () => {
      throw new Error("the network is down");
    });
    await worker.tick();
    assert.deepEqual([worker.state.status, worker.state.message], [ERROR, "the network is down"]);
  });
});
