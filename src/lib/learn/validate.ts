/**
 * Content checks: every reference between lessons, labs, models, components,
 * quizzes, glossary entries and sources must resolve. Run by the unit tests so
 * a bad JSON edit fails the build pipeline instead of breaking a page.
 */
import { getModel } from "@/three/models/registry";
import { GATES } from "@/lib/lab/logic";
import { PRESETS as CIRCUIT_PRESETS } from "@/lib/lab/circuit";
import { JOURNEY, modelForLevel } from "@/components/lab/chip/journey";
import { LABS, type LabTarget } from "./labLaunch";
import { CATEGORIES, EXTRA_SLUGS, GLOSSARY, QUIZZES, REFERENCES, STRUCTURED_LESSONS, extrasFor, getGlossaryEntry, getQuiz, getReference, resolveLesson } from "./curriculum";
import type { Question } from "./quiz";
import type { Activity } from "./types";
import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { sliceRects } from "@/lib/lab/fab/process";
import { ALL_STEPS, FlowRunner, defaultValues, stepIndex } from "@/lib/lab/fab/flow";
import { fabModule } from "@/lib/labs/fabModules";

const SWITCHING_PRESETS = ["off", "weak", "linear", "sat"];
/** Categories A–I follow the Phase 6 brief; chip architecture and AI chips follow as J and K. */
export const CATEGORY_ORDER = ["fundamentals", "materials", "transistors", "vlsi-design", "manufacturing", "packaging", "testing", "supply-chain", "india", "chip-architecture", "ai-chips"];
const CATEGORY_IDS = CATEGORY_ORDER;

function hasComponent(modelId: string, component: string): boolean {
  const m = getModel(modelId);
  return !!m?.components.has(component);
}

/** Problems with one lab target (empty when valid). */
export function checkTarget(t: LabTarget, where: string): string[] {
  const e: string[] = [];
  const lab = LABS[t.lab];
  if (!lab) return [`${where}: unknown lab "${t.lab}"`];
  for (const k of ["model", "component", "level", "step", "preset"] as const) if (t[k] && !lab.accepts.includes(k)) e.push(`${where}: ${t.lab} does not take "${k}"`);
  if (t.model && lab.models && !lab.models.includes(t.model)) e.push(`${where}: ${t.lab} cannot show model "${t.model}"`);
  const modelOf = (): string | undefined => {
    switch (t.lab) {
      case "transistors":
        return t.model ?? "finfet";
      case "wafer":
        return t.model ?? "wafer-300";
      case "cpu":
        return "cpu-architecture";
      case "switching":
        return "nano-channel";
      case "packaging":
        return t.model ?? "flip-chip-bga";
      case "chip": {
        const lvl = JOURNEY.find((j) => j.id === (t.level ?? "package"));
        if (!lvl) {
          e.push(`${where}: unknown chip level "${t.level}"`);
          return undefined;
        }
        return modelForLevel(lvl, (t.model as "finfet") ?? "finfet");
      }
      default:
        return undefined;
    }
  };
  const model = modelOf();
  if (model && !getModel(model)) e.push(`${where}: model "${model}" is not registered`);
  if (t.component) {
    if (!model) e.push(`${where}: component given but ${t.lab} has no fixed model`);
    else if (!hasComponent(model, t.component)) e.push(`${where}: "${t.component}" is not a component of ${model}`);
  }
  if (t.level && model && t.lab !== "chip" && !getModel(model)!.definition.levels.some((l) => l.id === t.level)) e.push(`${where}: "${t.level}" is not a level of ${model}`);
  if (t.step && stepIndex(t.step) < 0) e.push(`${where}: unknown process step "${t.step}"`);
  if (t.step && t.lab === "cross-section" && !ALL_STEPS[stepIndex(t.step)]?.step.fab) e.push(`${where}: step "${t.step}" does not change the cross-section`);
  if (t.preset) {
    if (t.lab === "fab") {
      const m = fabModule(t.preset);
      if (!m) e.push(`${where}: unknown manufacturing lesson "${t.preset}"`);
      else if (t.step && !m.steps.includes(t.step)) e.push(`${where}: step "${t.step}" is not in lesson ${t.preset}`);
      return e;
    }
    const ok = t.lab === "logic" ? t.preset in GATES : t.lab === "circuits" ? CIRCUIT_PRESETS.some((p) => p.id === t.preset) : t.lab === "switching" ? SWITCHING_PRESETS.includes(t.preset) : false;
    if (!ok) e.push(`${where}: unknown ${t.lab} preset "${t.preset}"`);
  }
  return e;
}

