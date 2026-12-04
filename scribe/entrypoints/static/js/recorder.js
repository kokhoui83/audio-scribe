// Recording in the page. The recording is sent while it is made, a piece every few seconds, so the
// server can transcribe it meanwhile. A copy is kept here until the server has all of it, and offered
// as a download if something goes wrong.

import { $, api, clock, el, pad } from "./dom.js";
import { showProblem } from "./problems.js";
import { refresh } from "./refresh.js";
import { createInputTest } from "./inputtest.js";
import { showIdleStrips, startMeters } from "./meters.js";
import { chosenInputs, onSourceChosen, openSource, permissionPromptOpen, releaseListing, releaseSource, startUnderway } from "./source.js";
import { optionFields } from "./upload.js";

const PIECE_MS = 5000;
const SEND_ATTEMPTS = 5;
const RETRY_DELAY_MS = 2000;
const FORMATS = [["audio/webm;codecs=opus", "webm"], ["audio/webm", "webm"], ["audio/ogg;codecs=opus", "ogg"], ["audio/mp4", "m4a"]];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let recording = null;
let inputTest = null;  // made when the page starts; see initRecorder
let savedCopy = null;  // object URL of the copy offered after a failure

const recordNote = (...content) => $("record-note").replaceChildren(...content);

function showRecordButton(isRecording) {
  $("record").textContent = isRecording ? "Stop" : "Record";
  $("record").setAttribute("aria-pressed", String(isRecording));
  $("deck").classList.toggle("recording", isRecording);
  $("test").disabled = isRecording;  // a recording already shows the meters
  if (!isRecording) $("record-clock").textContent = clock(0);
}

// Before and after a recording the deck previews the inputs that the chosen source would record.
const previewInputs = async () => {
  if (recording || (await inputTest.sourceChanged())) return;
  showIdleStrips(chosenInputs());
};

function recordingName(extension) {
  const now = new Date();
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `Recording ${day} ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.${extension}`;
}

async function createJob(filename) {
  const form = new FormData();
  form.append("filename", filename);
  optionFields(form);
  return (await api("/api/recordings", { method: "POST", body: form })).json();
}

// Sharing ended while the job was being created: nothing was recorded, so the empty job is removed.
async function abandonJob(job) {
  let left = "";
  try { await api(`/api/jobs/${job.id}`, { method: "DELETE" }); }
  catch (error) { left = ` The empty job "${job.filename}" could not be removed (${error.message}); delete it from the list below.`; }
  showProblem(`The audio cannot be recorded: sharing ended before the recording started.${left}`);
  refresh();
}

export async function startRecording() {
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    showProblem("This browser cannot record here. Audio capture needs http://localhost or HTTPS.");
    return;
  }
  if (permissionPromptOpen()) { recordNote("Answer the microphone question for the input list first."); return; }
  if (startUnderway()) return;
  let source = inputTest.adopt();  // a running test has the input open already
  if (!source) {
    try { source = await openSource(); }
    catch (error) { showProblem(`The audio cannot be recorded: ${error.message}`); return; }
  }
  const release = () => releaseSource(source);
  const [mime, extension] = FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type)) || ["", "webm"];
  let job;
  try { job = await createJob(recordingName(extension)); }
  catch (error) { release(); showProblem(error.message); return; }
  if (source.sharing && source.sharing.ended) {
    release();
    await abandonJob(job);
    return;
  }
  begin(source, release, job, mime);
}

function begin(source, release, job, mime) {
  const media = new MediaRecorder(source.stream, mime ? { mimeType: mime } : {});
  const current = { job, media, releaseSource: release, stopMeters: () => {}, mime: media.mimeType || mime, pieces: [], sent: 0,
                    sending: Promise.resolve(), problem: null, started: Date.now() };
  media.ondataavailable = (event) => {
    if (!event.data.size) return;
    current.pieces.push(event.data);
    current.sending = current.sending.then(() => sendPiece(current, event.data));
  };
  media.onstop = () => finishRecording(current);
  // Stopping the share from the browser's own bar ends the recording like Stop does.
  if (source.sharing) source.sharing.onEnded = () => { if (media.state !== "inactive") media.stop(); };
  releaseListing();  // the picker may have been opened while the job was being created
  media.start(PIECE_MS);
  recording = current;
  current.stopMeters = startMeters(source.inputs);
  showRecordButton(true);
  $("so-far").textContent = "";
  recordNote(`Recording "${job.filename}".`);
  refresh();
}

