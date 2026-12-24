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
  /** Whether projects can be read and saved with no internet connection. */
  offline: false,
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
  offline: true,
};

export const place: PlaceWords = process.env.NEXT_PUBLIC_CHIP_LAB_PLACE === "mac" ? MAC : WEB;
