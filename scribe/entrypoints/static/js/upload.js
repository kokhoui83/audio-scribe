// Sending files chosen or dropped on the page.

import { $ } from "./dom.js";
import { logInfo } from "./log.js";
import { showProblem } from "./problems.js";
import { refresh } from "./refresh.js";
import { upload as uploadFile } from "./transport.js";

// What the user typed in the options, as the fields the transport takes.
export function optionValues() {
  return {
    language: $("language").value,
    numSpeakers: $("speakers").value,
    diarize: $("diarize").checked ? "" : "false",
  };
}

async function upload(files) {
  const note = $("uploading");
  const options = optionValues();
  let n = 0;
  for (const file of files) {
    note.textContent = `Uploading ${++n} of ${files.length}: ${file.name}`;
    try { await uploadFile(file, options); logInfo(`submitted: ${file.name}`); }
    catch (error) { showProblem(`${file.name}: ${error.message}`); }
  }
  note.textContent = "";
  refresh();
}

export function initUpload() {
  const drop = $("drop");
  drop.onclick = () => $("file").click();
  drop.onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") $("file").click(); };
  $("file").onchange = (event) => { upload([...event.target.files]); event.target.value = ""; };
  drop.ondragover = (event) => { event.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (event) => { event.preventDefault(); drop.classList.remove("over"); upload([...event.dataTransfer.files]); };
}
