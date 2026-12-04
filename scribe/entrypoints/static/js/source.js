// What is recorded: a microphone or other input device (a virtual loopback device such as BlackHole or
// VB-Cable appears in the list too), the audio of a shared tab or screen, or the shared audio mixed with
// the microphone.

import { $, el } from "./dom.js";
import { showProblem } from "./problems.js";

const SOURCE_KEY = "scribe.source";

// The last choice is remembered as a convenience; the page works without storage.
const remembered = (key) => { try { return localStorage.getItem(key) || ""; } catch (_) { return ""; } };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch (_) { /* storage is blocked */ } };

const stopAll = (stream) => stream.getTracks().forEach((track) => track.stop());

let whenChosen = () => {};
// Called whenever the user changes what will be recorded, so that the deck can preview the inputs.
export const onSourceChosen = (callback) => { whenChosen = callback; };

// What is recorded is chosen with two keys (radio buttons): the microphone, or a meeting.
const radio = (value) => document.querySelector(`input[name="source"][value="${value}"]`);
const sourceChoice = () => (document.querySelector('input[name="source"]:checked') || {}).value || "mic";

// Whether a meeting is recorded together with the microphone. While only the microphone is the source, the
// option stays in its place, ticked and locked: the microphone is recorded anyway, and nothing moves.
let wantsMicrophone = true;

function showSourceChoices() {
  const shared = sourceChoice() === "shared";
  const option = $("source-with-mic");
  option.disabled = !shared;
  option.checked = shared ? wantsMicrophone : true;
  $("source-with-mic-label").title = shared ? "" : "The microphone is the source, so it is always recorded.";
  $("source-with-mic-label").classList.toggle("locked", !shared);
  // The list of microphones keeps its space when it is not needed, so that the row keeps its height.
  $("source-mic-label").classList.toggle("unused", shared && !wantsMicrophone);
  whenChosen();
}

const SHARED = { name: "Shared audio", kind: "shared" };
const MICROPHONE = { name: "Microphone", kind: "microphone" };

// The inputs that would be recorded now, for the deck to show before the recording starts.
export function chosenInputs() {
  if (sourceChoice() !== "shared") return [MICROPHONE];
  return wantsMicrophone ? [SHARED, MICROPHONE] : [SHARED];
}

const microphoneInput = (stream) => {
  const chosen = $("source-mic").selectedOptions[0];
  return { ...MICROPHONE, detail: chosen ? chosen.textContent : "Default", stream };
};
const sharedInput = (stream) => ({ ...SHARED, detail: stream.getAudioTracks()[0].label || "tab or screen", stream });

// Firefox withdraws the temporary microphone permission, and with it the input names, when the last
// track stops. The stream therefore stays open while the user chooses, until the chosen input has
// started or the user clicks "Done choosing".
let listing = null;
let askingPermission = false;  // the picker's permission prompt is open
let starting = false;          // a recording is waiting for its source; the picker must not open the microphone then

export function releaseListing() {
  if (!listing) return;
  stopAll(listing);
  listing = null;
  $("source-mic-unlock").textContent = "Show all inputs";
}

export const permissionPromptOpen = () => askingPermission;
export const startUnderway = () => starting;

async function listMicrophones() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  const chosen = $("source-mic").value || remembered(SOURCE_KEY + ".mic");
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput");
  const options = [el("option", { value: "" }, "Default")];
  devices.forEach((device, index) => {
    if (device.deviceId === "default" || device.deviceId === "communications") return;
    options.push(el("option", { value: device.deviceId }, device.label || `Input ${index + 1}`));
  });
  $("source-mic").replaceChildren(...options);
  // Browsers hide non-default inputs and their names until microphone access has been given once.
  $("source-mic-unlock").hidden = !listing && (devices.length === 0 || devices.every((device) => device.label));
  if ([...$("source-mic").options].some((option) => option.value === chosen)) $("source-mic").value = chosen;
}

// The list is best effort: without it the default microphone still works.
const listMicrophonesQuietly = () => listMicrophones().catch(() => {});

