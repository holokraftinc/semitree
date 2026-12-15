/**
 * The format of hands-on project work that learners saved in their browser
 * (localStorage "semitree.projects") while the Projects section existed.
 *
 * The Projects section was removed on 2026-12-15
 * (docs/LABS_AND_PROJECTS_REMOVAL.md). Only what is needed to keep that work
 * is left here: reading the stored format safely, so that "Import work saved
 * in this browser" (src/lib/auth/import-anonymous-work.ts) can still copy it
 * into the learner's account (project_progress, which is kept, data
 * included). Nothing writes this store any more.
 */
import type { Response } from "@/lib/learn/quiz";

export const PROJECT_STORE_KEY = "semitree.projects";

export type CopyStatus = "in_progress" | "completed";

export interface AnswerRecord {
  response: Response;
  correct: boolean;
}

export interface ProjectCopy {
  copyId: string;
  projectId: string;
  name: string;
  status: CopyStatus;
  /** Indices of the steps the learner ticked off. */
  steps: number[];
  notes: string;
  answers: Record<string, AnswerRecord>;
  thumbnail?: string;
  startedAt: string;
  updatedAt: string;
  /** Set when the learner submits the finished project. */
  submittedAt?: string;
}

export interface ProjectStore {
  version: 1;
  copies: ProjectCopy[];
}

export const emptyStore = (): ProjectStore => ({ version: 1, copies: [] });

const isCopy = (v: unknown): v is ProjectCopy => {
  const c = v as ProjectCopy;
  return (
    !!c &&
    typeof c.copyId === "string" &&
    typeof c.projectId === "string" &&
    typeof c.name === "string" &&
    (c.status === "in_progress" || c.status === "completed") &&
    Array.isArray(c.steps) &&
    typeof c.notes === "string" &&
    !!c.answers &&
    typeof c.answers === "object" &&
    typeof c.startedAt === "string" &&
    typeof c.updatedAt === "string"
  );
};

/** Parse stored JSON; anything malformed is dropped rather than trusted. */
export function parseStore(raw: string | null): ProjectStore {
  try {
    const v = JSON.parse(raw ?? "null") as ProjectStore | null;
    if (!v || v.version !== 1 || !Array.isArray(v.copies)) return emptyStore();
    return { version: 1, copies: v.copies.filter(isCopy) };
  } catch {
    return emptyStore();
  }
}
