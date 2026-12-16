// The contract every JobRepository implementation must honour — the
// TypeScript port of tests/contract/test_job_repository.py. It runs against
// both the in-memory and the IndexedDB store (fake-indexeddb in node), the
// way the server's runs against memory and PostgreSQL.
//
// The web edition has no worker registry and no leases (plan, decision 5),
// so the server's TestStaleJobs and TestWorkerRegistry have no counterpart
// here; the reload rule (FR-76) is the IndexedDB store's own concern and is
// tested in test_reload.test.ts.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { FakeClock } from "../../src/application/fakes.ts";
import { IndexedDbJobRepository } from "../../src/adapters/idb.ts";
import { InMemoryJobRepository } from "../../src/adapters/memory.ts";
import { Draft } from "../../src/domain/draft.ts";
import { InvalidTransition, Job, JobOptions, JobStatus, RECORDING, RetryPolicy } from "../../src/domain/job.ts";
import { SpeakerTurn, Word, build_transcript } from "../../src/domain/transcript.ts";
import type { JobRepository } from "../../src/application/ports.ts";
import { throwsWith } from "./support.ts";

// fake-indexeddb gives node the IndexedDB the store needs; its auto import
// polyfills the global, and each store gets a database name of its own, so
// the stores never see each other's data.
import "fake-indexeddb/auto";

const T0 = Date.parse("2026-01-01T12:00:00Z") / 1000;
const POLICY = new RetryPolicy();

let db_name = 0;
const stores: Array<[string, () => Promise<JobRepository>]> = [
  ["memory", async () => new InMemoryJobRepository()],
  [
    "indexeddb",
    async () => {
      const repository = new IndexedDbJobRepository(new FakeClock(), `test-${(db_name += 1)}`);
      await repository.open();
      return repository;
    },
  ],
];

const make_job = (n = 1, overrides: Record<string, unknown> = {}): Job =>
  Job.submit({
    job_id: `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`,
    filename: `f${n}.mp3`,
    source: "folder",
    stored_path: `.work/${n}/f${n}.mp3`,
    size_bytes: n,
    now: T0 + n,
    ...overrides,
  });

const transcript = () =>
  build_transcript(
    [new Word(0, 1, " Hi", 0, 0.9), new Word(1, 2, " yo")],
    [new SpeakerTurn(0, 1, "A"), new SpeakerTurn(1, 2, "B")],
    { file: "f1.mp3", language: "en", duration: 2.0, created: "2026-01-01T12:00:00+00:00" },
  );

const archive = async (jobs: JobRepository, n: number) => {
  await jobs.update(make_job(n).id, (j) => {
    j.cancel(T0);
    j.archive(T0);
  });
};

