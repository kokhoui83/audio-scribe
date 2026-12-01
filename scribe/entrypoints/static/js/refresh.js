// The page refreshes what it shows every few seconds. The parts that need refreshing register a task.

const tasks = [];
let refreshing = false;
let refreshAgain = false;

export const onRefresh = (task) => tasks.push(task);

// One refresh at a time; a request made meanwhile (after an action, say) runs when the current one is done.
export async function refresh() {
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try { await Promise.all(tasks.map((task) => task())); }
  finally { refreshing = false; }
  if (refreshAgain) { refreshAgain = false; refresh(); }
}

// A page nobody looks at is not refreshed; coming back to it catches up at once.
export function keepRefreshing(everyMs) {
  const refreshIfVisible = () => { if (!document.hidden) refresh(); };
  setInterval(refreshIfVisible, everyMs);
  document.addEventListener("visibilitychange", refreshIfVisible);
}