async function sendPiece(current, piece) {
  if (current.problem) return;
  for (let attempt = 1; ; attempt++) {
    const form = new FormData();
    form.append("piece", piece, "piece");
    form.append("offset", String(current.sent));
    let response = null;
    try { response = await fetch(`/api/recordings/${current.job.id}/audio`, { method: "POST", body: form }); }
    catch (_) { /* no answer: handled like a server error below */ }
    if (response && response.ok) { current.sent += piece.size; return; }
    if (response && response.status < 500) {  // refused: the job was cancelled, deleted or closed
      let detail = response.statusText;
      try { detail = (await response.json()).detail || detail; } catch (_) { /* the body was not JSON */ }
      current.problem = `The server no longer accepts this recording (${detail}).`;
    } else if (attempt >= SEND_ATTEMPTS) {
      current.problem = "The server cannot be reached.";
    } else {
      await sleep(RETRY_DELAY_MS);
      continue;
    }
    if (current.media.state !== "inactive") current.media.stop();
    return;
  }
}

// Offers the recording kept in memory for saving; the link of an earlier failure is released first.
function copyLink(current) {
  if (savedCopy) URL.revokeObjectURL(savedCopy);
  savedCopy = URL.createObjectURL(new Blob(current.pieces, { type: current.mime }));
  return el("a", { href: savedCopy, download: current.job.filename }, "Save the recording");
}

async function finishRecording(current) {
  current.stopMeters();
  current.releaseSource();
  recording = null;
  showRecordButton(false);
  previewInputs();
  $("record").disabled = true;
  recordNote("Sending the last of the recording…");
  await current.sending;
  if (!current.problem) {
    try { await api(`/api/recordings/${current.job.id}/finish`, { method: "POST" }); }
    catch (error) { current.problem = `The recording could not be finished (${error.message}).`; }
  }
  $("record").disabled = false;
  $("so-far").hidden = true;
  if (current.problem) {
    recordNote(el("span", { className: "error" }, `${current.problem} `), copyLink(current), " and upload it below to transcribe it.");
  } else {
    recordNote(`"${current.job.filename}" is recorded. The rest is being transcribed and speakers identified; see the list below.`);
  }
  refresh();
}

// Ticks every second: the clock, and every few seconds the text transcribed so far.
async function refreshRecording() {
  const current = recording;
  if (!current) return;
  if (document.hidden) return;  // nothing to show to a page nobody looks at; the next tick after return catches up
  $("record-clock").textContent = clock((Date.now() - current.started) / 1000);
  if (Date.now() - (current.textAt || 0) < PIECE_MS) return;
  current.textAt = Date.now();
  try {
    const draft = await (await api(`/api/jobs/${current.job.id}/draft`)).json();
    if (recording !== current || !draft.text) return;
    const box = $("so-far");
    box.hidden = false;
    box.textContent = draft.text;
    box.scrollTop = box.scrollHeight;
  } catch (_) { /* the text so far is a preview; the next tick tries again */ }
}

export function initRecorder() {
  inputTest = createInputTest({ open: openSource, startMeters, chosenInputs, release: releaseSource, showProblem });
  $("test").onclick = () => {
    if (recording) return;
    if (permissionPromptOpen()) { recordNote("Answer the microphone question for the input list first."); return; }
    if (startUnderway()) return;
    inputTest.toggle();
  };
  addEventListener("pagehide", () => inputTest.stop());
  onSourceChosen(previewInputs);
  previewInputs();
  $("record").onclick = () => {
    if (!recording) startRecording();
    else if (recording.media.state !== "inactive") recording.media.stop();
  };
  window.addEventListener("beforeunload", (event) => { if (recording) event.preventDefault(); });
  setInterval(refreshRecording, 1000);
}
