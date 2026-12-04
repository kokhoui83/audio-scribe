import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, job, openPage, serve } from "./support.mjs";

const TRANSCRIPT = {
  speakers: ["Anna", "Speaker 2"],
  segments: [
    { speaker: "Anna", start: 0, end: 5, text: "Good morning." },
    { speaker: "Speaker 2", start: 65, end: 70, text: "Morning." },
    { speaker: "Anna", start: 3725, end: 3730, text: "Bye." },
  ],
};

describe("the transcript dialog", () => {
  let openViewer;
  const text = (id) => document.getElementById(id).textContent.replace(/\s+/g, " ").trim();
  const open = async (fields = {}, transcript = TRANSCRIPT) => {
    serve({
      "/api/jobs/a": { ...job("a", { filename: "interview.mp3", source: "upload", duration_s: 3140, language: "de", num_speakers: 2, ...fields }), speaker_names: { "Speaker 1": "Anna" } },
      "/api/jobs/a/transcript": transcript,
    });
    await openViewer(job("a"));
  };

  beforeEach(async () => {
    openPage();
    document.defaultView.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    ({ openViewer } = await freshModule("viewer.js"));
  });

  it("is headed by the tape label of the job: its kind, name and specs", async () => {
    await open();
    assert.equal(text("viewer-kind"), "UPLOAD");
    assert.equal(text("viewer-title"), "interview.mp3");
    assert.equal(text("viewer-specs"), "52:20 · DE · 2 speakers");
  });

  it("says a recording is a recording", async () => {
    await open({ source: "recording" });
    assert.equal(text("viewer-kind"), "RECORDING");
  });

  it("leaves out what is not known", async () => {
    await open({ duration_s: null, language: null, num_speakers: 1 });
    assert.equal(text("viewer-specs"), "1 speaker");
  });

  it("marks every turn with the time it starts, from an hour on with the hours", async () => {
    await open();
    const times = [...document.querySelectorAll("#viewer-text .turn .at")].map((node) => node.textContent);
    assert.deepEqual(times, ["00:00:00", "00:01:05", "01:02:05"]);
  });

  it("shows who speaks and what is said in every turn", async () => {
    await open();
    const turns = [...document.querySelectorAll("#viewer-text .turn")];
    assert.equal(turns.length, 3);
    assert.equal(turns[0].querySelector(".who").textContent, "Anna");
    assert.equal(turns[0].querySelector("p").textContent, "Good morning.");
  });

  it("gives each speaker one colour, in the lamp of the name field, the name and the edge of the turns", async () => {
    await open();
    const [anna, other] = [...document.querySelectorAll("#viewer-text .turn")];
    const again = document.querySelectorAll("#viewer-text .turn")[2];
    assert.equal(anna.querySelector(".who").style.color, "var(--deck-speaker-1)");
    assert.equal(other.querySelector(".who").style.color, "var(--deck-speaker-2)");
    assert.equal(anna.style.getPropertyValue("--track"), "var(--deck-speaker-1)");
    assert.equal(again.style.getPropertyValue("--track"), "var(--deck-speaker-1)");
    const labels = [...document.querySelectorAll("#viewer-speakers label")];
    assert.equal(labels[0].style.color, "var(--deck-speaker-1)");
    assert.equal(labels[0].querySelector("i") !== null, true);
  });

  it("offers a field for every speaker, labelled with the label the speaker has in the data", async () => {
    await open();
    const fields = [...document.querySelectorAll("#viewer-speakers input")];
    assert.deepEqual(fields.map((input) => input.placeholder), ["Speaker 1", "Speaker 2"]);
    assert.equal(fields[0].value, "Anna");
    assert.equal(document.querySelector("#viewer-speakers button").textContent, "Save names");
  });

  it("offers a key to download the transcript", async () => {
    await open();
    const keys = [...document.querySelectorAll("#downloads a")];
    assert.ok(keys.some((a) => a.textContent === ".md" && a.href.includes("/api/jobs/a/transcript?format=md")), keys.map((a) => a.href).join());
  });

  it("says when no speech was detected", async () => {
    await open({}, { speakers: [], segments: [] });
    assert.equal(text("viewer-text"), "No speech detected.");
  });
});
