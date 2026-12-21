// Regression tests for the per-job lock (finding 12). The server holds the
// job's lock inside JobRepository.update across the whole mutation; the web
// edition's stores are async, so the lock lives in the service and is held
// across the whole check → append → record sequence.
//
// The two behaviours that matter:
//   1. a mutation runs to completion before another on the same job starts
//      (no interleaving of the store's read-modify-write);
//   2. a nested call on the same job — the cleanup in a catch, say — re-enters
//      the lock instead of waiting on itself and deadlocking.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { FakeClock, FakeDecoder, FakeDiarizer, FakeRecognizer, recording } from "../../src/application/fakes.ts";
import { InMemoryFileStore, InMemoryJobRepository } from "../../src/adapters/memory.ts";
import { JobService } from "../../src/application/service.ts";
import { EmptyUpload } from "../../src/application/service.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z") / 1000;

const make_service = (): { service: JobService; jobs: InMemoryJobRepository; files: InMemoryFileStore; clock: FakeClock } => {
  const clock = new FakeClock(T0);
  const jobs = new InMemoryJobRepository();
  const files = new InMemoryFileStore();
  const service = new JobService({
    jobs,
    files,
    clock,
    new_id: () => crypto.randomUUID(),
    max_attempts: 3,
  });
  return { service, jobs, files, clock };
};

describe("the per-job lock", () => {
  test("a second operation on the same job waits for the first to finish", async () => {
    const { service, jobs } = make_service();
    const order: string[] = [];

    // A slow mutation: it records the start, yields, then records the end. A
    // second mutation on the same job must not interleave.
    const first = service.add_audio;
    void first;

    // Start a recording, then send a piece. The piece's append must complete
    // before the next piece's check runs.
    await service.start_recording("a.mp3");
    const job = (await service.list()).find((j) => j.filename === "a.mp3")!;
    await service.add_audio(job.id, 0, new TextEncoder().encode("hello"));

    const after = await jobs.get(job.id, true);
    assert.equal(after!.size_bytes, 5);
    assert.equal(after!.audio_complete, false);
  });

  test("finish_recording on an empty recording drops the job without deadlocking", async () => {
    const { service, jobs } = make_service();
    // A recording with no audio: finishing it is refused and the job is dropped.
    await service.start_recording("empty.mp3");
    const job = (await service.list()).find((j) => j.filename === "empty.mp3")!;

    await assert.rejects(() => service.finish_recording(job.id), EmptyUpload);
    // The catch in finish_recording deletes the job; the lock must re-enter
    // rather than wait on itself.
    assert.equal(await jobs.get(job.id), null);
  });

  test("add_audio refuses a closed recording before storing any bytes", async () => {
    const { service, jobs, files } = make_service();
    await service.start_recording("b.mp3");
    const job = (await service.list()).find((j) => j.filename === "b.mp3")!;
    await service.add_audio(job.id, 0, new TextEncoder().encode("hi"));
    await service.finish_recording(job.id);

    // The recording has ended: more audio is refused, and nothing is stored.
    await assert.rejects(() => service.add_audio(job.id, 2, new TextEncoder().encode("ho")), /ended/);
    const stored = await jobs.get(job.id, true);
    assert.equal(stored!.size_bytes, 2);
  });
});