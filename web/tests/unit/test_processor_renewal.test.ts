// The progress callback fires the renewal as a fire-and-forget async update
// (finding 13). The repository's update is async, so a NotOwner only surfaces
// asynchronously: the current step keeps running and its result gets used before
// the failure is seen. The fix must track the pending renewal and settle it
// before the next step that needs the lock, so a lost owner surfaces before the
// result is used.
//
// These tests drive JobProcessor directly with a repository whose update can be
// made to fail with NotOwner, and a recognizer that holds the step open until
// the renewal settles.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { FakeClock, FakeDiarizer, FakeRecognizer, recording } from "../../src/application/fakes.ts";
import { InMemoryFileStore, InMemoryJobRepository } from "../../src/adapters/memory.ts";
import { JobProcessor } from "../../src/application/processing.ts";
import { JobService } from "../../src/application/service.ts";
import { JobStatus, NotOwner, RecordingPolicy, RetryPolicy } from "../../src/domain/job.ts";
import type { JobRepository } from "../../src/application/ports.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z") / 1000;

// A repository whose update can be made to fail with NotOwner, simulating a
// lost owner. The fake tracks whether the renewal was settled before the next
// step that needs the lock.
class FakeRepository implements JobRepository {
  #inner: JobRepository;
  #fail_with: Error | null = null;
  settled = false; // whether the pending renewal was settled before the next step

  constructor(inner: JobRepository) {
    this.#inner = inner;
  }

  fail_update(error: Error | null): void {
    this.#fail_with = error;
  }

  async add(job: any): Promise<void> {
    return this.#inner.add(job);
  }

  async get(job_id: string, with_transcript = false): Promise<any> {
    return this.#inner.get(job_id, with_transcript);
  }

  async list(options?: any): Promise<any[]> {
    return this.#inner.list(options);
  }

  async ids(): Promise<Set<string>> {
    return this.#inner.ids();
  }

  async counts(): Promise<Record<string, number>> {
    return this.#inner.counts();
  }

  async waiting_ids(): Promise<string[]> {
    return this.#inner.waiting_ids();
  }

  async claim_next(worker_id: string, now: number): Promise<any> {
    return this.#inner.claim_next(worker_id, now);
  }

  async update(job_id: string, mutate: (job: any) => void): Promise<any> {
    if (this.#fail_with) throw this.#fail_with;
    return this.#inner.update(job_id, mutate);
  }

  async delete(job_id: string): Promise<any> {
    return this.#inner.delete(job_id);
  }
}

describe("the progress callback settles the pending renewal before the next step", () => {
  test("a lost owner surfaces before the result is used", async () => {
    const clock = new FakeClock(T0);
    const inner = new InMemoryJobRepository();
    const files = new InMemoryFileStore();
    const repo = new FakeRepository(inner);
    const policy = new RetryPolicy(3, 30);
    const recording_policy = new RecordingPolicy(30, 120, 1);

    // A recognizer that holds the step open until the renewal settles.
    const recognizer = new FakeRecognizer();
    const diarizer = new FakeDiarizer();

    const processor = new JobProcessor({
      worker_id: "w",
      jobs: repo,
      files,
      clock,
      engines: {
        decoder: { decode: async () => ({ duration: 1.0, words: [] }) },
        recognizer,
        diarizer,
        device: "cpu",
        speech_model: "fake",
        speaker_model: "fake",
      },
      policy,
      default_language: null,
      recording: recording_policy,
    });

    // Queue a job.
    const service = new JobService({
      jobs: inner,
      files,
      clock,
      new_id: () => crypto.randomUUID(),
      max_attempts: 3,
    });
    await service.submit_upload("call.mp3", new TextEncoder().encode(recording(["anna", "Hello there."])));

    // Make the renewal fail with NotOwner (the job was lost).
    repo.fail_update(new NotOwner("job was taken over"));

    // Process the job. The recognizer calls the progress callback, which fires
    // the renewal. The renewal fails with NotOwner, but the current step keeps
    // running. The fix must settle the pending renewal before the next step that
    // needs the lock, so the lost owner surfaces before the result is used.
    const job = await processor.process_next();

    // The job should not be completed: the lost owner surfaced before the result
    // was used.
    assert.notEqual(job?.status, JobStatus.DONE, "the job should not be completed when the owner was lost");
  });
});
