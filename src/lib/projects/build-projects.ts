/**
 * Hands-on projects (Phase 1, 2026-12-05; data-driven in Phase 7).
 *
 * Each project is a short, guided task done in labs and tools that already
 * exist on Semitree. Steps link straight into the lab, in the right state,
 * through labHref (the same deep links lessons use), so every link is checked
 * by build-projects.test.ts. Projects are JSON templates in src/content/projects;
 * progress is kept by src/lib/projects/progress.ts.
 *
 * Not to be confused with lib/projects/projects.ts, Semitree's own research
 * projects (India map, company database, …), which still live at /projects/<slug>.
 */
import { labHref, type LabTarget } from "@/lib/learn/labLaunch";
import type { Question } from "@/lib/learn/quiz";
import { PROJECT_FILES } from "@/content/projects";

export type ProjectLevel = "beginner" | "intermediate" | "advanced";

export const LEVEL_META: Record<ProjectLevel, { label: string; blurb: string }> = {
  beginner: { label: "Beginner", blurb: "No background needed. Start here if you are new to chips." },
  intermediate: { label: "Intermediate", blurb: "For when you know what a transistor and a logic gate are." },
  advanced: { label: "Advanced", blurb: "Longer builds that combine several labs." },
};

export interface ProjectStep {
  text: string;
  /** A lab to open for this step (validated), or a plain site path. */
  lab?: LabTarget;
  href?: string;
  linkLabel?: string;
}

export interface ProjectComponent {
  name: string;
  note: string;
}

export interface BuildProject {
  id: string;
  /** "library" projects are the 14 in the project library; "explore" are short guided looks in the labs. */
  group: "library" | "explore";
  level: ProjectLevel;
  title: string;
  /** One or two plain sentences: what you will make or find out. */
  summary: string;
  /** What you will have shown when you finish. */
  objective: string;
  minutes: number;
  /** Skills in plain words. */
  skills: string[];
  /** Lesson refs (e.g. "learn:inside-a-chip") to read before starting. */
  prerequisites: string[];
  /** The parts you work with. */
  components: ProjectComponent[];
  steps: ProjectStep[];
  /** The 3D view of the main part (validated lab target). */
  view3d?: LabTarget;
  /** The circuit, logic or process workspace where you build (validated lab target). */
  workspace?: LabTarget;
  /** What a correct result looks like. */
  expected: string;
  /** Why it works. */
  explanation: string;
  /** Lessons to read alongside (lesson refs). */
  lessons: string[];
  /** Learning-path (category) id this project belongs to. */
  category: string;
  /** The final assessment: questions graded in the workspace. */
  assessment: Question[];
}

export const BUILD_PROJECTS = PROJECT_FILES as BuildProject[];
export const LIBRARY_PROJECTS = BUILD_PROJECTS.filter((p) => p.group === "library");
export const EXPLORE_PROJECTS = BUILD_PROJECTS.filter((p) => p.group === "explore");
export const getBuildProject = (id: string) => BUILD_PROJECTS.find((p) => p.id === id);
export const projectHref = (id: string) => `/projects/build/${id}/`;

export function stepHref(s: ProjectStep): string | undefined {
  if (s.lab) return labHref(s.lab);
  return s.href;
}

export const PROJECT_LEVELS: ProjectLevel[] = ["beginner", "intermediate", "advanced"];
export const projectsAt = (level: ProjectLevel, group: BuildProject["group"] = "library") => BUILD_PROJECTS.filter((p) => p.level === level && p.group === group);
