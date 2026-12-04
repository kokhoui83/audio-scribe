// Trying the input without recording. A key switches a test on and off: the deck shows the same strips as
// during a recording, and nothing is sent to the server. Pressing Record during a test records from the input
// that is already open, so that a shared tab does not have to be chosen a second time.
//
// What needs a browser (opening an input, reading its level, releasing it) is passed in, so that the rules
// can be tested without one.

import { $ } from "./dom.js";

const TESTING_NOTE = "Testing the input: nothing is recorded. Press Record to start, or Test again to stop.";
const CHANGED_NOTE = "The source was changed; press Test to try it.";
const ENDED_NOTE = "Sharing ended; press Test to try again.";

export function createInputTest({ open, startMeters, chosenInputs, release, showProblem }) {
  const idleNote = $("record-note").textContent;
  let session = null;   // { source, stopMeters } while a test runs
  let opening = false;  // an input is being opened; the browser may be asking the user

  function show(testing, note) {
    $("deck").classList.toggle("testing", testing);
    $("test").setAttribute("aria-pressed", String(testing));
    $("record-note").textContent = testing ? TESTING_NOTE : (note || idleNote);
  }

  async function start() {
    if (session || opening) return;
    opening = true;
    let source;
    try { source = await open(); }
    catch (error) {
      // Next to the keys, where the user is looking, as well as among the problems at the top.
      const said = `The input cannot be tested: ${error.message}`;
      showProblem(said);
      show(false, said);
      return;
    }
    finally { opening = false; }
    session = { source, stopMeters: startMeters(source.inputs, "TESTING") };
    // Ending the share from the browser's own bar ends the test, as it ends a recording.
    if (source.sharing) source.sharing.onEnded = () => stop(ENDED_NOTE);
    show(true);
  }

  function stop(note) {
    if (!session) return;
    const { source, stopMeters } = session;
    session = null;
    stopMeters();
    release(source);
    show(false, note);
  }

  return {
    isTesting: () => session !== null,
    stop,
    toggle: async () => { if (session) stop(); else await start(); },
    // For Record: the input of a running test, still open, or null. The test is over; the caller owns the input.
    adopt() {
      if (!session) return null;
      const { source, stopMeters } = session;
      session = null;
      stopMeters();
      show(false);
      return source;
    },
    // What is recorded was changed. A microphone is simply tried again; a share would ask the user to choose
    // the tab or screen again, so the test stops instead. Returns whether a test is running afterwards.
    async sourceChanged() {
      if (!session) return false;
      const involvesShare = [...session.source.inputs, ...chosenInputs()].some((input) => input.kind === "shared");
      stop(involvesShare ? CHANGED_NOTE : undefined);
      if (!involvesShare) await start();
      return session !== null;
    },
  };
}
