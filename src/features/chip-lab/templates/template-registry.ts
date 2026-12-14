/**
 * Chip Lab Phase 8: the ten starter templates, and helpers to find, filter and open them.
 *
 * The content lives in content/chip-lab/templates/ (see template-schema.ts). A template's id is stored in a saved
 * design's template_id (Chip Lab Phase 7), which is how "Reset to template" finds the original files again.
 */
import type { Hdl } from "@/lib/chip-lab/designs";
import { TEMPLATE_CONTENT } from "./template-content.generated";
import type { ChipLabTemplate, TemplateDifficulty } from "./template-schema";

export const TEMPLATES: readonly ChipLabTemplate[] = TEMPLATE_CONTENT;

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));

export function getTemplate(id: string | null | undefined): ChipLabTemplate | null {
  return (id && BY_ID.get(id)) || null;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Templates matching a search (every word must appear in the title, summary, objective, concepts or module name) and a difficulty. */
export function filterTemplates(query: string, difficulty: TemplateDifficulty | "all" = "all", list: readonly ChipLabTemplate[] = TEMPLATES): ChipLabTemplate[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  return list.filter((t) => {
    if (difficulty !== "all" && t.difficulty !== difficulty) return false;
    if (!words.length) return true;
    const hay = norm([t.title, t.summary, t.objective, t.top, t.difficulty, ...t.concepts].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

/** The two files a new design gets from a template, named after its top module (.v, or .sv for SystemVerilog). */
export function templateFiles(t: ChipLabTemplate, hdl: Hdl = "verilog"): { files: Record<string, string>; top: string } {
  const ext = hdl === "systemverilog" ? "sv" : "v";
  return { files: { [`${t.top}.${ext}`]: t.design, [`${t.top}_tb.${ext}`]: t.testbench }, top: t.top };
}
