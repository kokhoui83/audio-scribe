// Loaded before the unit and acceptance tests (package.json): drops the engine's own "scribe:" console
// lines, which every engine in the suite writes (QR-14) and which would bury a failure's output. The tests
// that check those lines put their own mock on the console and see every line. SCRIBE_LOG=1 shows them.

if (process.env.SCRIBE_LOG !== "1") {
  for (const level of ["info", "warn", "error"] as const) {
    const write = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      if (args[0] !== "scribe:") write(...args);
    };
  }
}
