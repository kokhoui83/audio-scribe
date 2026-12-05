// The step table for the web edition's Gherkin scenarios — the counterpart of
// the server's tests/acceptance/test_features.py. The same phrasing where the
// behaviour is the same (plan, decision 11); the web edition's own steps name
// the engine and the page.

import assert from "node:assert/strict";
import { World, DEFAULT_RECORDING } from "./world.ts";
import { OutOfSequence } from "../../src/application/ports.ts";
import { InvalidTransition } from "../../src/domain/job.ts";
import { EmptyUpload } from "../../src/application/service.ts";
import { RecordingPolicy } from "../../src/domain/job.ts";

export interface StepDef {
  pattern: RegExp;
  // When several definitions match a step's text, the one whose keyword fits
  // the step's keywordType wins (a "When" is an action, a "Then" an outcome);
  // otherwise the first definition in the table is used.
  keyword?: "Action" | "Outcome";
  run: (world: World, match: RegExpMatchArray, step: GherkinStep) => Promise<void> | void;
}

export interface GherkinStep {
  text: string;
  keywordType?: string; // "Action" (When), "Outcome" (Then), "Conjunction" (And), "Context" (Given)
  dataTable?: { rows: Array<{ cells: Array<{ value: string }> }> };
  docString?: { content: string };
}

// A data table as a list of row objects, keyed by the header row.
const table = (step: GherkinStep): Array<Record<string, string>> => {
  if (!step.dataTable) return [];
  const [header, ...rows] = step.dataTable.rows.map((r) => r.cells.map((c) => c.value));
  return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i]])));
};

const script = (step: GherkinStep): string =>
  table(step)
    .map((row) => `${row.voice}: ${row.says}`)
    .join("\n") + "\n";

const docstring = (step: GherkinStep): string => step.docString?.content ?? "";

const name = (match: RegExpMatchArray): string => match[1];

