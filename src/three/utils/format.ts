/** Format a length in metres with a sensible unit and 3 significant figures. */
export function formatLength(meters: number): string {
  const abs = Math.abs(meters);
  const fmt = (v: number) => {
    const s = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
  };
  if (abs >= 1) return `${fmt(meters)} m`;
  if (abs >= 1e-3) return `${fmt(meters * 1e3)} mm`;
  if (abs >= 1e-6) return `${fmt(meters * 1e6)} µm`;
  return `${fmt(meters * 1e9)} nm`;
}
