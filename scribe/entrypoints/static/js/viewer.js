// The dialog that shows a transcript, lets the user name the speakers and download the result.

import { $, api, clock, el } from "./dom.js";
import { kindOf, length, plural } from "./format.js";
import { showProblem } from "./problems.js";
import { downloadFormats } from "./status.js";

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

function showDownloads(url) {
  $("downloads").replaceChildren(...downloadFormats().flatMap((f) =>
    [el("a", { className: "button", href: `${url}/transcript?format=${f}&download=1` }, `.${f}`), " "]));
}

// One text box per speaker, labelled with the label the speaker has in the data, and a button to save.
function showSpeakerNames(job, url, savedNames, labels) {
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
      await api(`${url}/speakers`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names }) });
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
  const url = `/api/jobs/${job.id}`;
  // Fetch with the original labels so that names can be edited.
  const fresh = await (await api(url)).json();
  const transcript = await (await api(`${url}/transcript?format=json`)).json();
  const labelOf = Object.fromEntries(Object.entries(fresh.speaker_names).map(([label, name]) => [name, label]));

  showTape(fresh);
  $("viewer-problems").replaceChildren();
  showDownloads(url);
  showSpeakerNames(job, url, fresh.speaker_names, transcript.speakers.map((shown) => labelOf[shown] || shown));
  showTurns(transcript);
  if (!$("viewer").open) $("viewer").showModal();
}

export function initViewer() {
  $("viewer-close").onclick = () => $("viewer").close();
}
