// Assembles the web edition's page into dist/: the built page is the server's
// static/ folder with one file swapped — js/transport.js becomes the local
// transport over the engine worker (plan, decision 8) — plus the engine worker
// itself. The layout mirrors how the server serves the page (index.html at /,
// the static assets under /static/), so the shared index.html's /static/…
// paths resolve unchanged on any static host.
//
//   node build.mjs        assemble dist/
//
// The engine worker and the local transport are bundled with esbuild; the rest
// of the page modules are plain JavaScript and are copied as they are.

import { build } from "esbuild";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const static_dir = join(root, "scribe", "entrypoints", "static");
const dist = join(here, "dist");

// The node: built-ins the engine worker's dependencies reach for (diarization-js
// reads the filesystem on node); they are dynamic imports the browser never
// takes, so they are left external rather than bundled.
const node_externals = [
  "node:fs", "node:fs/promises", "node:path", "node:os", "node:util", "node:crypto",
  "node:stream", "node:events", "node:buffer", "node:url", "node:worker_threads",
  "node:http", "node:https", "node:zlib", "node:net", "node:tls", "node:dns",
  "node:child_process", "node:readline", "node:string_decoder", "node:querystring",
  "node:async_hooks", "node:assert", "node:performance",
];

const bundle = (entry, outfile, external = []) =>
  build({ entryPoints: [entry], bundle: true, format: "esm", outfile, sourcemap: true, external, logLevel: "warning" });

const main = async () => {
  await rm(dist, { recursive: true, force: true });
  await mkdir(join(dist, "static", "js"), { recursive: true });

  // The engine worker and the local transport, bundled. The transport is the one
  // file swapped for the server's HTTP transport.js (decision 8).
  await bundle(join(here, "src", "engine", "main.ts"), join(dist, "static", "js", "engine.js"), node_externals);
  await bundle(join(here, "src", "engine", "transport-local.ts"), join(dist, "static", "js", "transport.js"));

  // The page's own modules: plain JavaScript, copied as they are — except
  // transport.js, which is the local transport bundled above.
  const js = join(static_dir, "js");
  for (const name of await readdir(js)) {
    if (name === "transport.js") continue;
    await cp(join(js, name), join(dist, "static", "js", name));
  }

  // The page shell and its styles, served at / and /static/ as on the server.
  await cp(join(static_dir, "index.html"), join(dist, "index.html"));
  for (const name of await readdir(static_dir)) {
    if (name.endsWith(".css") || name.endsWith(".svg")) await cp(join(static_dir, name), join(dist, "static", name));
  }

  console.log("assembled dist/");
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
