const NICE = [1, 2, 5];

/** Largest 1-2-5 × 10ⁿ length (m) that fits `maxM`, for the scale bar. Pure. */
export function niceLength(maxM: number): number {
  if (!(maxM > 0)) return 0;
  const exp = Math.floor(Math.log10(maxM));
  let best = Math.pow(10, exp);
  for (const n of NICE) {
    const v = n * Math.pow(10, exp);
    if (v <= maxM) best = v;
  }
  return best;
}
