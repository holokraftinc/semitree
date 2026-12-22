import { useSyncExternalStore } from "react";

/** Where the cursor is and how big the active file is. */
export interface CursorInfo {
  line: number;
  col: number;
  lines: number;
  chars: number;
  /** Characters selected, and how many cursors there are. */
  selected: number;
  cursors: number;
}

export interface CursorStore {
  get(): CursorInfo;
  set(next: CursorInfo): void;
  subscribe(fn: () => void): () => void;
}

/**
 * The cursor changes with every key press. Kept outside React state so that only the few words that show it are drawn
 * again while someone types, not the whole workspace.
 */
export function createCursorStore(): CursorStore {
  let now: CursorInfo = { line: 1, col: 1, lines: 1, chars: 0, selected: 0, cursors: 1 };
  const subs = new Set<() => void>();
  return {
    get: () => now,
    set(next) {
      now = next;
      subs.forEach((f) => f());
    },
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

export const useCursor = (s: CursorStore): CursorInfo => useSyncExternalStore(s.subscribe, s.get, s.get);
