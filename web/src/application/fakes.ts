// Test doubles for the things that are slow or need hardware — the TypeScript
// port of tests/fakes.py. A fake "recording" is a text file with one line per
// utterance, `voice: what is said`; the fakes turn it into timed words and
// speaker turns the way real models would. No speech model is ever loaded in
// an automated test (QR-06).

import type { Audio, FileStore, Progress, Recognition, SpeechRecognizer } from "./ports.ts";
import { UnreadableAudio } from "./ports.ts";
import type { Engines } from "./processing.ts";
import { JobOptions } from "../domain/job.ts";
import { SpeakerTurn, Word } from "../domain/transcript.ts";

export const T0 = Date.parse("2026-01-01T12:00:00Z") / 1000;
export const WORD_SECONDS = 0.5;
export const PAUSE_SECONDS = 0.5;
export const NOT_AUDIO = "this is not audio";

export class FakeClock {
  #now: number;
  constructor(start = T0) {
    this.#now = start;
  }
  now(): number {
    return this.#now;
  }
  advance(seconds: number): void {
    this.#now += seconds;
  }
}

// The fake "recording": one line per utterance, `voice: what is said`.
export function recording(...lines: Array<[string, string]>): string {
  return lines.map(([voice, text]) => `${voice}: ${text}`).join("\n") + "\n";
}

export interface FakeAudioShape {
  utterances: Array<[number, number, string, readonly Word[]]>; // start, end, voice, words
  duration: number;
}

export class FakeDecoder {
  #content: (name: string) => string | Promise<string>;

  // The content resolver stands in for the file system: in the tests the
  // files live in an in-memory store keyed by stored path.
  constructor(content: (name: string) => string | Promise<string>) {
    this.#content = content;
  }

  async decode(stored_path: string, start = 0.0): Promise<FakeAudioShape> {
    const whole = this.parse(await this.#content(stored_path), stored_path);
    if (start <= 0) return whole;
    // As a real decoder does: times count from `start`.
    const utterances: FakeAudioShape["utterances"] = whole.utterances
      .filter(([, end]) => end > start)
      .map(([begin, end, voice, words]) => [
        Math.max(begin - start, 0.0),
        end - start,
        voice,
        words.filter((w) => w.start >= start).map((w) => new Word(w.start - start, w.end - start, w.text, w.segment, w.probability)),
      ]);
    return { utterances, duration: Math.max(whole.duration - start, 0.0) };
  }

  parse(content: string, name: string): FakeAudioShape {
    if (content.startsWith(NOT_AUDIO)) throw new UnreadableAudio(`${name} does not contain audio`);
    const utterances: FakeAudioShape["utterances"] = [];
    let t = 0.0;
    for (const line of content.split("\n")) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const voice = line.slice(0, colon).trim();
      const text = line.slice(colon + 1);
      const words: Word[] = [];
      const start = t;
      for (const token of text.split(" ").filter(Boolean)) {
        words.push(new Word(t, t + WORD_SECONDS, ` ${token}`, utterances.length, 0.9));
        t += WORD_SECONDS;
      }
      utterances.push([start, t, voice, words]);
      t += PAUSE_SECONDS;
    }
    return { utterances, duration: Math.max(t, 1.0) };
  }
}

// Simulates the process dying: nothing gets a chance to clean up.
export class WorkerCrash extends Error {
  constructor() {
    super("the worker crashed");
    this.name = "WorkerCrash";
  }
}

export class FakeRecognizer implements SpeechRecognizer {
  failures: string[] = []; // error messages still to throw
  crash = false;
  // Callables run mid-recognition; they receive the progress callback.
  during: Array<(progress: Progress) => void> = [];
  languages_requested: (string | null)[] = [];

  async recognize(audio: Audio, language: string | null, progress: Progress): Promise<Recognition> {
    this.languages_requested.push(language);
    if (this.crash) throw new WorkerCrash();
    if (this.failures.length) throw new Error(this.failures.shift()!);
    for (const hook of this.during) hook(progress);
    progress(0.5);
    progress(1.0);
    const words = (audio as FakeAudioShape).utterances.flatMap(([, , , ws]) => [...ws]);
    return { language: language || "en", words };
  }
}

export class FakeDiarizer {
  options_seen: JobOptions[] = [];

  async diarize(audio: Audio, options: JobOptions, progress: Progress): Promise<readonly SpeakerTurn[]> {
    this.options_seen.push(options);
    progress(1.0);
    return (audio as FakeAudioShape).utterances.map(([start, end, voice]) => new SpeakerTurn(start, end, `voice-${voice}`));
  }
}

// What the microphone "says" when a recording is not a text file: the e2e's
// fake microphone makes a real tone, which is not audio a text decoder can
// read, so it stands in for one sentence (the server's MicrophoneDecoder).
export const MICROPHONE_SAYS = "Hello from the microphone.";

// The engines for the worker's fake mode (engine_options.model === "fake"):
// no speech model is ever loaded (QR-06). The decoder reads the job's file
// from the store; a "recording" text file is parsed as such, and real audio
// (a microphone tone) stands in for one known sentence.
// What the fake engine's failing mode (model "fake-unloadable") reports: the
// e2e's way to show the page a model that cannot be loaded (FR-79).
export const FAKE_LOAD_FAILURE = "the fake speech models cannot be loaded (the failing mode of the tests)";

export function fake_engines(files: FileStore): Engines {
  return {
    decoder: new FakeDecoder(async (name) => {
      const bytes = await files.read(name);
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return recording(["anna", MICROPHONE_SAYS]);
      }
    }),
    recognizer: new FakeRecognizer(),
    diarizer: new FakeDiarizer(),
    device: "cpu",
    speech_model: "fake",
    speaker_model: "fake",
  };
}
