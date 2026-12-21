// Problems are shown on the page, in a region that screen readers announce, until the user dismisses them.
// A modal dialog makes the rest of the page inert, so a problem that arises inside one is shown inside it.

import { $, el } from "./dom.js";
import { logError } from "./log.js";

export function showProblem(message, region = $("problems")) {
  const shown = [...region.children].some((item) => item.firstChild.textContent === message);
  if (shown) return;
  logError(message);
  const item = el("div", { className: "problem" }, el("span", {}, message));
  const dismiss = el("button", { type: "button" }, "Dismiss");
  dismiss.onclick = () => item.remove();
  item.append(dismiss);
  region.append(item);
}
