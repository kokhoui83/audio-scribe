// The page's lines in the browser console (QR-14): errors, warnings and key events, each starting with
// "scribe:" so they can be filtered. Only events are logged, never the regular refresh, never transcript text.

const PREFIX = "scribe:";

export const logInfo = (message) => console.info(PREFIX, message);
export const logWarning = (message) => console.warn(PREFIX, message);
export const logError = (message) => console.error(PREFIX, message);
