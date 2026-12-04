import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freshModule } from "./support.mjs";

const { PERIODS, matchesFilter, periodOf, whenLabel, audioLength } = await freshModule("periods.js");

// Dates are made from local time on purpose: "today" and "yesterday" are days on the user's calendar.
const NOW = new Date(2026, 11, 4, 16, 20);
const daysAgo = (days, hour = 12, minute = 0) => new Date(2026, 11, 4 - days, hour, minute);
const period = (date) => periodOf(date.toISOString(), NOW);

describe("which tab a job belongs under", () => {
  it("lists the tabs from the newest period to the oldest", () => {
    assert.deepEqual(PERIODS.map((p) => p.id), ["today", "yesterday", "lastweek", "lastmonth", "older"]);
  });

  it("puts a job added since midnight under today, also one added a minute after it", () => {
    assert.equal(period(daysAgo(0, 0, 1)), "today");
    assert.equal(period(daysAgo(0, 16, 19)), "today");
  });

  it("puts a job added just before midnight under yesterday, not under today", () => {
    assert.equal(period(daysAgo(1, 23, 59)), "yesterday");
    assert.equal(period(daysAgo(1, 0, 0)), "yesterday");
  });

  it("puts jobs from 2 to 7 days ago under last week", () => {
    assert.equal(period(daysAgo(2, 23, 59)), "lastweek");
    assert.equal(period(daysAgo(7, 0, 0)), "lastweek");
  });

  it("puts jobs from 8 to 30 days ago under last month", () => {
    assert.equal(period(daysAgo(8, 23, 59)), "lastmonth");
    assert.equal(period(daysAgo(30, 0, 0)), "lastmonth");
  });

  it("puts everything older under older", () => {
    assert.equal(period(daysAgo(31, 23, 59)), "older");
    assert.equal(period(new Date(2020, 0, 1)), "older");
  });

  it("does not hide a job that is dated in the future because the clocks differ", () => {
    assert.equal(period(new Date(2026, 11, 4, 18, 0)), "today");
    assert.equal(period(new Date(2026, 11, 6, 9, 0)), "today");
  });

  it("counts days on the calendar, so a change of the clock does not move a job", () => {
    const springForward = new Date(2026, 2, 29, 12, 0);  // the day clocks go forward in much of Europe
    assert.equal(periodOf(new Date(2026, 2, 28, 12, 0).toISOString(), springForward), "yesterday");
  });
});

describe("the time given for a job", () => {
  const label = (date) => whenLabel(date.toISOString(), NOW);

  it("says today and yesterday in words, with the time", () => {
    assert.match(label(daysAgo(0, 15, 0)), /^Today, /);
    assert.match(label(daysAgo(1, 17, 2)), /^Yesterday, /);
  });

  it("gives the weekday and the date for older jobs", () => {
    const text = label(daysAgo(4, 10, 30));
    assert.doesNotMatch(text, /^(Today|Yesterday)/);
    assert.match(text, /Sun|Mon|Tue|Wed|Thu|Fri|Sat/);
  });
});

describe("how long the audio is", () => {
  it("is given in hours and minutes", () => {
    assert.equal(audioLength(0), "0 min");
    assert.equal(audioLength(59 * 60 + 30), "59 min");
    assert.equal(audioLength(3600), "1 h 0 min");
    assert.equal(audioLength(2 * 3600 + 52 * 60), "2 h 52 min");
  });
});

describe("the filters of a tab", () => {
  const job = (status, recording = false) => ({ status, recording });

  it("keeps everything for all", () => {
    assert.ok(["queued", "processing", "done", "failed", "cancelled"].every((s) => matchesFilter(job(s), "all")));
  });

  it("calls a queued or processing job active, and a recording that is going on too", () => {
    assert.ok(matchesFilter(job("queued"), "active") && matchesFilter(job("processing"), "active"));
    assert.ok(matchesFilter(job("processing", true), "active"));
    assert.ok(!matchesFilter(job("done"), "active"));
  });

  it("keeps done jobs for done", () => {
    assert.ok(matchesFilter(job("done"), "done"));
    assert.ok(!matchesFilter(job("failed"), "done"));
  });

  it("counts a cancelled job as failed, because it needs the same attention", () => {
    assert.ok(matchesFilter(job("failed"), "failed") && matchesFilter(job("cancelled"), "failed"));
    assert.ok(!matchesFilter(job("queued"), "failed"));
  });
});
