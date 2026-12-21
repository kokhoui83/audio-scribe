// The life of a job: queued -> processing -> done / failed / cancelled.
// The TypeScript port of tests/unit/test_job.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Draft } from "../../src/domain/draft.ts";
import {
  InvalidTransition,
  Job,
  JobStatus,
  NotOwner,
  RECORDING,
  RetryPolicy,
} from "../../src/domain/job.ts";
import { Word } from "../../src/domain/transcript.ts";
import { approx, throwsWith } from "./support.ts";

const T0 = Date.parse("2026-01-01T12:00:00Z") / 1000;
const POLICY = new RetryPolicy(3, 30);
const COMPLETION = { outputs: [] as string[], stored_path: "x", duration_s: 1, language: "en", num_speakers: 0 };

const new_job = (overrides: Record<string, unknown> = {}) =>
  Job.submit({
    job_id: "j1",
    filename: "call.mp3",
    source: "folder",
    stored_path: ".work/j1/call.mp3",
    size_bytes: 10,
    now: T0,
    max_attempts: 3,
    ...(overrides as object),
  });

const started_job = (worker = "w1", overrides: Record<string, unknown> = {}) => {
  const job = new_job(overrides);
  job.start(worker, T0);
  return job;
};

test("a new job is queued and runnable at once", () => {
  const job = new_job();
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.attempts, 0);
  assert.ok(job.is_runnable(T0));
});

test("starting takes the lease and counts an attempt", () => {
  const job = started_job("w1");
  assert.equal(job.status, JobStatus.PROCESSING);
  assert.equal(job.locked_by, "w1");
  assert.equal(job.attempts, 1);
  assert.equal(job.heartbeat_at, T0);
  assert.equal(job.started_at, T0);
});

test("a job that is not queued cannot be started", () => {
  const job = started_job();
  throwsWith(() => job.start("w2", T0), InvalidTransition);
});

test("a job waiting for its retry delay is not runnable", () => {
  const job = started_job();
  job.fail("w1", T0, "boom", true, POLICY);
  assert.ok(!job.is_runnable(T0 + 29));
  assert.ok(job.is_runnable(T0 + 30));
});

test("renewing updates heartbeat, stage and progress", () => {
  const job = started_job();
  const later = T0 + 10;
  job.renew("w1", later, "transcribing", 0.4);
  assert.equal(job.heartbeat_at, later);
  assert.equal(job.stage, "transcribing");
  assert.equal(job.progress, 0.4);
});

test("only the owner may renew", () => {
  const job = started_job("w1");
  throwsWith(() => job.renew("w2", T0), NotOwner);
});

test("a cancelled job is no longer owned", () => {
  const job = started_job("w1");
  job.cancel(T0);
  throwsWith(() => job.renew("w1", T0), NotOwner);
});

test("completing stores the summary and releases the lease", () => {
  const job = started_job();
  const done_at = T0 + 60;
  job.complete("w1", done_at, { ...COMPLETION, outputs: ["output/call.md"], stored_path: "archive/call.mp3", duration_s: 61.5, num_speakers: 2 });
  assert.equal(job.status, JobStatus.DONE);
  assert.equal(job.locked_by, null);
  assert.equal(job.progress, 1);
  assert.equal(job.finished_at, done_at);
  assert.deepEqual(job.outputs, ["output/call.md"]);
  assert.equal(job.stored_path, "archive/call.mp3");
  assert.equal(job.duration_s, 61.5);
  assert.equal(job.language, "en");
  assert.equal(job.num_speakers, 2);
});

test("a worker that lost the job cannot complete it", () => {
  const job = started_job("w1");
  throwsWith(() => job.complete("w2", T0, COMPLETION), NotOwner);
});

test("a transient failure is requeued with exponential backoff", () => {
  const job = started_job();
  job.fail("w1", T0, "out of memory", true, POLICY);
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.error, "out of memory");
  assert.equal(job.run_after, T0 + 30);
  job.start("w1", job.run_after);
  job.fail("w1", job.heartbeat_at!, "again", true, POLICY);
  assert.equal(job.run_after, job.heartbeat_at! + 60);
});

test("the last attempt fails for good", () => {
  const job = new_job({ max_attempts: 2 });
  for (let i = 0; i < 2; i += 1) {
    job.start("w1", job.run_after);
    job.fail("w1", job.run_after, "boom", true, POLICY);
  }
  assert.equal(job.status, JobStatus.FAILED);
  assert.notEqual(job.finished_at, null);
});

