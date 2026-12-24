"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { ROUTES } from "@/lib/auth/routes";
import { nameError, starterFiles, type Hdl } from "@/lib/chip-lab/designs";
import { usePlatform } from "@/features/chip-lab/platform/platform";
import { MAX_DESCRIPTION, TextArea } from "@/features/chip-lab/projects/DesignDialogs";
import { EXAMPLE_LIST } from "@/features/chip-lab/simulation/examples";
import { getTemplate, TEMPLATES, templateFiles as starterTemplateFiles } from "@/features/chip-lab/templates/template-registry";
import { DIFFICULTY_LABEL, type ChipLabTemplate } from "@/features/chip-lab/templates/template-schema";
import { allDeclarations } from "@/features/chip-lab/workspace/project-build";
import { DEFAULT_CONFIG, parseConfig, PROJECT_FILE, PROJECT_TYPES, serializeConfig, STARTER_FOLDERS, type ProjectType } from "@/features/chip-lab/workspace/project-files";

/*
 * Starting a project: the New design form, an import and a starter template. Shared by the website's Chip Lab home
 * and the Mac app; where the project is kept is the platform's store.
 */

const HDL_OPTIONS = [
  { value: "verilog", label: "Verilog" },
  { value: "systemverilog", label: "SystemVerilog" },
  { value: "vhdl", label: "VHDL (edit and save only)" },
];

/** "Start from" value for a project with its folders and settings but no source file yet. */
const BLANK = "blank";
const MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,63}$/;
const TOO_MANY = "You can keep up to 200 designs. Delete one first.";

const TEMPLATE_OPTIONS = [
  { value: "", label: "Empty module" },
  { value: BLANK, label: "Blank project (folders, no files)" },
  // Chip Lab Phase 8 starter templates, then the simulator's examples (kept: older designs refer to their ids).
  ...TEMPLATES.map((t) => ({ value: t.id, label: `Template ${t.order}: ${t.title} (${DIFFICULTY_LABEL[t.difficulty]})` })),
  ...EXAMPLE_LIST.map((e) => ({ value: e.id, label: `Example: ${e.title}` })),
];

/** Files for a new design from a starter template or a simulator example, or null for the empty starter module. */
function templateFiles(templateId: string, hdl: Hdl): { files: Record<string, string>; top: string } | null {
  const starter = getTemplate(templateId);
  if (starter) return hdl === "vhdl" ? null : starterTemplateFiles(starter, hdl);
  const ex = EXAMPLE_LIST.find((e) => e.id === templateId);
  if (!ex || hdl === "vhdl") return null;
  const ext = hdl === "systemverilog" ? "sv" : "v";
  // An example's `top` is its testbench; the design's top module is the first module in the design file.
  const top = /\bmodule\s+([A-Za-z_][A-Za-z0-9_$]*)/.exec(ex.design)?.[1] ?? ex.top.replace(/_tb$/, "");
  return { files: { [`${top}.${ext}`]: ex.design, [`${top}_tb.${ext}`]: ex.testbench }, top };
}

/** The "Empty module" start: named after the design, or after the top module if one was typed. */
function emptyModule(name: string, hdl: Hdl, top: string): { files: Record<string, string>; top: string } {
  const s = starterFiles(name, hdl);
  if (!top) return s;
  const [path, text] = Object.entries(s.files)[0];
  return { files: { [`${top.replace(/\$/g, "_")}.${path.split(".").pop()}`]: text.replace(`module ${s.top}`, () => `module ${top}`) }, top };
}

/** Makes a project from imported files or a starter template, then opens it. Both answer why it failed, or null. */
export function useNewProject(open?: (href: string) => void) {
  const { store } = usePlatform();
  const router = useRouter();
  const go = open ?? router.push;

  /** A new project from an imported ZIP or set of files, after its preview. */
  const importProject = async (result: { files: Record<string, string> }, project: { name: string; type: ProjectType }): Promise<string | null> => {
    if (!store) return "Not signed in.";
    const cfg = parseConfig(result.files[PROJECT_FILE]);
    const kind = cfg.projectType || project.type;
    const files = { ...result.files, [PROJECT_FILE]: serializeConfig({ ...cfg, projectType: kind }) };
    const { data, error } = await store.createDesign({ name: project.name, language: kind === "verilog" ? "verilog" : "systemverilog", files, top: MODULE_NAME.test(cfg.top) ? cfg.top : undefined });
    if (error || !data) return error?.message?.includes("200 designs") ? TOO_MANY : "The project couldn't be created. Please try again.";
    go(`${ROUTES.chipLabDesign}?id=${data.id}`);
    return null;
  };

  /** "Open in editor" in the template browser: a new design holding the template's files, linked by template_id. */
  const openTemplate = async (t: ChipLabTemplate): Promise<string | null> => {
    if (!store) return "Not signed in.";
    const { files, top } = starterTemplateFiles(t);
    const { data, error } = await store.createDesign({ name: t.title, language: "verilog", description: t.summary, files, top, templateId: t.id });
    if (error || !data) return error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The template couldn't be opened. Please try again.";
    go(`${ROUTES.chipLabDesign}?id=${data.id}`);
    return null;
  };

  return { importProject, openTemplate };
}