const runner = new FlowRunner(128);

export function checkQuestion(q: Question, where: string): string[] {
  const e: string[] = [];
  if (q.source && !getReference(q.source)) e.push(`${where}: unknown source "${q.source}"`);
  if (q.kind === "mcq" && (q.answer < 0 || q.answer >= q.options.length)) e.push(`${where}: answer out of range`);
  if (q.kind === "match") {
    if (q.pairs.length < 2) e.push(`${where}: needs at least two pairs`);
    if (new Set(q.pairs.map((p) => p.left)).size !== q.pairs.length) e.push(`${where}: duplicate left items`);
    if (new Set(q.pairs.map((p) => p.right)).size !== q.pairs.length) e.push(`${where}: duplicate right items`);
  }
  if (q.kind === "logic") {
    const known = new Set(Object.keys(q.inputs));
    for (const n of q.nodes) {
      if (known.has(n.id)) e.push(`${where}: duplicate name "${n.id}"`);
      if (n.from.length !== GATES[n.gate].arity) e.push(`${where}: ${n.id} needs ${GATES[n.gate].arity} input(s)`);
      for (const f of n.from) if (!known.has(f)) e.push(`${where}: ${n.id} reads "${f}" before it exists`);
      known.add(n.id);
    }
    if (!q.nodes.some((n) => n.id === q.ask)) e.push(`${where}: asks for unknown node "${q.ask}"`);
    if (q.lab) e.push(...checkTarget(q.lab, `${where} lab`));
  }
  if (q.kind === "calculation" && (!(q.tolerance >= 0) || !Number.isFinite(q.answer) || !q.working)) e.push(`${where}: calculation needs a finite answer, a tolerance and working`);
  if (q.kind === "order" && new Set(q.items).size !== q.items.length) e.push(`${where}: duplicate order items`);
  if (q.kind === "identify") {
    const i = stepIndex(q.scene.step);
    if (i < 0) e.push(`${where}: unknown step "${q.scene.step}"`);
    else {
      const present = new Set(sliceRects(runner.after(defaultValues(), i)).map((r) => r.m as string));
      if (!q.answer.some((m) => present.has(m))) e.push(`${where}: none of [${q.answer}] is in the cross-section after "${q.scene.step}"`);
    }
  }
  if (q.kind === "model") {
    const m = getModel(q.modelId);
    if (!m) e.push(`${where}: model "${q.modelId}" is not registered`);
    else {
      for (const a of q.answer) if (!hasComponent(q.modelId, a)) e.push(`${where}: "${a}" is not a component of ${q.modelId}`);
      if (q.level && !m.definition.levels.some((l) => l.id === q.level)) e.push(`${where}: "${q.level}" is not a level of ${q.modelId}`);
    }
    if (q.lab) e.push(...checkTarget(q.lab, `${where} lab`));
  }
  return e;
}

const checkActivity = (a: Activity, where: string) => checkTarget(a.lab, `${where} activity ${a.id}`);

