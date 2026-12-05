/**
 * The learning content model:
 *   Category → Learning path → Module → Lesson / Interactive activity / Quiz.
 *
 * Content lives as JSON in src/content/learn/ (separate from UI code). New
 * modules are added by editing JSON; nothing in the 3D engine changes. Labs
 * are referenced by a LabTarget (lab, model, component, level, step, preset).
 */
import type { LabTarget } from "./labLaunch";
import type { Question } from "./quiz";
import type { LessonVisualKey } from "@/lib/knowledge/semi-lessons";

export type CategoryId =
  | "fundamentals"
  | "materials"
  | "chip-architecture"
  | "transistors"
  | "manufacturing"
  | "vlsi-design"
  | "packaging"
  | "testing"
  | "supply-chain"
  | "ai-chips"
  | "india";

export type ExplanationLevel = "beginner" | "intermediate" | "advanced";
export const LEVELS: Array<{ id: ExplanationLevel; label: string; about: string }> = [
  { id: "beginner", label: "Beginner", about: "Simple explanations and analogies." },
  { id: "intermediate", label: "Intermediate", about: "Engineering terms and practical examples." },
  { id: "advanced", label: "Advanced", about: "Device architecture, materials and manufacturing detail." },
];

/** The kinds of learning material the platform supports (shown as badges). */
export type LessonType = "written" | "diagram" | "3d-model" | "guided" | "animation" | "simulation" | "quiz" | "check";
export const LESSON_TYPES: Record<LessonType, string> = {
  written: "Written lesson",
  diagram: "Diagram",
  "3d-model": "Interactive 3D model",
  guided: "Guided exploration",
  animation: "Animation",
  simulation: "Simulation",
  quiz: "Quiz",
  check: "Knowledge check",
};

/** A published, checkable source. Never invent a URL or DOI. */
export interface Reference {
  id: string;
  title: string;
  author?: string;
  publisher?: string;
  year?: number;
  edition?: string;
  url?: string;
  kind: "textbook" | "paper" | "standard" | "roadmap" | "resource";
}

export interface Activity {
  id: string;
  title: string;
  /** 3d-model: explore a model; guided: follow steps; animation: watch a process; simulation: change inputs. */
  kind: "3d-model" | "guided" | "animation" | "simulation";
  summary: string;
  lab: LabTarget;
  /** What to look for (passed to the lab as the learning context). */
  task: string;
  /** For guided explorations: the steps to follow in the lab. */
  steps?: string[];
}

export type ModuleItem =
  /** ref: "semi:<slug>" (existing lesson), "learn:<slug>" (structured lesson), "material:<slug>", "equipment:<slug>" */
  | { type: "lesson"; ref: string }
  | { type: "activity"; activity: Activity }
  | { type: "quiz"; ref: string };

export interface Module {
  id: string;
  title: string;
  summary: string;
  items: ModuleItem[];
}

export interface LearningPath {
  id: string;
  title: string;
  summary: string;
  /** Who the path is for: beginner, intermediate or advanced. */
  level: ExplanationLevel;
  /** A featured step-by-step path (shown numbered on /learn). */
  featured?: boolean;
  modules: Module[];
}

export interface Category {
  id: CategoryId;
  letter: string;
  title: string;
  summary: string;
  paths: LearningPath[];
}

export type LessonBlock =
  | { type: "diagram"; visualKey: LessonVisualKey; caption: string }
  | { type: "activity"; activity: Activity }
  | { type: "check"; questions: Question[] }
  | { type: "table"; caption: string; columns: string[]; rows: string[][]; source: string }
  /** A logic gate drawn with its truth table (types from src/lib/lab/logic.ts). */
  | { type: "gate"; gate: "NOT" | "AND" | "OR" | "NAND" | "NOR" | "XOR" | "XNOR"; caption: string }
  /** A short code listing (e.g. Verilog). Illustrative, not a full design. */
  | { type: "code"; language: "verilog"; caption: string; code: string };

/** A lesson written for this platform, with all three explanation levels. */
export interface StructuredLesson {
  slug: string;
  title: string;
  summary: string;
  category: CategoryId;
  prerequisites?: string[];
  levels: Record<ExplanationLevel, string[]>;
  /** An everyday analogy (shown at beginner level). */
  analogy?: string;
  /** A practical, real-world example of the idea. */
  example?: { title: string; body: string };
  blocks: LessonBlock[];
  /** Glossary entry ids. */
  keyTerms: string[];
  takeaways: string[];
  /** Reference ids from src/content/learn/references.json. */
  references: string[];
  quiz?: string;
  next?: string;
}

/** Extras for an existing lesson: lab activities, a quiz and level text. */
export interface LessonExtras {
  activities?: Activity[];
  quiz?: string;
  levels?: Partial<Record<ExplanationLevel, string[]>>;
}

export interface GlossaryEntry {
  id: string;
  term: string;
  definition: string;
  beginner: string;
  technical: string;
  related: string[];
  /** Lesson refs, as in ModuleItem. */
  lessons: string[];
  components: Array<{ label: string; lab: LabTarget }>;
  references: string[];
}