for (const [name, make_store] of stores) {
  describe(`${name} store`, () => {
    test("a job is returned exactly as it was added", async () => {
      const jobs = await make_store();
      const job = make_job(1, {
        rel_dir: "team/a",
        max_attempts: 5,
        options: new JobOptions({ language: "de", diarize: false, max_speakers: 4 }),
      });
      await jobs.add(job);
      assert.deepEqual(await jobs.get(job.id), job);
    });

    test("an unknown job is null", async () => {
      const jobs = await make_store();
      assert.equal(await jobs.get("00000000-0000-0000-0000-000000000999"), null);
    });

    test("jobs are listed newest first", async () => {
      const jobs = await make_store();
      for (const n of [1, 2, 3]) await jobs.add(make_job(n));
      assert.deepEqual((await jobs.list()).map((j) => j.filename), ["f3.mp3", "f2.mp3", "f1.mp3"]);
      assert.deepEqual((await jobs.list({ limit: 1, offset: 1 })).map((j) => j.filename), ["f2.mp3"]);
    });

    test("listing can be filtered by status", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await jobs.add(make_job(2));
      await jobs.update(make_job(1).id, (j) => j.cancel(T0));
      assert.deepEqual((await jobs.list({ status: JobStatus.CANCELLED })).map((j) => j.filename), ["f1.mp3"]);
    });

    test("counts cover every status", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await jobs.add(make_job(2));
      await jobs.update(make_job(2).id, (j) => j.cancel(T0));
      assert.deepEqual(await jobs.counts(), { queued: 1, processing: 0, done: 0, failed: 0, cancelled: 1 });
    });

    test("ids and delete", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await jobs.add(make_job(2));
      assert.equal((await jobs.delete(make_job(1).id))!.filename, "f1.mp3");
      assert.deepEqual(await jobs.ids(), new Set([make_job(2).id]));
      assert.equal(await jobs.delete(make_job(1).id), null);
    });

    test("archived jobs are left out of the list and have a list of their own", async () => {
      const jobs = await make_store();
      for (const n of [1, 2, 3]) await jobs.add(make_job(n));
      await archive(jobs, 2);
      assert.deepEqual((await jobs.list()).map((j) => j.filename), ["f3.mp3", "f1.mp3"]);
      assert.deepEqual((await jobs.list({ archived: true })).map((j) => j.filename), ["f2.mp3"]);
    });

    test("the archive can be filtered and paged like the list", async () => {
      const jobs = await make_store();
      for (const n of [1, 2, 3]) {
        await jobs.add(make_job(n));
        await archive(jobs, n);
      }
      assert.deepEqual((await jobs.list({ archived: true, limit: 1, offset: 1 })).map((j) => j.filename), ["f2.mp3"]);
      assert.deepEqual(await jobs.list({ status: JobStatus.QUEUED, archived: true }), []);
    });

    test("archived jobs are not counted", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await jobs.add(make_job(2));
      await archive(jobs, 2);
      assert.deepEqual(await jobs.counts(), { queued: 1, processing: 0, done: 0, failed: 0, cancelled: 0 });
    });

    test("the time of archiving is kept and put back jobs return to the list", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await archive(jobs, 1);
      assert.equal((await jobs.get(make_job(1).id))!.archived_at, T0);
      await jobs.update(make_job(1).id, (j) => j.restore());
      assert.deepEqual((await jobs.list()).map((j) => j.filename), ["f1.mp3"]);
      assert.deepEqual(await jobs.list({ archived: true }), []);
    });

    test("waiting jobs are listed in the order they will be taken", async () => {
      const jobs = await make_store();
      for (const n of [3, 1, 2]) await jobs.add(make_job(n));
      const waiting = await jobs.waiting_ids();
      assert.deepEqual(waiting, [1, 2, 3].map((n) => make_job(n).id));
      const now = T0 + 60;
      const claimed: string[] = [];
      for (let i = 0; i < 3; i += 1) claimed.push((await jobs.claim_next("w", now))!.id);
      assert.deepEqual(claimed, waiting);
    });

    test("the oldest runnable job is started for the worker", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(2));
      await jobs.add(make_job(1));
      const claimed = await jobs.claim_next("w1", T0 + 60);
      assert.equal(claimed!.filename, "f1.mp3");
      assert.equal(claimed!.status, JobStatus.PROCESSING);
      assert.equal(claimed!.locked_by, "w1");
      assert.equal(claimed!.attempts, 1);
      assert.deepEqual(await jobs.get(claimed!.id), claimed);
    });

    test("nothing to claim", async () => {
      const jobs = await make_store();
      assert.equal(await jobs.claim_next("w1", T0), null);
    });

    test("a job is claimed only once", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      assert.notEqual(await jobs.claim_next("w1", T0 + 60), null);
      assert.equal(await jobs.claim_next("w2", T0 + 60), null);
    });

    test("a job waiting for its retry delay is skipped", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const now = T0 + 60;
      await jobs.claim_next("w1", now);
      await jobs.update(make_job(1).id, (j) => j.fail("w1", now, "boom", true, POLICY));
      assert.equal(await jobs.claim_next("w1", now + 29), null);
      assert.equal((await jobs.claim_next("w1", now + 30))!.attempts, 2);
    });

    test("a mutation is applied and saved", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const updated = await jobs.update(make_job(1).id, (j) => j.rename_speakers({ "Speaker 1": "Alice" }));
      assert.deepEqual(updated!.speaker_names, { "Speaker 1": "Alice" });
      assert.deepEqual(await jobs.get(updated!.id), updated);
    });

    test("updating an unknown job returns null", async () => {
      const jobs = await make_store();
      assert.equal(await jobs.update("00000000-0000-0000-0000-000000000999", (j) => j.cancel(T0)), null);
    });

    test("a rejected mutation changes nothing", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      await assert.rejects(() => jobs.update(make_job(1).id, (j) => j.retry(T0)), InvalidTransition);
      // The refused mutation left the store alone: the job is still as added.
      assert.deepEqual(await jobs.get(make_job(1).id), make_job(1));
    });

    test("a completed job keeps its transcript", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const job = await jobs.claim_next("w1", T0 + 60);
      const done_at = T0 + 120;
      await jobs.update(job!.id, (j) =>
        j.complete("w1", done_at, {
          outputs: ["output/f1.md"],
          stored_path: "archive/f1.mp3",
          duration_s: 2.0,
          language: "en",
          num_speakers: 2,
          transcript: transcript(),
        }),
      );
      const stored = await jobs.get(job!.id, true);
      assert.equal(stored!.status, JobStatus.DONE);
      assert.equal(stored!.finished_at, done_at);
      assert.deepEqual(stored!.outputs, ["output/f1.md"]);
      assert.deepEqual(stored!.transcript, transcript());
    });

    test("transcripts are only loaded on request", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const job = await jobs.claim_next("w1", T0 + 60);
      await jobs.update(job!.id, (j) =>
        j.complete("w1", T0, { outputs: [], stored_path: "x", duration_s: 2.0, language: "en", num_speakers: 2, transcript: transcript() }),
      );
      assert.equal((await jobs.get(job!.id))!.transcript, null);
      assert.equal((await jobs.list())[0].transcript, null);
    });

    test("an update that does not touch the transcript keeps it", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const job = await jobs.claim_next("w1", T0 + 60);
      await jobs.update(job!.id, (j) =>
        j.complete("w1", T0, { outputs: [], stored_path: "x", duration_s: 2.0, language: "en", num_speakers: 2, transcript: transcript() }),
      );
      await jobs.update(job!.id, (j) => j.rename_speakers({ "Speaker 1": "Al" }));
      assert.deepEqual((await jobs.get(job!.id, true))!.transcript, transcript());
    });

    test("a recording is returned exactly as it was added", async () => {
      const jobs = await make_store();
      const job = make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false });
      await jobs.add(job);
      const stored = await jobs.get(job.id);
      assert.deepEqual(stored, job);
      assert.ok(!stored!.audio_complete);
      assert.equal(stored!.audio_at, job.created_at);
    });

    test("arriving audio is saved", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false }));
      const later = T0 + 60;
      await jobs.update(make_job(1).id, (j) => j.receive_audio(later, 512));
      const stored = await jobs.get(make_job(1).id);
      assert.equal(stored!.size_bytes, 512);
      assert.equal(stored!.audio_at, later);
    });

    test("the text so far is saved and only loaded on request", async () => {
      const jobs = await make_store();
      const draft = new Draft(4.2, "en", [new Word(0.0, 1.0, " Hi", 3, 0.9)]);
      await jobs.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false }));
      await jobs.claim_next("w1", T0 + 60);
      await jobs.update(make_job(1).id, (j) => j.checkpoint("w1", draft, 9.0));
      assert.equal((await jobs.get(make_job(1).id))!.draft, null);
      assert.equal((await jobs.list())[0].draft, null);
      const stored = await jobs.get(make_job(1).id, true);
      assert.deepEqual(stored!.draft, draft);
      assert.equal(stored!.draft.words[0].segment, 3);
      assert.equal(stored!.duration_s, 9.0);
    });

    test("an update that does not touch the text so far keeps it", async () => {
      const jobs = await make_store();
      const draft = new Draft(4.2, "en", [new Word(0.0, 1.0, " Hi", 3, 0.9)]);
      await jobs.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false }));
      const now = T0 + 60;
      await jobs.claim_next("w1", now);
      await jobs.update(make_job(1).id, (j) => j.checkpoint("w1", draft, 9.0));
      await jobs.update(make_job(1).id, (j) => j.pause("w1", now, now + 30));
      assert.deepEqual((await jobs.get(make_job(1).id, true))!.draft, draft);
      assert.equal(await jobs.claim_next("w1", now + 29), null);
      assert.equal((await jobs.claim_next("w1", now + 30))!.attempts, 1);
    });

    test("a job without text so far has none", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      assert.equal((await jobs.get(make_job(1).id, true))!.draft, null);
    });

    test("a recording that is still going on does not wait for a worker", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false }));
      await jobs.add(make_job(2));
      assert.deepEqual(await jobs.waiting_ids(), [make_job(2).id]);
    });

    test("a recording that has ended waits like any other job", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: true }));
      assert.deepEqual(await jobs.waiting_ids(), [make_job(1).id]);
    });

    test("a job that is taken, finished or cancelled no longer waits", async () => {
      const jobs = await make_store();
      for (const n of [1, 2, 3]) await jobs.add(make_job(n));
      await jobs.claim_next("w", T0 + 60);
      await jobs.update(make_job(3).id, (j) => j.cancel(T0));
      assert.deepEqual(await jobs.waiting_ids(), [make_job(2).id]);
    });

    test("a job waiting for its retry delay still waits", async () => {
      const jobs = await make_store();
      await jobs.add(make_job(1));
      const now = T0 + 60;
      await jobs.claim_next("w1", now);
      await jobs.update(make_job(1).id, (j) => j.fail("w1", now, "boom", true, POLICY));
      assert.deepEqual(await jobs.waiting_ids(), [make_job(1).id]);
    });
  });
}