async function unlockInputNames() {
  if (listing) { releaseListing(); listMicrophonesQuietly(); return; }
  if (starting || askingPermission) return;
  const button = $("source-mic-unlock");
  askingPermission = true;  // a second click during the prompt would open a second stream
  button.disabled = true;
  try { listing = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (error) { showProblem(`The inputs cannot be listed without access to the microphone (${error.message}).`); return; }
  finally { button.disabled = false; askingPermission = false; }
  button.textContent = "Done choosing";
  await listMicrophonesQuietly();
}

export function initSource() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) radio("shared").closest("label").remove();
  else if (remembered(SOURCE_KEY) === "shared") radio("shared").checked = true;
  wantsMicrophone = remembered(SOURCE_KEY + ".with-mic") !== "no";
  document.querySelectorAll('input[name="source"]').forEach((each) => {
    each.onchange = () => { remember(SOURCE_KEY, sourceChoice()); showSourceChoices(); };
  });
  $("source-mic-unlock").onclick = unlockInputNames;
  addEventListener("pagehide", releaseListing);
  $("source-mic").onchange = () => { remember(SOURCE_KEY + ".mic", $("source-mic").value); whenChosen(); };
  $("source-with-mic").onchange = () => {
    wantsMicrophone = $("source-with-mic").checked;
    remember(SOURCE_KEY + ".with-mic", wantsMicrophone ? "yes" : "no");
    showSourceChoices();
  };
  showSourceChoices();
  listMicrophonesQuietly();
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", listMicrophonesQuietly);
  }
}

async function microphoneStream() {
  const deviceId = $("source-mic").value;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
    await listMicrophonesQuietly();  // names are only known once access has been given
    return stream;
  } finally { releaseListing(); }
}

// What to tell the user when a share came without audio. Firefox and Safari cannot capture the audio of a tab
// or screen at all, so asking the user to tick "Share audio" there would send them looking for a box that does
// not exist.
export function noAudioMessage(userAgent = navigator.userAgent) {
  const unable = /Firefox\//.test(userAgent) ? "Firefox"
    : /Safari\//.test(userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(userAgent) ? "Safari" : null;
  const start = "The shared screen or tab has no audio.";
  if (unable) {
    return `${start} ${unable} cannot capture the audio of a tab or screen. Record meetings in Chrome or Edge, or choose `
           + "Microphone with a loopback device (see docs/how-to/recording.md).";
  }
  return `${start} Choose a browser tab, or on Windows the entire screen, and tick "Share audio". `
         + "See docs/how-to/recording.md for other ways.";
}

async function sharedStream() {
  let shared;
  try { shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); }
  catch (error) { throw new Error(`Sharing was not started (${error.message}).`); }
  shared.getVideoTracks().forEach((track) => track.stop());
  // Registered at once: the share can end while microphone access or the job is still pending.
  const sharing = { ended: false, onEnded: () => {} };
  shared.getAudioTracks().forEach((track) => { track.onended = () => { sharing.ended = true; sharing.onEnded(); }; });
  if (!shared.getAudioTracks().length) {
    stopAll(shared);
    throw new Error(noAudioMessage());
  }
  return { shared, sharing };
}

// Mixes the shared audio with the microphone into one stream.
function mixedStream(sharedAudio, microphone) {
  const context = new AudioContext();
  const mixed = context.createMediaStreamDestination();
  context.createMediaStreamSource(sharedAudio).connect(mixed);
  context.createMediaStreamSource(microphone).connect(mixed);
  return { stream: mixed.stream, context };
}

// Returns the stream to record, what must be released when it ends, and the separate inputs the
// stream is made of (the deck shows a meter for each).
async function sourceStream() {
  if (sourceChoice() !== "shared") {
    const microphone = await microphoneStream();
    return { stream: microphone, release: [], inputs: [microphoneInput(microphone)] };
  }
  const { shared, sharing } = await sharedStream();
  const sharedAudio = new MediaStream(shared.getAudioTracks());
  if (!wantsMicrophone) {
    return { stream: sharedAudio, release: [shared], sharing, inputs: [sharedInput(sharedAudio)] };
  }
  let microphone;
  try { microphone = await microphoneStream(); }
  catch (error) { stopAll(shared); throw error; }
  if (sharing.ended) {
    stopAll(microphone);
    throw new Error("Sharing ended before the recording started.");
  }
  return { ...mixedStream(sharedAudio, microphone), release: [shared, microphone], sharing,
           inputs: [sharedInput(sharedAudio), microphoneInput(microphone)] };
}

// Opens the chosen source. Throws an Error whose message is meant for the user.
export async function openSource() {
  starting = true;
  try { return await sourceStream(); }
  finally { starting = false; releaseListing(); }  // also when only shared audio is recorded, which never opens the microphone
}

// Stops what openSource() opened: the tracks, and the mixer that joined them.
export function releaseSource(source) {
  [source.stream, ...source.release].forEach((each) => each.getTracks().forEach((track) => track.stop()));
  if (source.context) source.context.close().catch(() => { /* already closed */ });
}
