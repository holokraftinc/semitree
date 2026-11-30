import type { ExplorationState } from "@/three";
import type { Architecture } from "./journey";

/**
 * Save and Share for the chip explorer.
 *
 * `ExplorationPersistence` is the integration point for accounts: a later
 * phase implements it with Supabase (saved explorations per user, share
 * links with RLS). Until then `guestPersistence` keeps saves in this browser
 * only and encodes shared views entirely in the link, so nothing is sent to
 * any server and no login is needed.
 */

export interface ChipExploration {
  format: "semitree.chip-explorer";
  version: 1;
  journeyLevel: number;
  architecture: Architecture;
  engine: ExplorationState;
  savedAt: string;
  title?: string;
}

export interface SaveOutcome {
  ok: boolean;
  /** Where it was saved, in words, for the UI. */
  where: string;
  error?: string;
}

export interface ExplorationPersistence {
  readonly kind: "guest" | "account";
  save(e: ChipExploration): Promise<SaveOutcome>;
  /** Most recent first. */
  list(): Promise<ChipExploration[]>;
  /** A link that opens this exploration. */
  shareUrl(e: ChipExploration, baseUrl: string): Promise<string>;
}

const KEY = "semitree.chip-explorer.saves";
const MAX = 10;

function readLocal(): ChipExploration[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list.filter(isChipExploration) as ChipExploration[]) : [];
  } catch {
    return [];
  }
}

export function isChipExploration(v: unknown): v is ChipExploration {
  const o = v as Partial<ChipExploration> | null;
  return !!o && o.format === "semitree.chip-explorer" && o.version === 1 && typeof o.journeyLevel === "number" && typeof o.engine === "object";
}

/** URL-safe base64 of UTF-8 JSON. */
export function encodeShare(e: ChipExploration): string {
  const bytes = new TextEncoder().encode(JSON.stringify(e));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeShare(s: string): ChipExploration | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return isChipExploration(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export const guestPersistence: ExplorationPersistence = {
  kind: "guest",
  async save(e) {
    try {
      const list = [e, ...readLocal()].slice(0, MAX);
      window.localStorage.setItem(KEY, JSON.stringify(list));
      return { ok: true, where: "this browser" };
    } catch {
      return { ok: false, where: "this browser", error: "This browser blocked local storage, so the view couldn't be saved. Use Share to keep a link instead." };
    }
  },
  async list() {
    return readLocal();
  },
  async shareUrl(e, baseUrl) {
    return `${baseUrl}#s=${encodeShare(e)}`;
  },
};