export function NewDesignForm({ preferredHdl, onImport, note }: { preferredHdl?: string | null; onImport: () => void; note: string }) {
  const { store } = usePlatform();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [hdl, setHdl] = useState<Hdl>((preferredHdl as Hdl) ?? "verilog");
  const [type, setType] = useState<ProjectType>(preferredHdl === "systemverilog" ? "systemverilog" : "verilog");
  const [topName, setTopName] = useState("");
  const [topError, setTopError] = useState<string | undefined>();
  const [template, setTemplate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** The type decides the main language, except for a mixed project, where the learner picks it. */
  const chooseType = (t: ProjectType) => {
    setType(t);
    if (t !== "mixed") setHdl(t);
  };
  const chooseHdl = (h: Hdl) => {
    setHdl(h);
    if (h !== "vhdl") setType((t) => (t === "mixed" ? t : h));
    else if (template === BLANK) setTemplate("");
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const bad = nameError(name);
    const wanted = hdl === "vhdl" ? "" : topName.trim();
    const t = template && template !== BLANK ? templateFiles(template, hdl) : null;
    const blank = template === BLANK && hdl !== "vhdl";
    const badTop =
      !wanted
        ? undefined
        : !MODULE_NAME.test(wanted)
          ? "A module name has letters, digits, _ and $ only, and starts with a letter or _."
          : t && !allDeclarations(t.files).some((m) => m.kind === "module" && m.name === wanted)
            ? `This starting point has no module called ${wanted}. Leave this empty to use ${t.top}.`
            : undefined;
    setTopError(badTop);
    if (bad || badTop || !store) return setFormError(bad);
    setBusy(true);
    setFormError(null);
    const empty = emptyModule(name, hdl, wanted);
    const files = t?.files ?? (blank ? {} : empty.files);
    // Only settings that differ from what the files already say are stored, as for every earlier design.
    if (hdl !== "vhdl" && (blank || wanted || type === "mixed"))
      files[PROJECT_FILE] = serializeConfig({ ...DEFAULT_CONFIG, projectType: type, top: wanted, folders: blank ? STARTER_FOLDERS : [] });
    const { data, error } = await store.createDesign({ name, language: hdl, description, files, top: wanted || (t?.top ?? (blank ? undefined : empty.top)), templateId: t ? template : null });
    setBusy(false);
    if (error || !data) return setFormError(error?.message?.includes("200 designs") ? TOO_MANY : "The design couldn't be created. Please try again.");
    router.push(`${ROUTES.chipLabDesign}?id=${data.id}`);
  };

  return (
    <form onSubmit={create} noValidate id="new-design" className="h-fit scroll-mt-20 space-y-3 rounded-xl border border-border bg-card p-4" data-testid="new-design-form">
      <h2 className="font-semibold">New design</h2>
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="new-design-name" />
      {hdl !== "vhdl" && <Select label="Project type" value={type} onChange={(e) => chooseType(e.target.value as ProjectType)} options={PROJECT_TYPES} data-testid="new-design-type" />}
      <Select label="Primary language" value={hdl} onChange={(e) => chooseHdl(e.target.value as Hdl)} options={HDL_OPTIONS} data-testid="new-design-language" />
      {hdl !== "vhdl" && <Select label="Start from" value={template} onChange={(e) => setTemplate(e.target.value)} options={TEMPLATE_OPTIONS} data-testid="new-design-template" />}
      {hdl !== "vhdl" && (
        <Input
          label="Top module (optional)"
          value={topName}
          onChange={(e) => setTopName(e.target.value)}
          maxLength={64}
          spellCheck={false}
          autoCapitalize="off"
          placeholder="soc_top"
          error={topError}
          help="Leave empty to have it worked out from the files. You can change it later."
          data-testid="new-design-top"
        />
      )}
      <TextArea label="Description (optional)" value={description} onChange={setDescription} maxLength={MAX_DESCRIPTION} testId="new-design-description" />
      {formError && <Alert variant="danger">{formError}</Alert>}
      <Button type="submit" className="w-full" disabled={busy} data-testid="new-design-create">
        {busy ? "Creating…" : "Create design"}
      </Button>
      <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={() => onImport()} data-testid="new-design-import">
        Import a ZIP or files…
      </Button>
      <p className="text-xs text-muted-foreground">{note}</p>
    </form>
  );
}
