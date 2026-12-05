/**
 * Opening a 3D or 2D lab from a lesson: one small URL protocol that every lab
 * understands. A lesson names the lab and what to show (model, component,
 * level, process step or preset) plus the learning context, and the lab reads
 * it on load. Pure functions only, so lessons, quizzes and tests share them.
 */

export type LabId = "fab" | "chip" | "transistors" | "switching" | "logic" | "circuits" | "cpu" | "wafer" | "process" | "cross-section" | "packaging";

export interface LabTarget {
  lab: LabId;
  /** Engine model id (e.g. "finfet", "wafer-200"). */
  model?: string;
  /** Component id inside the model, selected and framed on arrival. */
  component?: string;
  /** Exploration level of the model (or chip-explorer level id). */
  level?: string;
  /** Process-flow step id (process explorer and cross-section lab). */
  step?: string;
  /** Lab preset (logic gate type, circuit preset, switching state). */
  preset?: string;
}

export interface LearningContext {
  /** Lesson slug the learner came from. */
  from?: string;
  /** Lesson title, for the "back to lesson" banner. */
  title?: string;
  /** What to do or look for in the lab. */
  task?: string;
}

export interface LabInfo {
  id: LabId;
  title: string;
  href: string;
  /** 3D (engine) or 2D lab. */
  kind: "3d" | "2d";
  /** Which target fields the lab reads. */
  accepts: Array<Exclude<keyof LabTarget, "lab">>;
  /** Model ids the lab can show (for validation), if it takes `model`. */
  models?: string[];
}

export const LABS: Record<LabId, LabInfo> = {
  /** A manufacturing lesson at /labs/manufacturing/<preset>/ (preset = lesson id from src/lib/labs/fabModules.ts). */
  fab: { id: "fab", title: "Manufacturing lab lesson", href: "/labs/manufacturing/", kind: "3d", accepts: ["preset", "step"] },
  chip: { id: "chip", title: "Inside a Chip", href: "/labs/inside-a-chip/", kind: "3d", accepts: ["level", "model", "component"], models: ["planar-mosfet", "finfet", "gaa-nanosheet"] },
  transistors: { id: "transistors", title: "Transistor explorer", href: "/labs/transistor/", kind: "3d", accepts: ["model", "component", "level"], models: ["planar-mosfet", "finfet", "gaa-nanowire", "gaa-nanosheet"] },
  switching: { id: "switching", title: "Transistor simulator", href: "/labs/transistor-simulator/", kind: "3d", accepts: ["preset", "component"], models: ["nano-channel"] },
  logic: { id: "logic", title: "Logic gate lab", href: "/labs/logic-gates/", kind: "2d", accepts: ["preset"] },
  circuits: { id: "circuits", title: "Circuit builder", href: "/labs/circuit-builder/", kind: "2d", accepts: ["preset"] },
  cpu: { id: "cpu", title: "CPU architecture explorer", href: "/labs/cpu/", kind: "3d", accepts: ["level", "component"], models: ["cpu-architecture"] },
  wafer: { id: "wafer", title: "Wafer explorer", href: "/labs/manufacturing/wafer/", kind: "3d", accepts: ["model", "level", "component"], models: ["wafer-150", "wafer-200", "wafer-300"] },
  process: { id: "process", title: "Manufacturing process explorer", href: "/labs/manufacturing/process/", kind: "3d", accepts: ["step", "component"] },
  "cross-section": { id: "cross-section", title: "Wafer cross-section", href: "/labs/manufacturing/cross-section/", kind: "2d", accepts: ["step"] },
  packaging: { id: "packaging", title: "Chip packaging explorer", href: "/lab/packaging/", kind: "3d", accepts: ["model", "level", "component"], models: ["flip-chip-bga", "processor-package"] },
};

const FIELDS = ["model", "component", "level", "step", "preset"] as const;

/** The link that opens a lab with a target and learning context. */
export function labHref(target: LabTarget, ctx: LearningContext = {}): string {
  const lab = LABS[target.lab];
  const q = new URLSearchParams();
  // A manufacturing lesson is its own page: the preset names it and is not repeated in the query.
  const base = target.lab === "fab" && target.preset ? `${lab.href}${target.preset}/` : lab.href;
  for (const f of FIELDS) if (target[f] && !(target.lab === "fab" && f === "preset")) q.set(f, String(target[f]));
  if (ctx.from) q.set("from", ctx.from);
  if (ctx.title) q.set("lesson", ctx.title);
  if (ctx.task) q.set("task", ctx.task);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

export interface Launch {
  model?: string;
  component?: string;
  level?: string;
  step?: string;
  preset?: string;
  context: LearningContext;
}

const SAFE = /^[A-Za-z0-9_-]{1,64}$/;
const clean = (v: string | null) => (v && SAFE.test(v) ? v : undefined);
const text = (v: string | null, max = 200) => (v ? v.slice(0, max) : undefined);

/** Read a launch from a query string. Ids are restricted to safe characters; free text is length-limited. */
export function parseLaunch(search: string): Launch {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const from = clean(q.get("from"));
  return {
    model: clean(q.get("model")),
    component: clean(q.get("component")),
    level: clean(q.get("level")),
    step: clean(q.get("step")),
    preset: clean(q.get("preset")),
    context: { from, title: text(q.get("lesson"), 120), task: text(q.get("task")) },
  };
}

/** Where "back to the lesson" goes. */
export const lessonHref = (slug: string) => `/semiconductors/learn/${slug}/`;
