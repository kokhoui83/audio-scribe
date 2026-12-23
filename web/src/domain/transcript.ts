// Transcripts, and how one is assembled from recognised words and speaker
// turns — the TypeScript port of scribe/domain/transcript.py. Names mirror
// the Python module so the two stay diffable (mapping table: the design
// document). Instants and durations are plain numbers (seconds since the
// epoch / seconds), the counterpart of Python's datetime and timedelta.

// A new paragraph starts at a recogniser segment boundary after this much
// silence, or once the paragraph has grown past this many characters.
export const PARAGRAPH_GAP_SECONDS = 1.5;
export const PARAGRAPH_MAX_CHARS = 500;

// A recognised word. `text` keeps its leading space (if the language has
// one), so words concatenate back into the original text.
export class Word {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  // Index of the recogniser segment (roughly a sentence) the word came from.
  readonly segment: number;
  readonly probability: number | null;

  constructor(start: number, end: number, text: string, segment = 0, probability: number | null = null) {
    this.start = start;
    this.end = end;
    this.text = text;
    this.segment = segment;
    this.probability = probability;
  }
}

export class SpeakerTurn {
  readonly start: number;
  readonly end: number;
  readonly speaker: string;

  constructor(start: number, end: number, speaker: string) {
    this.start = start;
    this.end = end;
    this.speaker = speaker;
  }
}

// A paragraph spoken by one speaker.
export class Segment {
  readonly start: number;
  readonly end: number;
  readonly speaker: string | null;
  readonly words: readonly Word[];

  constructor(start: number, end: number, speaker: string | null, words: readonly Word[]) {
    this.start = start;
    this.end = end;
    this.speaker = speaker;
    this.words = words;
  }

  get text(): string {
    return this.words.map((w) => w.text).join("").trim();
  }
}

export class Transcript {
  readonly file: string;
  readonly language: string | null;
  readonly duration: number;
  readonly speakers: readonly string[];
  readonly segments: readonly Segment[];
  readonly created: string | null;

  constructor(
    file: string,
    language: string | null,
    duration: number,
    speakers: readonly string[],
    segments: readonly Segment[],
    created: string | null = null,
  ) {
    this.file = file;
    this.language = language;
    this.duration = duration;
    this.speakers = speakers;
    this.segments = segments;
    this.created = created;
  }

  with_speaker_names(names: Record<string, string> | null): Transcript {
    const clean: Record<string, string> = {};
    for (const [label, name] of Object.entries(names ?? {})) {
      if (name && name.trim()) clean[label] = name.trim();
    }
    if (!Object.keys(clean).length) return this;
    return new Transcript(
      this.file,
      this.language,
      this.duration,
      this.speakers.map((s) => clean[s] ?? s),
      this.segments.map((s) => (s.speaker ? new Segment(s.start, s.end, clean[s.speaker] ?? s.speaker, s.words) : s)),
      this.created,
    );
  }

  to_dict(): Record<string, unknown> {
    return {
      file: this.file,
      language: this.language,
      duration: this.duration,
      created: this.created,
      speakers: [...this.speakers],
      segments: this.segments.map((s) => ({
        start: s.start,
        end: s.end,
        speaker: s.speaker,
        text: s.text,
        words: s.words.map((w) => ({
          start: w.start,
          end: w.end,
          word: w.text,
          ...(w.probability === null ? {} : { probability: w.probability }),
        })),
      })),
    };
  }

  static from_dict(data: Record<string, unknown>): Transcript {
    const segments = (data.segments as Array<Record<string, unknown>> | undefined) ?? [];
    return new Transcript(
      data.file as string,
      (data.language as string | null) ?? null,
      (data.duration as number | undefined) ?? 0.0,
      ((data.speakers as string[] | undefined) ?? []).map((s) => s),
      segments.map(
        (s) =>
          new Segment(
            s.start as number,
            s.end as number,
            (s.speaker as string | null) ?? null,
            ((s.words as Array<Record<string, unknown>> | undefined) ?? []).map(
              (w) => new Word(w.start as number, w.end as number, w.word as string, 0, (w.probability as number | undefined) ?? null),
            ),
          ),
      ),
      (data.created as string | null) ?? null,
    );
  }
}

