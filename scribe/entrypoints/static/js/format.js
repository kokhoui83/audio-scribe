// How the job list and the transcript dialog write down what they know about a job.

import { clock } from "./dom.js";

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// 52:21, or 1:02:20 from an hour on.
export const length = (seconds) => (seconds >= 3600 ? clock(seconds) : clock(seconds).slice(3));

export function kindOf(job) {
  if (job.source === "upload") return "upload";
  return job.source === "recording" ? "recording" : "inbox";
}
