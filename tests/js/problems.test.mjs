import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { freshModule, openPage } from "./support.mjs";

describe("problems", () => {
  let showProblem;
  const shown = (region = "problems") => [...document.getElementById(region).querySelectorAll(".problem span")].map((s) => s.textContent);

  beforeEach(async () => {
    openPage();
    ({ showProblem } = await freshModule("problems.js"));
  });

  it("are shown in the region that is announced as an alert", () => {
    showProblem("Retry a.mp3: the job is busy");
    assert.deepEqual(shown(), ["Retry a.mp3: the job is busy"]);
    assert.equal(document.getElementById("problems").getAttribute("role"), "alert");
  });

  it("are not repeated while the same one is still shown", () => {
    showProblem("same");
    showProblem("same");
    showProblem("other");
    assert.deepEqual(shown(), ["same", "other"]);
  });

  it("can be dismissed, and then shown again", () => {
    showProblem("gone");
    document.querySelector("#problems .problem button").click();
    assert.deepEqual(shown(), []);
    showProblem("gone");
    assert.deepEqual(shown(), ["gone"]);
  });

  it("can be shown inside another region, such as the dialog", () => {
    showProblem("inside", document.getElementById("viewer-problems"));
    assert.deepEqual(shown("viewer-problems"), ["inside"]);
    assert.deepEqual(shown(), []);
  });
});
