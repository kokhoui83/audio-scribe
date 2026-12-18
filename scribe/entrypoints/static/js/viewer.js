// The dialog that shows a transcript, lets the user name the speakers and download the result.

import { $, clock, el } from "./dom.js";
import { kindOf, length, plural } from "./format.js";
import { showProblem } from "./problems.js";
import { downloadFormats } from "./status.js";
import { get, setSpeakers, transcript, transcriptUrl } from "./transport.js";

const SPEAKER_COLOURS = 8;  // --deck-speaker-1 … --deck-speaker-8 in app.css; the dialog is dark in both themes

const colourOf = (speakerIndex) => `var(--deck-speaker-${speakerIndex % SPEAKER_COLOURS + 1})`;

function inColour(node, speakerIndex) {
  node.style.color = colourOf(speakerIndex);
  return node;
}

// What the label of the tape in the header says: kind, then length, language and number of speakers as far as they are known.
function showTape(job) {
  $("viewer-kind").textContent = kindOf(job).toUpperCase();
  $("viewer-title").textContent = job.filename;
  const specs = [job.duration_s ? length(job.duration_s) : null, job.language ? job.language.toUpperCase() : null,
                 job.num_speakers ? plural(job.num_speakers, "speaker") : null];
  $("viewer-specs").textContent = specs.filter(Boolean).join(" · ");
}

// The blob URLs the viewer shows, so each is revoked when it is no longer shown:
// when the viewer re-renders or closes (finding 16). A click does not revoke: the
// same link can be used again.
const live_urls = new Set();

async function showDownloads(job) {
  // A new set of links replaces the old ones: revoke the URLs they still point at.
  for (const url of live_urls) URL.revokeObjectURL(url);
  live_urls.clear();
  const links = [];
  for (const format of downloadFormats()) {
    const href = await transcriptUrl(job.id, format);
    const link = el("a", { className: "button", href }, `.${format}`);
    if (typeof href === "string" && href.startsWith("blob:")) {
      live_urls.add(href);
      // A blob URL has no file name of its own: without this the browser opens
      // the text in a tab instead of saving it.
      link.download = `${job.filename.replace(/\.[^.]+$/, "")}.${format}`;
    }
    links.push(link, " ");
  }
  $("downloads").replaceChildren(...links);
}

// One text box per speaker, labelled with the label the speaker has in the data, and a button to save.
function showSpeakerNames(job, jobId, savedNames, labels) {
  const inputs = labels.map((label) => [label, el("input", { type: "text", value: savedNames[label] || "", placeholder: label })]);
  const speakers = $("viewer-speakers");
  // The lamp, the name and the colour of the speaker's turns are one colour, but the name says who it is.
  speakers.replaceChildren(...inputs.map(([label, input], i) =>
    inColour(el("label", {}, el("span", { className: "name" }, el("i", { "aria-hidden": "true" }), label), input), i)));
  if (!inputs.length) return;
  const save = el("button", {}, "Save names");
  save.onclick = async () => {
    const names = Object.fromEntries(inputs.map(([label, input]) => [label, input.value]));
    try {
      await setSpeakers(jobId, names);
      openViewer(job);
    } catch (error) { showProblem(error.message, $("viewer-problems")); }
  };
  speakers.append(save);
}

function showTurns(transcript) {
  $("viewer-text").replaceChildren(...(transcript.segments.length
    ? transcript.segments.map((s) => {
      const turn = el("div", { className: "turn" },
        el("span", { className: "at" }, clock(s.start)),
        el("div", { className: "said" },
          s.speaker ? inColour(el("span", { className: "who" }, s.speaker), transcript.speakers.indexOf(s.speaker)) : "",
          el("p", {}, s.text)));
      if (s.speaker) turn.style.setProperty("--track", colourOf(transcript.speakers.indexOf(s.speaker)));
      return turn;
    })
    : [el("div", { className: "empty" }, "No speech detected.")]));
}

export async function openViewer(job) {
  // Fetch with the original labels so that names can be edited.
  const fresh = await get(job.id);
  const transcriptData = JSON.parse(await transcript(job.id, "json"));
  const labelOf = Object.fromEntries(Object.entries(fresh.speaker_names).map(([label, name]) => [name, label]));

  showTape(fresh);
  $("viewer-problems").replaceChildren();
  await showDownloads(job);
  showSpeakerNames(job, job.id, fresh.speaker_names, transcriptData.speakers.map((shown) => labelOf[shown] || shown));
  showTurns(transcriptData);
  if (!$("viewer").open) $("viewer").showModal();
}

export function initViewer() {
  $("viewer-close").onclick = () => $("viewer").close();
  // Whatever the close path (button, Escape), the URLs the viewer handed out are
  // no longer needed once it is shut: revoke them (finding 16).
  $("viewer").addEventListener("close", () => {
    for (const url of live_urls) URL.revokeObjectURL(url);
    live_urls.clear();
  });
}