test("a permanent failure is not retried", () => {
  const job = started_job();
  job.fail("w1", T0, "not an audio file", false, POLICY);
  assert.equal(job.status, JobStatus.FAILED);
});

test("only the owner may fail a job", () => {
  const job = started_job("w1");
  throwsWith(() => job.fail("w2", T0, "boom", true, POLICY), NotOwner);
});

test("a lease expires when the heartbeat is too old", () => {
  const job = started_job();
  assert.ok(!job.lease_expired(T0 + 120, 120));
  assert.ok(job.lease_expired(T0 + 121, 120));
});

test("only processing jobs have a lease", () => {
  assert.ok(!new_job().lease_expired(T0 + 86400, 120));
});

test("an expired lease requeues the job immediately", () => {
  const job = started_job();
  job.expire_lease(T0 + 300);
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.locked_by, null);
  assert.ok(job.is_runnable(T0 + 300));
  assert.ok(job.error!.includes("stopped responding"));
});

test("an expired lease on the last attempt fails the job", () => {
  const job = started_job("w1", { max_attempts: 1 });
  job.expire_lease(T0 + 300);
  assert.equal(job.status, JobStatus.FAILED);
});

test("releasing requeues without spending an attempt", () => {
  const job = started_job();
  job.release("w1", T0);
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.attempts, 0);
  assert.equal(job.locked_by, null);
});

for (const [name, make] of [["queued", new_job], ["processing", started_job]] as const) {
  test(`${name} jobs can be cancelled`, () => {
    const job = make();
    job.cancel(T0);
    assert.equal(job.status, JobStatus.CANCELLED);
    assert.equal(job.locked_by, null);
  });
}

test("a finished job cannot be cancelled", () => {
  const job = started_job();
  job.fail("w1", T0, "x", false, POLICY);
  throwsWith(() => job.cancel(T0), InvalidTransition);
});

for (const end of ["done", "failed", "cancelled"] as const) {
  test(`a job that has ended (${end}) can be archived and put back`, () => {
    const job = started_job();
    if (end === "done") job.complete("w1", T0, COMPLETION);
    else if (end === "failed") job.fail("w1", T0, "x", false, POLICY);
    else job.cancel(T0);
    job.archive(T0);
    assert.equal(job.archived_at, T0);
    job.restore();
    assert.equal(job.archived_at, null);
  });
}

for (const [name, make] of [["queued", new_job], ["processing", started_job]] as const) {
  test(`a ${name} job cannot be archived`, () => {
    const job = make();
    throwsWith(() => job.archive(T0), InvalidTransition, /archive a job that is/);
  });
}

test("an archived job cannot be run again until it is put back", () => {
  const job = started_job();
  job.cancel(T0);
  job.archive(T0);
  throwsWith(() => job.retry(T0), InvalidTransition, /archived/);
  job.restore();
  job.retry(T0);
  assert.equal(job.status, JobStatus.QUEUED);
});

test("retrying resets attempts and requeues", () => {
  const job = started_job();
  job.fail("w1", T0, "x", false, POLICY);
  job.retry(T0);
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.attempts, 0);
  assert.equal(job.error, null);
  assert.ok(job.is_runnable(T0));
});

test("a job in flight cannot be retried", () => {
  throwsWith(() => started_job().retry(T0), InvalidTransition);
});

test("relocating records where the original now lives", () => {
  const job = new_job();
  job.relocate("archive/call.mp3");
  assert.equal(job.stored_path, "archive/call.mp3");
});

test("speaker names are trimmed and blank ones dropped", () => {
  const job = new_job();
  job.rename_speakers({ "Speaker 1": "  Alice ", "Speaker 2": "  " });
  assert.deepEqual(job.speaker_names, { "Speaker 1": "Alice" });
});

// ------------------------------------------------------------- recordings

const new_recording = (overrides: Record<string, unknown> = {}) =>
  new_job({ filename: "standup.webm", source: RECORDING, size_bytes: 0, audio_complete: false, ...overrides });

const SOME_TEXT = new Draft(4.0, "en", [new Word(0.0, 1.0, " Hello.")]);
const IDLE = 120;

test("an ordinary job has all its audio from the start", () => {
  const job = new_job();
  assert.ok(job.audio_complete);
  assert.ok(!job.is_recording);
});

test("a recording is queued at once although its audio is still arriving", () => {
  const job = new_recording();
  assert.ok(job.is_recording);
  assert.ok(!job.audio_complete);
  assert.ok(job.is_runnable(T0));
  assert.equal(job.audio_at, T0);
});

