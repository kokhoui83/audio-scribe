// The dialog that shows a transcript, lets the user name the speakers and download the result.

import { $, api, clock, el } from "./dom.js";
import { showProblem } from "./problems.js";
import { downloadFormats } from "./status.js";

const SPEAKER_COLOURS = 8;  // --speaker-1 … --speaker-8 in app.css, which also has them for the dark theme

function inColour(node, speakerIndex) {
  node.style.color = `var(--speaker-${speakerIndex % SPEAKER_COLOURS + 1})`;
  return node;
}

function showDownloads(url) {
  $("downloads").replaceChildren(...downloadFormats().flatMap((f) =>
    [el("a", { className: "button", href: `${url}/transcript?format=${f}&download=1` }, `.${f}`), " "]));
}

// One text box per speaker, labelled with the label the speaker has in the data, and a button to save.
function showSpeakerNames(job, url, savedNames, labels) {
  const inputs = labels.map((label) => [label, el("input", { type: "text", value: savedNames[label] || "", placeholder: label })]);
  const speakers = $("viewer-speakers");
  speakers.replaceChildren(...inputs.map(([label, input], i) => inColour(el("label", {}, label, input), i)));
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
    ? transcript.segments.map((s) => el("div", { className: "turn" },
        s.speaker ? inColour(el("span", { className: "who" }, s.speaker), transcript.speakers.indexOf(s.speaker)) : "",
        el("span", { className: "at" }, clock(s.start)),
        el("p", {}, s.text)))
    : [el("div", { className: "empty" }, "No speech detected.")]));
}

export async function openViewer(job) {
  const url = `/api/jobs/${job.id}`;
  // Fetch with the original labels so that names can be edited.
  const fresh = await (await api(url)).json();
  const transcript = await (await api(`${url}/transcript?format=json`)).json();
  const labelOf = Object.fromEntries(Object.entries(fresh.speaker_names).map(([label, name]) => [name, label]));

  $("viewer-title").textContent = fresh.filename;
  $("viewer-problems").replaceChildren();
  showDownloads(url);
  showSpeakerNames(job, url, fresh.speaker_names, transcript.speakers.map((shown) => labelOf[shown] || shown));
  showTurns(transcript);
  if (!$("viewer").open) $("viewer").showModal();
}

export function initViewer() {
  $("viewer-close").onclick = () => $("viewer").close();
}
