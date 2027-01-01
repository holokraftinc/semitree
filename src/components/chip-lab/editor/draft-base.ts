/**
 * Which saved copy a browser draft was written from. Both editors keep it with their drafts: a draft whose copy is no
 * longer the one in the account must go through the page's conflict choices, never straight over the newer copy.
 */
import { place } from "@/features/chip-lab/platform/words";

export interface DraftBase {
  revision: number;
  updatedAt: string | null;
}

export interface DraftBaseFields {
  /** The saved design's updated_at when editing began. */
  baseUpdatedAt: string | null;
  /** The saved design's revision when editing began. Missing in drafts written before it was kept. */
  baseRevision?: number;
}

export const draftBaseFields = (base: DraftBase): DraftBaseFields => ({ baseUpdatedAt: base.updatedAt, baseRevision: base.revision });

/** Reads the base from a stored draft of unknown shape. */
export function parseDraftBase(d: Partial<DraftBaseFields>): DraftBaseFields {
  return {
    baseUpdatedAt: typeof d.baseUpdatedAt === "string" ? d.baseUpdatedAt : null,
    ...(Number.isInteger(d.baseRevision) ? { baseRevision: d.baseRevision } : {}),
  };
}

/** Whether the account's copy is a different one from the copy this draft was written from (or that isn't known). */
export function isStaleDraft(draft: DraftBaseFields, account: DraftBase): boolean {
  if (draft.baseRevision !== undefined) return draft.baseRevision !== account.revision;
  if (!draft.baseUpdatedAt || !account.updatedAt) return true;
  return new Date(draft.baseUpdatedAt).getTime() !== new Date(account.updatedAt).getTime();
}

export const staleDraftText = (time: string) => `Restored your unsaved draft from ${time}. ${place.homeStart} has a newer copy, so nothing is saved until you choose which one to keep.`;
