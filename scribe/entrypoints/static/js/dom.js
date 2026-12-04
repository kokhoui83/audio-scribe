// Small helpers every part of the page uses.

export const $ = (id) => document.getElementById(id);

// role, aria-* and data-* are attributes; everything else is set as a property (className, title, onclick, …).
const ATTRIBUTE = /^(role$|aria-|data-)/;

export const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (ATTRIBUTE.test(name)) node.setAttribute(name, value);
    else node[name] = value;
  }
  node.append(...children);
  return node;
};

export const pad = (n) => String(n).padStart(2, "0");

export const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}`;
};

// Resolves to the response, or throws an Error whose message is what the server said was wrong.
export async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    let detail = response.statusText;
    try { detail = (await response.json()).detail || detail; } catch (_) { /* the body was not JSON */ }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return response.status === 204 ? null : response;
}
