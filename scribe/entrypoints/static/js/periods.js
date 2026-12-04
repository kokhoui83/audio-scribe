// When a job was added, as the tabs of the job list see it, and how jobs are narrowed by state.
// Pure functions of a date, so that they can be tested without waiting for midnight.

export const PERIODS = [
  { id: "today", label: "Today", hint: "since midnight" },
  { id: "yesterday", label: "Yesterday", hint: "the day before" },
  { id: "lastweek", label: "Last week", hint: "2 to 7 days ago" },
  { id: "lastmonth", label: "Last month", hint: "8 to 30 days ago" },
  { id: "older", label: "Older", hint: "more than 30 days ago" },
];

const DAY_MS = 86400000;

// Days are counted on the calendar, not as 24 hours, so a change of the clock cannot move a job to another tab.
const calendarDay = (date) => Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
const daysBetween = (createdAt, now) => calendarDay(now) - calendarDay(new Date(createdAt));

export function periodOf(createdAt, now = new Date()) {
  const days = daysBetween(createdAt, now);  // zero or less: today, also when the clocks differ a little
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days <= 7) return "lastweek";
  return days <= 30 ? "lastmonth" : "older";
}

const timeOf = (date) => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function whenLabel(createdAt, now = new Date()) {
  const created = new Date(createdAt);
  const days = daysBetween(createdAt, now);
  if (days <= 0) return `Today, ${timeOf(created)}`;
  if (days === 1) return `Yesterday, ${timeOf(created)}`;
  return `${created.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${timeOf(created)}`;
}

export function audioLength(seconds) {
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

// A cancelled job counts as failed: it needs the same attention, to be run again or removed.
const GROUPS = { queued: "active", processing: "active", done: "done", failed: "failed", cancelled: "failed" };

export const matchesFilter = (job, filter) => filter === "all" || GROUPS[job.status] === filter;
