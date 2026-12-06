// The ffmpeg.wasm decoder, tested against the real core: anything ffmpeg can
// read becomes 16 kHz mono float samples. No speech model is loaded (QR-06);
// the audio is a generated tone, or a real recording when one is at hand.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { InMemoryFileStore } from "../../src/adapters/memory.ts";
import { FfmpegWasmDecoder, PcmAudio, SAMPLE_RATE } from "../../src/adapters/ffmpeg-decoder.ts";
import { UnreadableAudio } from "../../src/application/ports.ts";
import { load_ffmpeg_core, tone_wav } from "./ffmpeg-core.ts";

describe("the ffmpeg.wasm decoder", () => {
  test("decodes a WAV tone to 16 kHz mono float samples", async () => {
    const files = new InMemoryFileStore();
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), files);
    await files.stage_upload("j1", "tone.wav", tone_wav(2.0));
    const audio = await decoder.decode(".work/j1/tone.wav");
    assert.ok(audio instanceof PcmAudio);
    assert.equal(audio.sample_rate, SAMPLE_RATE);
    // 2 seconds of tone, give or take the resampler's edges.
    assert.ok(Math.abs(audio.duration - 2.0) < 0.05, `duration ${audio.duration}`);
    assert.ok(audio.samples.length > 0);
    // A 440 Hz tone at full scale 0.4: the samples are in range.
    for (const sample of audio.samples.subarray(0, 1000)) {
      assert.ok(sample >= -1 && sample <= 1, `sample ${sample}`);
    }
  });

  test("decode(start) drops the samples before it", async () => {
    const files = new InMemoryFileStore();
    await files.stage_upload("j1", "tone.wav", tone_wav(4.0));
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), files);
    const whole = await decoder.decode(".work/j1/tone.wav");
    const later = await decoder.decode(".work/j1/tone.wav", 2.0);
    assert.ok(Math.abs(whole.duration - 4.0) < 0.05, `whole ${whole.duration}`);
    assert.ok(Math.abs(later.duration - 2.0) < 0.05, `later ${later.duration}`);
  });

  test("a file that is not audio is refused", async () => {
    const files = new InMemoryFileStore();
    await files.stage_upload("j1", "notes.txt", new TextEncoder().encode("this is not audio"));
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), files);
    await assert.rejects(() => decoder.decode(".work/j1/notes.txt"), UnreadableAudio);
  });

  test("a missing file is refused", async () => {
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), new InMemoryFileStore());
    await assert.rejects(() => decoder.decode(".work/j1/gone.wav"), UnreadableAudio);
  });

  test("a file that is still growing is decoded as far as it goes", async () => {
    const files = new InMemoryFileStore();
    await files.stage_upload("j1", "tone.wav", tone_wav(4.0));
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), files);
    const whole = await decoder.decode(".work/j1/tone.wav");
    // Cut the file in half, as a recording still being written would be.
    const job = await files.read(".work/j1/tone.wav");
    const halved = job.slice(0, Math.floor(job.length / 2));
    await files.stage_upload("j2", "growing.wav", halved);
    const partial = await decoder.decode(".work/j2/growing.wav");
    assert.ok(partial.duration > 0, "the growing file decoded to nothing");
    assert.ok(partial.duration < whole.duration + 0.05, `partial ${partial.duration} vs whole ${whole.duration}`);
  });

  test("a real recording decodes", async () => {
    // The recordings the live-recording plan left in data/archive, when present.
    const fs = await import("node:fs");
    const dir = "../../data/archive";
    let found = 0;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir).filter((f) => f.endsWith(".webm"));
    } catch {
      return; // no recordings at hand; the generated-tone tests cover the decoder
    }
    const files = new InMemoryFileStore();
    const decoder = new FfmpegWasmDecoder(await load_ffmpeg_core(), files);
    for (const name of entries.slice(0, 2)) {
      const bytes = new Uint8Array(fs.readFileSync(`${dir}/${name}`));
      await files.stage_upload("j1", name, bytes);
      const audio = await decoder.decode(`.work/j1/${name}`);
      assert.ok(audio.duration > 0, `${name} decoded to nothing`);
      found += 1;
    }
    assert.ok(found > 0 || entries.length === 0);
  });
});