// `turns=null` means speakers were not identified at all.
export function build_transcript(
  words: Iterable<Word>,
  turns: readonly SpeakerTurn[] | null,
  options: { file: string; language: string | null; duration: number; created?: string | null },
): Transcript {
  const sorted = [...words].sort((a, b) => a.start - b.start || a.end - b.end);
  const raw_speakers = attribute(sorted, [...(turns ?? [])].sort((a, b) => a.start - b.start || a.end - b.end));
  const labels = new Map<string, string>();
  const segments: Segment[] = [];
  let current: Word[] = [];
  let current_speaker: string | null = null;

  const close = () => {
    if (current.length && current.map((w) => w.text).join("").trim()) {
      segments.push(
        new Segment(
          current[0].start,
          Math.max(...current.map((w) => w.end)),
          current_speaker,
          current,
        ),
      );
    }
  };

  sorted.forEach((word, index) => {
    const raw = raw_speakers[index];
    let speaker: string | null = null;
    if (raw !== null) {
      if (!labels.has(raw)) labels.set(raw, `Speaker ${labels.size + 1}`);
      speaker = labels.get(raw)!;
    }
    if (current.length && (speaker !== current_speaker || paragraph_break(current, word))) {
      close();
      current = [];
    }
    current_speaker = speaker;
    current.push(
      new Word(
        round3(word.start),
        round3(Math.max(word.end, word.start)),
        word.text,
        word.segment,
        word.probability === null ? null : round3(word.probability),
      ),
    );
  });
  close();
  const used = new Set(segments.map((s) => s.speaker));
  return new Transcript(
    options.file,
    options.language,
    round3(options.duration),
    [...labels.values()].filter((label) => used.has(label)),
    segments,
    options.created ?? null,
  );
}

function paragraph_break(paragraph: readonly Word[], nxt: Word): boolean {
  const last = paragraph[paragraph.length - 1];
  if (nxt.segment === last.segment) return false;
  return nxt.start - last.end > PARAGRAPH_GAP_SECONDS || paragraph.map((w) => characters(w.text)).reduce((a, b) => a + b, 0) > PARAGRAPH_MAX_CHARS;
}

// The length in characters, as Python's len() counts it: .length counts UTF-16
// code units, so an emoji would count twice (FR-84).
export function characters(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

// For each word, the speaker whose turns overlap it the most; a word that
// falls in a gap takes the nearest turn.
function attribute(words: readonly Word[], turns: readonly SpeakerTurn[]): (string | null)[] {
  if (!turns.length) return words.map(() => null);
  const result: (string | null)[] = [];
  let i = 0;
  for (const w of words) {
    const start = w.start;
    const end = Math.max(w.end, w.start);
    while (i < turns.length - 1 && turns[i].end <= start) i += 1;
    const overlap = new Map<string, number>();
    let j = i;
    while (j < turns.length && turns[j].start < end) {
      const shared = Math.min(end, turns[j].end) - Math.max(start, turns[j].start);
      if (shared > 0) overlap.set(turns[j].speaker, (overlap.get(turns[j].speaker) ?? 0.0) + shared);
      j += 1;
    }
    if (overlap.size) {
      let best: string | null = null;
      let bestValue = -Infinity;
      for (const [speaker, value] of overlap) {
        if (value > bestValue) {
          best = speaker;
          bestValue = value;
        }
      }
      result.push(best);
      continue;
    }
    const middle = (start + end) / 2;
    const nearby = turns.slice(Math.max(i - 1, 0), i + 2);
    let nearest = nearby[0];
    let nearestDistance = distance(nearest, middle);
    for (const turn of nearby.slice(1)) {
      const d = distance(turn, middle);
      if (d < nearestDistance) {
        nearest = turn;
        nearestDistance = d;
      }
    }
    result.push(nearest.speaker);
  }
  return result;
}

function distance(turn: SpeakerTurn, moment: number): number {
  if (turn.start <= moment && moment <= turn.end) return 0.0;
  return Math.min(Math.abs(turn.start - moment), Math.abs(turn.end - moment));
}

// Python's round(): banker's rounding, to three places.
function round3(value: number): number {
  if (!Number.isFinite(value)) return value;
  const sign = value < 0 ? -1 : 1;
  const magnitude = Math.abs(value);
  const bits = new ArrayBuffer(8);
  const view = new DataView(bits);
  view.setFloat64(0, magnitude, false);
  const high = view.getUint32(0, false);
  const low = view.getUint32(4, false);
  const exponent = ((high >>> 20) & 0x7ff);
  if (exponent === 0) return 0;
  const mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  let fraction = mantissa;
  if (exponent !== 0) fraction |= 1n << 52n;
  const binary_exponent = exponent - 1023 - 52;
  let numerator: bigint;
  let denominator: bigint;
  if (binary_exponent >= 0) {
    numerator = fraction * 1000n * (1n << BigInt(binary_exponent));
    denominator = 1n;
  } else {
    numerator = fraction * 1000n;
    denominator = 1n << BigInt(-binary_exponent);
  }
  let rounded = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n > denominator || (remainder * 2n === denominator && (rounded & 1n) !== 0n)) {
    rounded += 1n;
  }
  return sign * Number(rounded) / 1000;
}
