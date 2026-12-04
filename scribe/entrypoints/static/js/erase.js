// The question asked before a job is deleted for good: what will be erased, and that it cannot be undone.

import { $ } from "./dom.js";

const MB = 1048576;
const baseName = (path) => path.split("/").pop();

// What the deletion takes away, as lines of the list in the dialog.
export function whatIsErased(job) {
  const lines = [`the audio (${(job.size_bytes / MB).toFixed(1)} MB)`];
  if (job.outputs && job.outputs.length) lines.push(`the transcripts: ${job.outputs.map(baseName).join(", ")}`);
  return lines;
}

const closeDialog = (dialog) => (dialog.close ? dialog.close() : dialog.removeAttribute("open"));

// Resolves to true when the user chose to delete, and to false for Cancel or Escape.
export function askToErase(job) {
  const dialog = $("erase");
  $("erase-title").textContent = `Delete "${job.filename}" permanently?`;
  $("erase-list").replaceChildren(...whatIsErased(job).map((line) => Object.assign(document.createElement("li"), { textContent: line })));
  return new Promise((resolve) => {
    const finish = (answer) => {
      dialog.removeEventListener("close", dismissed);
      $("erase-confirm").onclick = $("erase-cancel").onclick = null;
      if (dialog.open) closeDialog(dialog);
      resolve(answer);
    };
    const dismissed = () => finish(false);
    dialog.addEventListener("close", dismissed);
    $("erase-confirm").onclick = () => finish(true);
    $("erase-cancel").onclick = () => finish(false);
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute("open", "");
    $("erase-cancel").focus();
  });
}
