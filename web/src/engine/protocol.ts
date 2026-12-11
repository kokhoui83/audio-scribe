// The message protocol between the page thread and the engine worker (plan,
// decision 10). The page thread owns the UI and the recording capture; the
// worker owns the job store, the job loop and the speech models. Audio crosses
// as transferables; progress and results come back as messages, so a
// ten-minute transcription never holds the UI.
//
// The page sends a request and awaits its answer by id; the worker also posts
// unsolicited events (engine state, job progress, queue changes) that the page
// renders. The operations mirror the page's transport seam (static/js/
// transport.js), so transport-local.ts is a thin proxy over this protocol.

// A request from the page: an operation and its arguments. `transfer` lists
// the positions in `args` whose ArrayBufferViews move without copying.
export interface Request {
  id: number;
  op: string;
  args?: unknown[];
  transfer?: number[];
}

// The worker's answer to a request, or an error the page shows.
export interface Response {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

// An unsolicited event from the worker: the engine's state, a job's progress,
// or a change in the queue.
export interface Event {
  event: "state" | "progress" | "queue";
  [key: string]: unknown;
}

// The operations the page can ask for, mirroring the transport seam.
export type Op =
  | "health"
  | "list"
  | "get"
  | "upload"
  | "startRecording"
  | "piece"
  | "finish"
  | "draft"
  | "transcript"
  | "transcriptUrl"
  | "setSpeakers"
  | "retry"
  | "cancel"
  | "archive"
  | "restore"
  | "erase";
