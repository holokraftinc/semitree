import { GA } from "./gaa.geometry";

/**
 * Gate-all-around nanowire n-FET dimensions (nm). Outer parts (gate, spacers,
 * epitaxy, contacts) match the nanosheet model so the two compare directly;
 * the channel is three round wires instead of three wide sheets.
 */
export const NW = {
  ...GA,
  radius: 4,
  centres: [29, 43, 57],
  /** Wires extend from -wireEnd to +wireEnd (x). */
  wireEnd: 15,
} as const;

/** Half-size of the square opening around one wire and its dielectric. */
export const nwOuter = NW.radius + NW.hk;
export const nwStackTop = NW.centres[NW.centres.length - 1] + nwOuter;
