/** Gate-all-around nanosheet n-FET dimensions (nm), roughly a 3 nm–2 nm-class device. */
export const GA = {
  x: 70,
  z: 50,
  depth: 30,
  stiTop: 20,
  /** Half-width of the sheets and sub-fin (z). */
  sheetHalfWidth: 15,
  sheetThickness: 6,
  sheetBottoms: [26, 40, 54],
  /** Sheets extend from -sheetEnd to +sheetEnd (x), ending in the source/drain epitaxy. */
  sheetEnd: 15,
  gate: { length: 12, top: 88, halfZ: 34 },
  hk: 1.5,
  spacer: 9,
  epi: { start: 15, end: 55, bottom: 18, top: 72, halfZ: 21 },
  contact: { inner: 26, outer: 46, halfZ: 18, bottom: 66, top: 112 },
} as const;

export const sheetTop = (i: number) => GA.sheetBottoms[i] + GA.sheetThickness;
