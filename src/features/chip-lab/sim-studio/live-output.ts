/**
 * What a running simulation prints, handed to the page a few times a second instead of once a line, so a testbench that
 * prints a lot doesn't slow the page down. Only the newest lines are kept here: the finished run has the full output.
 */
import type { OutputLine } from "./sim-types";

export const LIVE_LINES = 1000;
const EVERY_MS = 100;

export function liveOutput(show: (lines: OutputLine[], cut: boolean) => void) {
  let lines: OutputLine[] = [];
  let cut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    add(more: OutputLine[]) {
      lines = lines.concat(more);
      if (lines.length > LIVE_LINES) {
        lines = lines.slice(-LIVE_LINES);
        cut = true;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        show(lines, cut);
      }, EVERY_MS);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