// The reload rule (FR-76) is the IndexedDB store's own: a store opened by a
// new page finds the jobs the previous page was processing and hands them
// back to the queue without using an attempt. The in-memory store has
// nothing to reload.
describe("the reload rule (FR-76)", () => {
  test("reload keeps a processing job's stored draft", async () => {
    const name = `reload-draft-${(db_name += 1)}`;
    const before = new IndexedDbJobRepository(new FakeClock(), name);
    await before.open();
    await before.add(make_job(1));
    await before.claim_next("w1", T0 + 60);
    const draft = new Draft(4.2, "en", [new Word(0.0, 1.0, " text", 0, 0.9)]);
    await before.update(make_job(1).id, (job) => job.checkpoint("w1", draft, 9.0));

    const after = new IndexedDbJobRepository(new FakeClock(), name);
    await after.open();
    const restored = await after.get(make_job(1).id, true);
    assert.equal(restored!.status, JobStatus.QUEUED);
    assert.deepEqual(restored!.draft, draft);
  });

  test("a job that was processing returns to the queue without using an attempt", async () => {
    const name = `reload-${(db_name += 1)}`;
    const before = new IndexedDbJobRepository(new FakeClock(), name);
    await before.open();
    await before.add(make_job(1));
    const claimed = await before.claim_next("w1", T0 + 60);
    assert.equal(claimed!.status, JobStatus.PROCESSING);
    assert.equal(claimed!.attempts, 1);

    // The page is reloaded: a new store over the same database.
    const after = new IndexedDbJobRepository(new FakeClock(), name);
    await after.open();
    const job = await after.get(make_job(1).id);
    assert.equal(job!.status, JobStatus.QUEUED);
    assert.equal(job!.attempts, 0); // the interrupted attempt does not count
    assert.ok(job!.is_runnable(T0));
  });

  test("a recording that was processing is not left waiting for audio that will never come", async () => {
    const name = `reload-${(db_name += 1)}`;
    const before = new IndexedDbJobRepository(new FakeClock(), name);
    await before.open();
    await before.add(make_job(1, { source: RECORDING, size_bytes: 0, audio_complete: false }));
    await before.claim_next("w1", T0 + 60);
    const after = new IndexedDbJobRepository(new FakeClock(), name);
    await after.open();
    // The job is queued again; the idle rule (FR-56) ends it once no more
    // audio arrives, which the engine does — the store only hands it back.
    assert.equal((await after.get(make_job(1).id))!.status, JobStatus.QUEUED);
  });
});
