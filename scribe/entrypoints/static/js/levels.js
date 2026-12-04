// Reads how loud an input is, from the same stream that is being recorded. Nothing is played back.

// Returns { peak(), close() }: peak() is the highest absolute sample since it was last asked (0 to 1).
export function readerFor(input) {
  const context = new AudioContext();
  context.resume().catch(() => { /* a context that cannot start reads silence; the page then says so */ });
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  context.createMediaStreamSource(input.stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    peak() {
      analyser.getFloatTimeDomainData(samples);
      let highest = 0;
      for (const sample of samples) highest = Math.max(highest, Math.abs(sample));
      return highest;
    },
    close: () => context.close().catch(() => { /* already closed */ }),
  };
}
