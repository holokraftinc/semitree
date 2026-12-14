/**
 * Limits for Chip Lab synthesis. Every synthesis job is bounded: a request over a limit is refused before Yosys
 * starts, and a running job is stopped (its worker terminated) when it passes a time limit.
 */
export const SYNTHESIS_LIMITS = {
  /** Characters in one design file (same as the compiler and the editor's Open limit). */
  maxFileChars: 200_000,
  /** Characters across all design files of one job. */
  maxTotalChars: 400_000,
  maxFiles: 8,
  /** Wall-clock time for the synthesis script, counted from when Yosys has loaded. */
  synthTimeoutMs: 60_000,
  /**
   * Time to download (about 16 MB compressed, 79 MB unpacked), verify and compile Yosys on the first run.
   * Long because a phone on mobile data can need it; later runs load from the browser cache.
   */
  loadTimeoutMs: 240_000,
  /** Log characters kept (Yosys is chatty); the cut is said. */
  maxLogChars: 400_000,
  /** Netlist JSON characters accepted from Yosys. Bigger designs are reported but not parsed or shown. */
  maxNetlistChars: 8_000_000,
  /** Cells listed individually in the panel. Counts always cover every cell. */
  maxCellsListed: 2_000,
} as const;

export type SynthesisLimits = typeof SYNTHESIS_LIMITS;
