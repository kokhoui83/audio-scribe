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
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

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

// onnxruntime-web is pinned to the top-level install: the nested one under
// @huggingface/transformers is a dev build whose version string the loader
// turns into a CDN URL, and the aliases below keep esbuild's node resolution
// from picking it up.
const ort_web = join(here, "node_modules", "onnxruntime-web");

const bundle = (entry, outfile, external = []) =>
  build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    outfile,
    sourcemap: true,
    external,
    alias: { "onnxruntime-web": ort_web, "onnxruntime-web/webgpu": join(ort_web, "dist", "ort.webgpu.bundle.min.mjs") },
    logLevel: "warning",
  });

// Every file under dir, as URLs relative to the worker's own location ("./…"),
// sourcemaps aside: the service worker's precache list is the build's own
// output, so it cannot drift from what the build assembles.
const walk = async (dir, prefix = ".") => {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...(await walk(join(dir, entry.name), `${prefix}/${entry.name}`)));
    else if (!entry.name.endsWith(".map")) found.push(`${prefix}/${entry.name}`);
  }
  return found;
};

const main = async () => {
  await rm(dist, { recursive: true, force: true });
  await mkdir(join(dist, "static", "js"), { recursive: true });

  // The engine worker and the local transport, bundled. The transport is the one
  // file swapped for the server's HTTP transport.js (decision 8).
  await bundle(join(here, "src", "engine", "main.ts"), join(dist, "static", "js", "engine.js"), node_externals);
  await bundle(join(here, "src", "engine", "transport-local.ts"), join(dist, "static", "js", "transport.js"));

  // The two wasm runtimes the engine worker fetches at runtime, beside the
  // worker itself: onnxruntime-web's glue resolves its wasm against
  // import.meta.url (the worker's own URL, so /static/js/), and @ffmpeg/core
  // does the same (new URL("ffmpeg-core.wasm", import.meta.url)). esbuild
  // bundles neither — they are fetched, so they must be served: without them
  // the page fetches a 404 (an HTML error page) and WebAssembly.instantiate
  // fails on it ("expected magic word … found 3c 21 44 4f"). The ort variant
  // is the one the pinned bundle is built against (ort.bundle.min.mjs names
  // ort-wasm-simd-threaded.jsep.wasm); a version bump that changes it changes
  // the file name here. Shipped, not fetched from a CDN: the service worker
  // precaches the build's own output, so the page works offline after the
  // first run (FR-80) on any static host.
  // onnxruntime-web resolves its glue and binary against import.meta.url, and
  // transformers.js's loader points it at a CDN unless the adapters override it.
  // Each pair below is copied next to the worker and then pinned by the adapters'
  // wasmPaths, so the runtime never reaches for a CDN URL. The variant is the one
  // the bundle the adapter imports asks for: the default entry (ort.bundle.min.mjs,
  // used by the VAD and the diarizer) names the jsep variant, the webgpu entry
  // (ort.webgpu.bundle.min.mjs, used through transformers.js) names the asyncify
  // one. A version bump that changes either name changes the file names here.
  const runtime_wasm = [
    ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.mjs"],
    ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.wasm"],
    ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.mjs"],
    ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.asyncify.wasm"],
    ["node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm", "ffmpeg-core.wasm"],
  ];
  for (const [from, to] of runtime_wasm) {
    await cp(join(here, from), join(dist, "static", "js", to));
  }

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

  // The PWA (plan, step 16; FR-80): the manifest, the service worker with the
  // build's own output injected as its precache list and cache name, and the
  // manifest link in the page's head. The worker's precache list is generated
  // from the files above, so it cannot drift from what the build assembles.
  await cp(join(here, "src", "page", "manifest.json"), join(dist, "manifest.json"));

  // The page shell, with the manifest link and the models' license line the
  // plan asks for (its risks table: the CC-BY-4.0 weights are attributed on
  // the page, as the server's README does). The server's page keeps its
  // no-build character; only the web edition's copy carries these. This runs
  // before the cache name is computed, so the name reflects the bytes served.
  const html = await readFile(join(dist, "index.html"), "utf8");
  const license =
    '  <footer class="sub">The models it downloads have their own licenses: the Whisper models are MIT, the Silero VAD model is MIT, and the speaker-diarization weights (wespeaker embeddings, PLDA) are CC-BY-4.0.</footer>\n';
  await writeFile(
    join(dist, "index.html"),
    html
      .replace("</head>", '  <link rel="manifest" href="./manifest.json">\n</head>')
      .replace("</main>", `${license}</main>`),
  );

  // The cache name is a hash of the build's own output — each path and the
  // bytes under it — so any change (an edit, an addition, a removal, a rename)
  // produces a new name and activate evicts the old cache. The paths are sorted
  // so the name does not depend on the filesystem's entry order.
  const paths = (await walk(dist)).sort();
  const digest = createHash("sha256");
  for (const path of paths) {
    digest.update(path);
    digest.update(await readFile(join(dist, path.slice(2))));
  }
  const cache_name = `scribe-page-${digest.digest("hex").slice(0, 12)}`;
  const shell = ["./", ...paths];
  await build({
    entryPoints: [join(here, "src", "page", "sw.ts")],
    bundle: true,
    format: "iife",
    define: { __PRECACHE__: JSON.stringify(shell), __CACHE_NAME__: JSON.stringify(cache_name) },
    outfile: join(dist, "sw.js"),
    logLevel: "warning",
  });

  console.log("assembled dist/");
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
