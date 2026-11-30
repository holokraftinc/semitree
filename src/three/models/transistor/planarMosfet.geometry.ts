/** Planar n-MOSFET dimensions (nm), roughly a 32–45 nm-class device. */
export const PL = {
  x: 95,
  z: 55,
  /** Half-width of the active region (z). */
  active: 40,
  depth: 70,
  sti: 45,
  /** Source/drain junction depth. */
  well: 25,
  channelDepth: 3,
  gate: { length: 30, top: 55 },
  ox: 2,
  spacer: 10,
  contact: { inner: 45, outer: 72, z: 26, top: 95 },
} as const;
