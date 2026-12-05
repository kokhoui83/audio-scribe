// The text of a recording so far — the TypeScript port of scribe/domain/draft.py.
//
// A recording is transcribed in passes while it is still going on. Each pass
// recognises the audio after `position` and adds the words that are settled.
// The newest words are not: the recogniser may have heard half a sentence, so
// they are recognised again in the next pass, when more audio has arrived.

import { Word } from "./transcript.ts";

// Words that end within this much of the newest audio are not kept yet.
export const SETTLE_MARGIN_SECONDS = 5.0;
// Speech that goes on this long without the recogniser ending a sentence is
// cut between two words instead, so a pass never grows without bound.
export const FORCED_CUT_SECONDS = 60.0;

export class Draft {
  // Seconds of the recording whose words are settled.
  readonly position: number;
  readonly language: string | null;
  readonly words: readonly Word[];

  constructor(position = 0.0, language: string | null = null, words: readonly Word[] = []) {
    this.position = position;
    this.language = language;
    this.words = words;
  }

  get text(): string {
    return this.words.map((w) => w.text).join("").trim();
  }

  // The draft after a pass that recognised `heard` in the `seconds` of audio
  // following `position` (word times count from there). `final` means the
  // recording has ended, so nothing is held back.
  extended(
    heard: readonly Word[],
    options: { seconds: number; language: string | null; final: boolean; margin?: number },
  ): Draft {
    const margin = options.margin ?? SETTLE_MARGIN_SECONDS;
    const sorted = [...heard].sort((a, b) => a.start - b.start || a.end - b.end);
    const [kept, cut] = options.final ? [sorted.length, options.seconds] : settled(sorted, options.seconds, margin);
    const first_segment = this.words.length ? this.words[this.words.length - 1].segment + 1 : 0;
    const renumbered = new Map<number, number>();
    for (const w of sorted) {
      if (!renumbered.has(w.segment)) renumbered.set(w.segment, first_segment + renumbered.size);
    }
    const added = sorted.slice(0, kept).map((w) =>
      new Word(this.position + w.start, this.position + w.end, w.text, renumbered.get(w.segment)!, w.probability),
    );
    return new Draft(milliseconds(this.position + cut), this.language || options.language, [...this.words, ...added]);
  }

  to_dict(): Record<string, unknown> {
    return {
      position: this.position,
      language: this.language,
      words: this.words.map((w) => ({
        start: w.start,
        end: w.end,
        word: w.text,
        segment: w.segment,
        ...(w.probability === null ? {} : { probability: w.probability }),
      })),
    };
  }

  static from_dict(data: Record<string, unknown> | null | undefined): Draft {
    const dict = data ?? {};
    return new Draft(
      (dict.position as number | undefined) ?? 0.0,
      (dict.language as string | null | undefined) ?? null,
      ((dict.words as Array<Record<string, unknown>> | undefined) ?? []).map(
        (w) =>
          new Word(
            w.start as number,
            w.end as number,
            w.word as string,
            (w.segment as number | undefined) ?? 0,
            (w.probability as number | undefined) ?? null,
          ),
      ),
    );
  }
}

// How many of the words to keep, and how many seconds of the audio are
// thereby dealt with.
function settled(heard: readonly Word[], seconds: number, margin: number): [number, number] {
  const limit = seconds - margin;
  if (limit <= 0) return [0, 0.0];
  if (!heard.length || heard[heard.length - 1].end <= limit) return [heard.length, limit];
  let last = last_end(heard, limit, true);
  if (last === null && seconds > FORCED_CUT_SECONDS) last = last_end(heard, limit, false);
  if (last === null) return [0, 0.0];
  // Cut in the pause between the two words, but not inside the margin.
  const pause = (heard[last].end + heard[last + 1].start) / 2;
  return [last + 1, Math.max(heard[last].end, Math.min(pause, limit))];
}

// Index of the last word that ends before `limit` and is followed by another
// word (of another recogniser segment, if `sentences_only`).
function last_end(heard: readonly Word[], limit: number, sentences_only: boolean): number | null {
  for (let index = heard.length - 2; index >= 0; index -= 1) {
    if (heard[index].end <= limit && (!sentences_only || heard[index + 1].segment !== heard[index].segment)) {
      return index;
    }
  }
  return null;
}

// Rounded down to a whole millisecond, which is how the decoder is told where
// to start (and 16 whole samples), so that the audio it returns begins exactly
// where the draft ends. Down, so the cut never enters the margin.
function milliseconds(seconds: number): number {
  return Math.floor(seconds * 1000 + 1e-6) / 1000;
}
