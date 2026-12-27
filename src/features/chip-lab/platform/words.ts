/**
 * Where work is kept, in words, so the shared messages are true on the website and in the Mac app. Chosen when the
 * application is built (not while it runs), so the engines' workers use the same words as the pages.
 */
const WEB = {
  /** "Saved to …" */
  home: "your account",
  homeStart: "Your account",
  /** "the latest copy …" */
  inHome: "in your account",
  /** "Couldn't …" */
  reachHome: "reach your account",
  /** "a draft kept …" */
  draftsIn: "in this browser",
  /** The program the engines and drafts depend on. */
  host: "This browser",
  /** Where a project may have changed meanwhile. */
  elsewhere: "on another device or tab",
  elsewhereStart: "Another tab or device",
  elsewhereShort: "on another device",
  /** Where an unsaved draft can't be seen. */
  notThere: "on other devices",
  /** What to do when saving or loading fails. */
  check: "Check your connection and try again.",
  /** How an engine arrives. */
  fetching: "downloading",
  fetch: "download",
  /** Where the engines run. */
  runsIn: "in your browser",
  /** The same, in a run's log. */
  ranIn: "in the browser",
  enginesIn: "in this browser",
  /** The engines, by where they run. */
  engine: "the browser engine",
  engineStart: "The browser engine",
  simulator: "the browser simulator",
  /** Where unsaved typing is kept. */
  draftStore: "Browser storage",
  keepDraft: "keep a browser draft",
  /** Whether projects can be read and saved with no internet connection. */
  offline: false,
  /** Who can see a project. */
  visibility: "Private, except through share links you make",
  /** What the editor's automatic colours follow. */
  sameColours: "Same as the site (follows this device)",
};

export type PlaceWords = typeof WEB;

const MAC: PlaceWords = {
  home: "this Mac",
  homeStart: "This Mac",
  inHome: "on this Mac",
  reachHome: "read the saved project",
  draftsIn: "in this app",
  host: "This Mac",
  elsewhere: "in another window or app",
  elsewhereStart: "Another window or app",
  elsewhereShort: "in another window",
  notThere: "on the website or other computers",
  check: "Check that the disk isn't full and try again.",
  fetching: "loading",
  fetch: "load",
  runsIn: "on this Mac",
  ranIn: "on this Mac",
  enginesIn: "on this Mac",
  engine: "Chip Lab's engine",
  engineStart: "Chip Lab's engine",
  simulator: "Chip Lab's simulator",
  draftStore: "The app's draft storage",
  keepDraft: "keep a draft",
  offline: true,
  visibility: "Private: on this Mac, and in your account if Sync is on",
  sameColours: "Same as this Mac",
};

export const place: PlaceWords = process.env.NEXT_PUBLIC_CHIP_LAB_PLACE === "mac" ? MAC : WEB;

/** Keys as this place writes them: Ctrl+S on the website (which serves every system), ⌘S in the Mac app. */
export const keys = (text: string): string =>
  place === MAC ? text.replace(/Ctrl\+(?!Space)/g, "⌘").replace(/⌘Shift\+/g, "⇧⌘").replace(/Shift\+/g, "⇧").replace(/Alt\+/g, "⌥") : text;
