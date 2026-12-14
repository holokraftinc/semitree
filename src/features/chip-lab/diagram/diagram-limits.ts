/**
 * Performance limits for the gate diagram. Every limit is shown to the learner when it applies.
 *
 * Measured in headless Chromium in the cloud container (docs/CHIP_LAB_DIAGRAM.md): a 344-cell 8x8 multiplier lays
 * out in about a second in the worker; a 1,513-cell 16x16 multiplier takes ~12 s and would draw ~15,000 SVG
 * elements, which still pans smoothly on a laptop but not on a phone.
 */
export const DIAGRAM_LIMITS = {
  /** Up to this many cells, every gate is drawn automatically. Above it the overview is drawn first. */
  autoDetailCells: 300,
  /** Hard cap for "draw every gate". Above it only the overview is drawn (the cell table still lists all). */
  maxDetailCells: 1000,
  /** Above this many cells the overview groups are merged so it stays under maxGroups. */
  maxGroups: 60,
  /** Gates rebuilt by ABC are traced back to source lines only up to this many cells in either netlist. */
  maxTraceCells: 20000,
  /** Layout + drawing time limit in the worker (the worker is terminated after it). */
  timeoutMs: 45000,
  /** Nodes per chunk inserted per animation frame. */
  chunkNodes: 150,
  /** Lines a single source range may cover in the line index (a whole always block, typically). */
  maxRangeLines: 400,
  /** Zoom range (1 = 100%). */
  minZoom: 0.03,
  maxZoom: 6,
  /** Below this zoom, text labels are hidden (level of detail), so large diagrams stay smooth. */
  labelZoom: 0.45,
} as const;
