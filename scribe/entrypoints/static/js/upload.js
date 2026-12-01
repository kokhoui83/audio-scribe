// Sending files chosen or dropped on the page.

import { $, api } from "./dom.js";
import { showProblem } from "./problems.js";
import { refresh } from "./refresh.js";

// What the user typed in the options, as the form fields the API takes.
export function optionFields(form) {
  form.append("language", $("language").value);
  form.append("num_speakers", $("speakers").value);
  form.append("diarize", $("diarize").checked ? "" : "false");
}

async function upload(files) {
  const note = $("uploading");
  let n = 0;
  for (const file of files) {
    note.textContent = `Uploading ${++n} of ${files.length}: ${file.name}`;
    const form = new FormData();
    form.append("file", file);
    optionFields(form);
    try { await api("/api/jobs", { method: "POST", body: form }); }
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