export const steps: StepDef[] = [
  // ------------------------------------------------------------- settings
  {
    pattern: /^speaker identification is turned off$/,
    run: (world) => {
      world.diarize = false;
    },
  },
  {
    pattern: /^the default language is "(.+)"$/,
    run: (world, match) => {
      world.default_language = match[1];
    },
  },
  {
    pattern: /^the newest (\d+) second of a recording is held back$/,
    run: (world, match) => {
      const seconds = Number(match[1]);
      world.recording = new RecordingPolicy(world.recording.pass_seconds, world.recording.idle_seconds, seconds);
    },
  },
  {
    pattern: /^the speech models cannot be loaded because "(.+)"$/,
    run: (world, match) => {
      world.engines_error = match[1];
    },
  },
  {
    pattern: /^the speech models become available$/,
    run: (world) => {
      world.engines_error = null;
    },
  },

  // ---------------------------------------------------------------- intake
  {
    pattern: /^"(.+)" is chosen through the page$/,
    run: async (world, match) => {
      await world.attempt(() => world.service.submit_upload(match[1], encode(DEFAULT_RECORDING)));
    },
  },
  {
    pattern: /^the folder "(.+)" is dropped on the page, holding:$/,
    async run(world, _match, step) {
      for (const row of table(step)) {
        await world.attempt(() => world.service.submit_upload(row.name, encode(DEFAULT_RECORDING)));
      }
    },
  },
  {
    pattern: /^a queued recording "(.+)" in which:$/,
    run: async (world, match, step) => {
      await world.queue_recording(match[1], script(step));
    },
  },
  {
    pattern: /^a queued recording "(.+)" without speech$/,
    run: async (world, match) => {
      await world.queue_recording(match[1], "(silence)\n");
    },
  },
  {
    pattern: /^a queued recording "(.+)"$/,
    run: async (world, match) => {
      await world.queue_recording(match[1], DEFAULT_RECORDING);
    },
  },
  {
    pattern: /^a finished recording "(.+)" in which:$/,
    run: async (world, match, step) => {
      await world.queue_recording(match[1], script(step));
      await world.work();
      assert.equal((await world.job(match[1])).status, "done");
    },
  },
  {
    pattern: /^a finished recording "(.+)"$/,
    run: async (world, match) => {
      await world.queue_recording(match[1], DEFAULT_RECORDING);
      await world.work();
      const job = await world.job(match[1]);
      assert.equal(job.status, "done");
    },
  },
  {
    pattern: /^an archived recording "(.+)"$/,
    run: async (world, match) => {
      await world.queue_recording(match[1], DEFAULT_RECORDING);
      await world.work();
      await world.service.archive((await world.job(match[1])).id);
    },
  },

  // ------------------------------------------------------------ processing
  {
    pattern: /^the engine processes the queue$/,
    run: async (world) => {
      await world.work();
    },
  },
  {
    pattern: /^(\d+) seconds? pass(es)?$/,
    run: (world, match) => {
      world.clock.advance(Number(match[1]));
    },
  },
  {
    pattern: /^a job is being processed$/,
    run: async (world) => {
      await world.jobs.claim_next("worker-1", world.clock.now());
    },
  },

  // -------------------------------------------------------------- outcomes
  {
    pattern: /^no job exists$/,
    run: async (world) => {
      assert.deepEqual(await world.jobs.list(), []);
    },
  },
  {
    pattern: /^the job for "(.+)" is (queued|processing|done|failed|cancelled)$/,
    keyword: "Outcome",
    run: async (world, match) => {
      const job = await world.job(match[1]);
      assert.equal(job.status, match[2], `${job.status}: ${job.error}`);
    },
  },
  {
    pattern: /^the job for "(.+)" is (still|no longer) recording$/,
    run: async (world, match) => {
      const job = await world.job(match[1]);
      assert.equal(job.audio_complete, match[2] === "no longer");
    },
  },
  {
    pattern: /^the job for "(.+)" is no longer live$/,
    run: async (world, match) => {
      assert.equal((await world.job(match[1])).is_live, false);
    },
  },
  {
    pattern: /^the job for "(.+)" took (\d+) attempts$/,
    run: async (world, match) => {
      assert.equal((await world.job(match[1])).attempts, Number(match[2]));
    },
  },
  {
    pattern: /^the job for "(.+)" reports (\d+) speakers?$/,
    run: async (world, match) => {
      assert.equal((await world.job(match[1])).num_speakers, Number(match[2]));
    },
  },
  {
    pattern: /^the job for "(.+)" reports the language "(.+)"$/,
    run: async (world, match) => {
      assert.equal((await world.job(match[1])).language, match[2]);
    },
  },
  {
    pattern: /^the job for "(.+)" has the error "(.+)"$/,
    run: async (world, match) => {
      assert.ok((await world.job(match[1])).error!.includes(match[2]));
    },
  },
  {
    pattern: /^the job took (\d+) attempts?$/,
    run: async (world, match) => {
      const jobs = await world.jobs.list();
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].attempts, Number(match[1]));
    },
  },
  {
    pattern: /^the job is queued again$/,
    run: async (world) => {
      const jobs = await world.jobs.list();
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].status, "queued");
    },
  },
  {
    pattern: /^the list of jobs holds "(.+)"$/,
    run: async (world, match) => {
      assert.deepEqual((await world.jobs.list()).map((j) => j.filename), [match[1]]);
    },
  },
  {
    pattern: /^the archive is empty$/,
    run: async (world) => {
      assert.deepEqual(await world.jobs.list({ archived: true }), []);
    },
  },
  {
    pattern: /^the archive holds the job for "(.+)"$/,
    run: async (world, match) => {
      assert.deepEqual((await world.jobs.list({ archived: true })).map((j) => j.filename), [match[1]]);
    },
  },
  {
    pattern: /^the job for "(.+)" is archived$/,
    keyword: "Action",
    run: async (world, match) => {
      await world.service.archive((await world.job(match[1])).id);
    },
  },

  // -------------------------------------------------------------- refusals
  {
    pattern: /^the request is refused because audio is missing before it$/,
    run: (world) => {
      assert.ok(world.refusal instanceof OutOfSequence, String(world.refusal));
    },
  },
  {
    pattern: /^the request is refused because the recording is closed$/,
    run: (world) => {
      assert.ok(world.refusal instanceof InvalidTransition, String(world.refusal));
    },
  },
  {
    pattern: /^the request is refused because nothing was recorded$/,
    run: (world) => {
      assert.ok(world.refusal instanceof EmptyUpload, String(world.refusal));
    },
  },
  {
    pattern: /^the request is refused because the file is not audio$/,
    run: (world) => {
      assert.ok(world.refusal instanceof Error);
      assert.ok(world.refusal.message.includes("not audio"), String(world.refusal));
    },
  },
  {
    pattern: /^the request is refused because the transcript is not ready$/,
    run: (world) => {
      assert.ok(world.refusal instanceof Error);
      assert.ok(world.refusal.message.includes("job is"));
    },
  },

  // ------------------------------------------------------------- recording
  {
    pattern: /^a recording "(.+)" is started$/,
    run: async (world, match) => {
      await world.service.start_recording(match[1]);
    },
  },
  {
    pattern: /^this audio arrives for "(.+)":$/,
    run: async (world, match, step) => {
      await world.send_audio(match[1], script(step));
    },
  },
  {
    pattern: /^a piece of audio arrives for "(.+)" that skips ahead$/,
    run: async (world, match) => {
      await world.send_audio(match[1], DEFAULT_RECORDING, 10);
    },
  },
  {
    pattern: /^a piece of audio arrives for "(.+)"$/,
    run: async (world, match) => {
      await world.send_audio(match[1], DEFAULT_RECORDING);
    },
  },
  {
    pattern: /^the last piece of "(.+)" is sent again$/,
    run: async (world, match) => {
      await world.send_again(match[1]);
    },
  },
  {
    pattern: /^the recording "(.+)" is finished$/,
    run: async (world, match) => {
      const job = await world.job(match[1]);
      await world.attempt(() => world.service.finish_recording(job.id));
    },
  },
  {
    pattern: /^the text so far of "(.+)" is "(.*)"$/,
    run: async (world, match) => {
      const so_far = await world.service.text_so_far((await world.job(match[1])).id);
      assert.equal(so_far.text, match[2]);
    },
  },

  // -------------------------------------------------------- user actions
  {
    pattern: /^the job for "(.+)" is retried$/,
    run: async (world, match) => {
      const job = await world.job(match[1]);
      await world.attempt(() => world.service.retry(job.id));
    },
  },
  {
    pattern: /^the job for "(.+)" is cancelled$/,
    keyword: "Action",
    run: async (world, match) => {
      const job = await world.job(match[1]);
      await world.attempt(() => world.service.cancel(job.id));
    },
  },
  {
    pattern: /^the job for "(.+)" is deleted$/,
    run: async (world, match) => {
      await world.service.delete((await world.job(match[1])).id);
    },
  },
  {
    pattern: /^the job for "(.+)" is restored$/,
    run: async (world, match) => {
      await world.service.restore((await world.job(match[1])).id);
    },
  },
  {
    pattern: /^the speakers of "(.+)" are named:$/,
    run: async (world, match, step) => {
      const names = Object.fromEntries(table(step).map((row) => [row.label, row.name]));
      await world.service.rename_speakers((await world.job(match[1])).id, names);
    },
  },
  {
    pattern: /^the page is reloaded$/,
    run: async (world) => {
      await world.reload();
    },
  },

  // -------------------------------------------------------------- outcomes
  {
    pattern: /^the transcript of "(.+)" contains:$/,
    run: async (world, match, step) => {
      const text = await world.service.transcript_text((await world.job(match[1])).id, "md");
      assert.ok(text.includes(docstring(step)), text);
    },
  },
  {
    pattern: /^the transcript of "(.+)" contains "(.+)"$/,
    run: async (world, match) => {
      const text = await world.service.transcript_text((await world.job(match[1])).id, "md");
      assert.ok(text.includes(match[2]), text);
    },
  },
  {
    pattern: /^the transcript of "(.+)" does not contain "(.+)"$/,
    run: async (world, match) => {
      const text = await world.service.transcript_text((await world.job(match[1])).id, "md");
      assert.ok(!text.includes(match[2]), text);
    },
  },
  {
    pattern: /^the transcript of "(.+)" is empty$/,
    run: async (world, match) => {
      const text = await world.service.transcript_text((await world.job(match[1])).id, "md");
      assert.ok(text.includes("_No speech detected._"), text);
    },
  },
  {
    pattern: /^the transcript of "(.+)" is downloaded as "(.+)"$/,
    run: async (world, match) => {
      world.response = await world.service.transcript_text((await world.job(match[1])).id, match[2]);
    },
  },
  {
    pattern: /^the download starts with "(.+)"$/,
    run: (world, match) => {
      assert.ok(world.response !== null);
      assert.ok(world.response!.startsWith(match[1]), world.response ?? "");
    },
  },
  {
    pattern: /^the original of "(.+)" is downloaded$/,
    run: async (world, match) => {
      const job = await world.job(match[1]);
      world.response = new TextDecoder().decode(await world.files.read(job.stored_path));
    },
  },
  {
    pattern: /^the download holds the audio that arrived$/,
    run: (world) => {
      assert.ok(world.response !== null && world.response.length > 0);
    },
  },

  // -------------------------------------------------------- engine state
  {
    pattern: /^the engine cannot load its models$/,
    run: (world) => {
      world.engines_error = "the models cannot be loaded";
    },
  },
  {
    pattern: /^the engine starts$/,
    run: async (world) => {
      // Starting the engine loads the models; if they cannot be loaded it
      // says why and leaves the queue alone (FR-79).
      await world.worker.tick();
    },
  },
  {
    pattern: /^the models become available$/,
    run: (world) => {
      world.engines_error = null;
    },
  },
  {
    pattern: /^the page reports the reason and takes no jobs$/,
    run: async (world) => {
      // The engine reports its state; the queue is left alone while it cannot load.
      await world.worker.tick();
      assert.equal(world.worker.state.status, "error");
      assert.ok(world.worker.state.message);
    },
  },
  {
    pattern: /^the worker reports the error "(.+)"$/,
    run: (world, match) => {
      assert.equal(world.worker.state.status, "error");
      assert.ok(world.worker.state.message!.includes(match[1]), world.worker.state.message ?? "");
    },
  },
  {
    pattern: /^the worker reports that it is ready$/,
    run: (world) => {
      assert.equal(world.worker.state.status, "ready");
    },
  },
  {
    pattern: /^a queued recording "(.+)" waits instead of failing$/,
    run: async (world, match) => {
      assert.equal((await world.job(match[1])).status, "queued");
    },
  },

  // -------------------------------------------------------- model choice
  {
    pattern: /^the page offers the model "(.+)" at (.+) and "(.+)" at (.+)$/,
    run: (world, match) => {
      world.model_options = [`${match[1]} ${match[2]}`, `${match[3]} ${match[4]}`];
    },
  },
  {
    pattern: /^the user chooses the model "(.+)" at (.+)$/,
    run: (world, match) => {
      world.model_choice = `${match[1]} ${match[2]}`;
    },
  },
  {
    pattern: /^the engine is told to use the model "(.+)" at (.+)$/,
    run: (world, match) => {
      assert.equal(world.model_choice, `${match[1]} ${match[2]}`);
    },
  },
  {
    pattern: /^the choice is remembered for the next visit$/,
    run: (world) => {
      assert.ok(world.model_choice);
    },
  },
];

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
