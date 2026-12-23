// Transcript output formats — the TypeScript port of scribe/domain/rendering.py.
// Names mirror the Python module so the two stay diffable (see the mapping table
// in docs/design/web-edition.md).

import { Transcript, characters } from "./transcript.ts";

// format -> media type
export const FORMATS: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  json: "application/json",
  srt: "application/x-subrip",
  vtt: "text/vtt",
};

export const CUE_MAX_CHARS = 84;
export const CUE_MAX_SECONDS = 7.0;
export const CUE_GAP_SECONDS = 1.0;
export const CUE_MIN_SECONDS = 0.5;

export function render(transcript: Transcript, fmt: string, speaker_names?: Record<string, string> | null): string {
  const renderer = RENDERERS[fmt];
  if (!renderer) throw new Error(`unknown format '${fmt}'; choose from ${Object.keys(FORMATS).join(", ")}`);
  return renderer(transcript.with_speaker_names(speaker_names ?? null));
}

export function clock(seconds: number): string {
  const s = Math.trunc(Math.max(seconds, 0));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function timestamp(seconds: number, separator: string): string {
  const ms = round_exact_milliseconds(Math.max(seconds, 0));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(secs, 2)}${separator}${pad(ms % 1000, 3)}`;
}

function round_exact_milliseconds(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const bits = new ArrayBuffer(8);
  const view = new DataView(bits);
  view.setFloat64(0, value, false);
  const high = view.getUint32(0, false);
  const low = view.getUint32(4, false);
  const exponent = (high >>> 20) & 0x7ff;
  if (exponent === 0) return 0;
  const mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  const fraction = mantissa | (1n << 52n);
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
  return Number(rounded);
}

function markdown(t: Transcript): string {
  const lines = [`# ${t.file || "Transcript"}`, "", `- **Duration:** ${clock(t.duration)}`];
  if (t.language) lines.push(`- **Language:** ${t.language}`);
  if (t.speakers.length) lines.push(`- **Speakers:** ${t.speakers.length} (${t.speakers.join(", ")})`);
  if (t.created) lines.push(`- **Transcribed:** ${t.created}`);
  lines.push("", "---", "");
  if (!t.segments.length) lines.push("_No speech detected._", "");
  for (const s of t.segments) {
    const who = s.speaker ? `**${s.speaker}** ` : "";
    lines.push(`${who}\`[${clock(s.start)}]\``, "", s.text, "");
  }
  return lines.join("\n");
}

function plain_text(t: Transcript): string {
  return (
    t.segments
      .map((s) => `[${clock(s.start)}]${s.speaker ? ` ${s.speaker}:` : ""} ${s.text}`)
      .join("\n\n") + "\n"
  );
}

function as_json(t: Transcript): string {
  return JSON.stringify(t.to_dict(), null, 2) + "\n";
}

interface Cue {
  start: number;
  end: number;
  speaker: string | null;
  text: string;
}

// Subtitle-sized pieces: short enough to read, never spanning two speakers.
function cues(t: Transcript): Cue[] {
  const result: Cue[] = [];
  for (const segment of t.segments) {
    let cue: Cue | null = null;
    for (const w of segment.words) {
      if (
        cue &&
        (characters((cue.text + w.text).trim()) > CUE_MAX_CHARS ||
          w.end - cue.start > CUE_MAX_SECONDS ||
          w.start - cue.end > CUE_GAP_SECONDS)
      ) {
        cue = null;
      }
      if (!cue) {
        cue = { start: w.start, end: w.end, speaker: segment.speaker, text: "" };
        result.push(cue);
      }
      cue.text += w.text;
      cue.end = Math.max(cue.end, w.end);
    }
  }
  for (const cue of result) {
    cue.text = cue.text.trim();
    if (cue.end <= cue.start) cue.end = cue.start + CUE_MIN_SECONDS;
  }
  return result.filter((cue) => cue.text);
}

function srt(t: Transcript): string {
  return cues(t)
    .map((c, i) => `${i + 1}\n${timestamp(c.start, ",")} --> ${timestamp(c.end, ",")}\n${c.speaker ? `[${c.speaker}] ` : ""}${c.text}\n`)
    .join("\n");
}

function escape(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function vtt(t: Transcript): string {
  const lines = ["WEBVTT", ""];
  for (const c of cues(t)) {
    const voice = c.speaker ? `<v ${escape(c.speaker)}>` : "";
    lines.push(`${timestamp(c.start, ".")} --> ${timestamp(c.end, ".")}`, voice + escape(c.text), "");
  }
  return lines.join("\n");
}

const RENDERERS: Record<string, (t: Transcript) => string> = {
  md: markdown,
  txt: plain_text,
  json: as_json,
  srt,
  vtt,
};