/** Every problem in the learning content (empty when all is well). */
export function validateCurriculum(): string[] {
  const e: string[] = [];
  const seenLessons = new Set(SEMI_LESSONS.map((l) => l.slug));
  for (const l of STRUCTURED_LESSONS) {
    if (seenLessons.has(l.slug)) e.push(`lesson ${l.slug}: slug clashes with another lesson`);
    seenLessons.add(l.slug);
  }
  if (CATEGORIES.length !== CATEGORY_ORDER.length) e.push(`expected ${CATEGORY_ORDER.length} categories, found ${CATEGORIES.length}`);
  CATEGORIES.forEach((c, i) => {
    if (c.id !== CATEGORY_ORDER[i]) e.push(`category ${i + 1} should be ${CATEGORY_ORDER[i]}, found ${c.id}`);
    if (c.letter !== String.fromCharCode(65 + i)) e.push(`category ${c.id}: letter should be ${String.fromCharCode(65 + i)}`);
  });
  for (const id of CATEGORY_IDS) if (!CATEGORIES.some((c) => c.id === id)) e.push(`missing category ${id}`);
  const ids = new Set<string>();
  const unique = (id: string, where: string) => {
    if (ids.has(id)) e.push(`${where}: duplicate id "${id}"`);
    ids.add(id);
  };
  for (const c of CATEGORIES) {
    if (!c.paths.length) e.push(`category ${c.id}: no learning paths`);
    for (const p of c.paths) {
      unique(`path:${p.id}`, `path ${p.id}`);
      if (!["beginner", "intermediate", "advanced"].includes(p.level)) e.push(`path ${p.id}: no level`);
      for (const m of p.modules) {
        unique(`module:${m.id}`, `module ${m.id}`);
        if (!m.items.length) e.push(`module ${m.id}: empty`);
        for (const it of m.items) {
          if (it.type === "lesson" && !resolveLesson(it.ref)) e.push(`module ${m.id}: lesson "${it.ref}" not found`);
          if (it.type === "quiz" && !getQuiz(it.ref)) e.push(`module ${m.id}: quiz "${it.ref}" not found`);
          if (it.type === "activity") e.push(...checkActivity(it.activity, `module ${m.id}`));
        }
      }
    }
  }
  for (const l of STRUCTURED_LESSONS) {
    const w = `lesson ${l.slug}`;
    if (!CATEGORY_IDS.includes(l.category)) e.push(`${w}: unknown category`);
    for (const lv of ["beginner", "intermediate", "advanced"] as const) if (!l.levels[lv]?.length) e.push(`${w}: no ${lv} text`);
    if (!l.references.length) e.push(`${w}: no references`);
    for (const r of l.references) if (!getReference(r)) e.push(`${w}: unknown reference "${r}"`);
    for (const t of l.keyTerms) if (!getGlossaryEntry(t)) e.push(`${w}: unknown glossary term "${t}"`);
    if (l.quiz && !getQuiz(l.quiz)) e.push(`${w}: unknown quiz "${l.quiz}"`);
    for (const r of [...(l.prerequisites ?? []), ...(l.next ? [l.next] : [])]) if (!resolveLesson(r)) e.push(`${w}: unknown lesson "${r}"`);
    for (const b of l.blocks) {
      if (b.type === "activity") e.push(...checkActivity(b.activity, w));
      if (b.type === "check") b.questions.forEach((q) => e.push(...checkQuestion(q, `${w} check ${q.id}`)));
      if (b.type === "table" && !getReference(b.source)) e.push(`${w}: table source "${b.source}" unknown`);
      if (b.type === "gate" && !(b.gate in GATES)) e.push(`${w}: unknown gate "${b.gate}"`);
    }
    if (!l.blocks.some((b) => b.type === "activity")) e.push(`${w}: no lab activity`);
    if (!CATEGORIES.some((c) => c.paths.some((p) => p.modules.some((m) => m.items.some((i) => i.type === "lesson" && i.ref === `learn:${l.slug}`))))) e.push(`${w}: not in any module`);
  }
  for (const q of QUIZZES) {
    if (!q.questions.length) e.push(`quiz ${q.id}: no questions`);
    if (q.type && !["topic", "module-end"].includes(q.type)) e.push(`quiz ${q.id}: unknown type`);
    if (q.timeLimitSec !== undefined && !(q.timeLimitSec >= 60)) e.push(`quiz ${q.id}: time limit under a minute`);
    const qids = new Set<string>();
    for (const x of q.questions) {
      if (qids.has(x.id)) e.push(`quiz ${q.id}: duplicate question ${x.id}`);
      qids.add(x.id);
      e.push(...checkQuestion(x, `quiz ${q.id} ${x.id}`));
    }
  }
  for (const g of GLOSSARY) {
    const w = `glossary ${g.id}`;
    for (const f of ["term", "definition", "beginner", "technical"] as const) if (!g[f]) e.push(`${w}: empty ${f}`);
    for (const r of g.related) if (!getGlossaryEntry(r)) e.push(`${w}: unknown related term "${r}"`);
    for (const r of g.lessons) if (!resolveLesson(r)) e.push(`${w}: unknown lesson "${r}"`);
    for (const r of g.references) if (!getReference(r)) e.push(`${w}: unknown reference "${r}"`);
    if (!g.references.length) e.push(`${w}: no references`);
    g.components.forEach((c, k) => e.push(...checkTarget(c.lab, `${w} component ${k}`)));
  }
  for (const s of SEMI_LESSONS) {
    const x = extrasFor(s.slug);
    if (x.quiz && !getQuiz(x.quiz)) e.push(`extras ${s.slug}: unknown quiz`);
    (x.activities ?? []).forEach((a) => e.push(...checkActivity(a, `extras ${s.slug}`)));
  }
  for (const k of EXTRA_SLUGS) if (!SEMI_LESSONS.some((s) => s.slug === k)) e.push(`extras ${k}: no such lesson`);
  for (const r of REFERENCES) if (!r.title || !r.kind) e.push(`reference ${r.id}: incomplete`);
  return e;
}