test("arriving audio is noted", () => {
  const job = new_recording();
  const later = T0 + 5;
  job.receive_audio(later, 4096);
  assert.equal(job.size_bytes, 4096);
  assert.equal(job.audio_at, later);
});

test("audio is also accepted while a worker holds the job", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.receive_audio(T0, 1);
  assert.equal(job.size_bytes, 1);
});

test("a recording is live only while it can still receive audio", () => {
  const job = new_recording();
  assert.ok(job.is_live);
  job.start("w1", T0);
  assert.ok(job.is_live);
  job.fail("w1", T0, "boom", false, new RetryPolicy(1));
  assert.ok(!job.is_live);
});

test("a cancelled recording is not live", () => {
  const job = new_recording();
  job.cancel(T0);
  assert.ok(!job.is_live);
});

for (const [name, close] of [["cancel", (j: Job) => j.cancel(T0)], ["finish", (j: Job) => j.finish_recording(T0)]] as const) {
  test(`a closed recording (${name}) accepts no more audio`, () => {
    const job = new_recording();
    close(job);
    throwsWith(() => job.receive_audio(T0, 1), InvalidTransition);
  });
}

test("an ordinary job accepts no audio", () => {
  throwsWith(() => new_job().receive_audio(T0, 1), InvalidTransition);
});

test("finishing makes a waiting recording runnable at once", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.pause("w1", T0, T0 + 30);
  job.finish_recording(T0 + 1);
  assert.ok(job.audio_complete);
  assert.ok(job.is_runnable(T0 + 1));
});

test("a recording can only be finished once", () => {
  const job = new_recording();
  job.finish_recording(T0);
  throwsWith(() => job.finish_recording(T0), InvalidTransition);
});

test("a recording is stalled when no audio arrived for too long", () => {
  const job = new_recording();
  job.receive_audio(T0 + 10, 1);
  assert.ok(!job.audio_stalled(T0 + 130, IDLE));
  assert.ok(job.audio_stalled(T0 + 131, IDLE));
});

test("a finished recording is never stalled", () => {
  const job = new_recording();
  job.finish_recording(T0);
  assert.ok(!job.audio_stalled(T0 + 86400, IDLE));
});

test("a checkpoint stores the text so far and the length heard", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.checkpoint("w1", SOME_TEXT, 9.0);
  assert.equal(job.draft, SOME_TEXT);
  assert.equal(job.duration_s, 9.0);
});

test("only the owner may checkpoint or pause", () => {
  const job = new_recording();
  job.start("w1", T0);
  throwsWith(() => job.checkpoint("w2", SOME_TEXT, 9.0), NotOwner);
  throwsWith(() => job.pause("w2", T0, T0), NotOwner);
});

test("pausing requeues for later without spending an attempt", () => {
  const job = new_recording();
  job.start("w1", T0);
  const resume_at = T0 + 30;
  job.pause("w1", T0, resume_at);
  assert.equal(job.status, JobStatus.QUEUED);
  assert.equal(job.attempts, 0);
  assert.equal(job.locked_by, null);
  assert.ok(!job.is_runnable(T0));
  assert.ok(job.is_runnable(resume_at));
});

test("pausing a recording that ended meanwhile does not delay it", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.finish_recording(T0);
  job.pause("w1", T0, T0 + 30);
  assert.ok(job.is_runnable(T0));
});

test("a crash between passes still counts as an attempt", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.pause("w1", T0, T0);
  job.start("w1", T0);
  job.expire_lease(T0 + 300);
  assert.equal(job.attempts, 1);
  assert.equal(job.status, JobStatus.QUEUED);
});

test("completing a recording clears the text so far", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.finish_recording(T0);
  job.complete("w1", T0, COMPLETION);
  assert.deepEqual(job.draft, new Draft());
});

test("running a recording again starts from the beginning with what was recorded", () => {
  const job = new_recording();
  job.start("w1", T0);
  job.checkpoint("w1", SOME_TEXT, 9.0);
  job.cancel(T0);
  job.retry(T0);
  assert.deepEqual(job.draft, new Draft());
  assert.ok(job.audio_complete);
});

test("running an ordinary job again leaves its draft alone", () => {
  const job = started_job();
  job.cancel(T0);
  job.retry(T0);
  assert.equal(job.draft, null);
});

// approx is imported for the draft tests' sake; keep the reference honest.
void approx;
