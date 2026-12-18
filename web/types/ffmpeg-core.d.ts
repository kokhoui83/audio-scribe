// The @ffmpeg/core package ships no types of its own; this declares the part
// the web edition uses. The factory takes emscripten module overrides (the
// wasm bytes, a logger) and resolves to the core module.

declare module "@ffmpeg/core" {
  const createFFmpegCore: (overrides?: Record<string, unknown>) => Promise<import("../src/adapters/ffmpeg-decoder.ts").FfmpegCore>;
  export default createFFmpegCore;
}
