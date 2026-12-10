/**
 * Integrated loudness, LUFS (ITU-R BS.1770 / EBU R128): K-weighting, 400 ms blocks every 100 ms,
 * gated at -70 LUFS and then 10 LU under the mean. The audio here is mono (both channels
 * averaged); a stereo track's channels add up to 3 dB more, so that's added back.
 */
export function loudness(x: Float32Array, sr = 44100): number {
  // K-weighting at this sample rate: a high shelf (+4 dB above ~1.7 kHz), then a high-pass at ~38 Hz
  const shelf = (() => {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan((Math.PI * f0) / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    return [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  })();
  const high = (() => {
    const f0 = 38.13547087602444, Q = 0.5003270373238773, K = Math.tan((Math.PI * f0) / sr);
    const a0 = 1 + K / Q + K * K;
    return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  })();
  const run = (c: number[], input: Float32Array) => {
    const out = new Float32Array(input.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) { const v = input[i], y = c[0] * v + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; out[i] = y; }
    return out;
  };
  const k = run(high, run(shelf, x));
  const step = Math.round(sr * 0.1), win = step * 4, blocks: number[] = [];
  const sq = new Float64Array(Math.floor(k.length / step));
  for (let b = 0; b < sq.length; b++) { let s = 0; for (let i = b * step; i < (b + 1) * step; i++) s += k[i] * k[i]; sq[b] = s; }
  for (let b = 0; b + 4 <= sq.length; b++) blocks.push((sq[b] + sq[b + 1] + sq[b + 2] + sq[b + 3]) / win);
  const lufsOf = (ms: number) => -0.691 + 10 * Math.log10(ms + 1e-12) + 3.0103;
  const abs = blocks.filter((ms) => lufsOf(ms) > -70);
  if (!abs.length) return -70;
  const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
  const rel = abs.filter((ms) => lufsOf(ms) > lufsOf(mean) - 10);
  return Math.round(lufsOf(rel.reduce((a, b) => a + b, 0) / rel.length) * 100) / 100;
}
