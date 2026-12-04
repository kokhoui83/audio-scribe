import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage } from "./support.mjs";

const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

describe("what the page says about a share without audio", () => {
  let noAudioMessage;
  beforeEach(async () => {
    openPage();
    ({ noAudioMessage } = await freshModule("source.js"));
  });

  it("tells a Firefox user that Firefox cannot do it, and what to use instead", () => {
    const message = noAudioMessage(FIREFOX);
    assert.match(message, /Firefox cannot capture the audio of a tab or screen/);
    assert.match(message, /Chrome or Edge/);
    assert.match(message, /loopback/i);
  });

  it("tells a Safari user the same", () => {
    assert.match(noAudioMessage(SAFARI), /Safari cannot capture the audio of a tab or screen/);
  });

  it("tells a Chrome or Edge user to tick Share audio, because there the browser can do it", () => {
    const message = noAudioMessage(CHROME);
    assert.match(message, /Share (tab )?audio/);
    assert.doesNotMatch(message, /cannot capture/);
  });

  it("starts with what happened, in every case", () => {
    for (const agent of [FIREFOX, SAFARI, CHROME]) assert.match(noAudioMessage(agent), /^The shared screen or tab has no audio/);
  });
});
