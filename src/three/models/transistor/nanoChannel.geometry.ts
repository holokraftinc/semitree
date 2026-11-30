/** Nanoscale cross-section of an n-channel transistor (nm). A thin slice: Z is only the slice thickness. */
export const NC = {
  x: 60,
  halfZ: 10,
  bodyDepth: 50,
  junction: 22,
  gateHalf: 18,
  inversion: 2,
  depletion: { halfX: 26, bottom: -16 },
  interfacial: 0.6,
  highK: 1.6,
  gateTop: 30,
  spacer: 8,
} as const;

export const NC_Y = {
  oxTop: NC.interfacial + NC.highK,
} as const;
