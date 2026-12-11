// PWA registration (plan, step 16; FR-80): the service worker keeps the page
// alive offline after its first online run. Registration is best-effort: the
// page works without it, and a failure here (a non-secure origin, a browser
// without service workers) is not something the user should see.
//
// The worker's own file sits beside the page (dist/sw.js), so it is reached
// relative to the page's URL — the same relative resolution the page's other
// assets use.

if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  // The registration API, reached without the runtime's types at build time
  // (the same local-typing reason sw.ts uses).
  const workers = (navigator as unknown as { serviceWorker: { register(scriptURL: URL): Promise<unknown> } }).serviceWorker;
  workers.register(new URL("sw.js", location.href)).catch(() => {
    /* the page works without the worker; offline is a bonus, not a requirement */
  });
}
