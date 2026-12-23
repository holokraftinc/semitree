"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { ROUTES } from "@/lib/auth/routes";
import { nameError, starterFiles, type Hdl } from "@/lib/chip-lab/designs";
import { EXAMPLE_LIST } from "@/features/chip-lab/simulation/examples";
import { createDesign, listDesigns, type DesignListRow } from "@/features/chip-lab/projects/DesignRepository";
import { DesignList, designHref } from "@/features/chip-lab/projects/DesignList";
import { TrashSection } from "@/features/chip-lab/project-workspace/TrashSection";
import { MAX_DESCRIPTION, TextArea } from "@/features/chip-lab/projects/DesignDialogs";
import { TemplateBrowser } from "@/features/chip-lab/templates/TemplateBrowser";
import { DEFAULT_CONFIG, parseConfig, PROJECT_FILE, PROJECT_TYPES, serializeConfig, STARTER_FOLDERS, type ProjectType } from "@/features/chip-lab/workspace/project-files";
import { allDeclarations } from "@/features/chip-lab/workspace/project-build";
import { removeUnusedFiles } from "@/features/chip-lab/workspace/run-history";
import { ImportDialog } from "@/features/chip-lab/workspace/ImportDialog";
import { getTemplate, TEMPLATES, templateFiles as starterTemplateFiles } from "@/features/chip-lab/templates/template-registry";
import { DIFFICULTY_LABEL, type ChipLabTemplate } from "@/features/chip-lab/templates/template-schema";
import { leaveChipLab, useChipLabProfile } from "./auth/ChipLabAuthGuard";

/** The Chip Lab bar: who is signed in, account links and sign-out. */
export function ChipLabHeader() {
  const { user, profile, signOut } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const who = profile?.username ? `@${profile.username}` : user?.email ?? user?.phone ?? "your account";
  return (
    <div className="border-b border-border bg-card">
      <Container className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex items-center gap-3">
          <Link href={ROUTES.chipLab} className="text-lg font-semibold tracking-tight">
            Chip Lab
          </Link>
          <Badge variant="warning">In development</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground" data-testid="chip-lab-user">
            Signed in as {who}
          </span>
          <ButtonLink href={ROUTES.settings} variant="ghost" size="sm">
            Account
          </ButtonLink>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="chip-lab-sign-out"
            onClick={async () => {
              setBusy(true);
              leaveChipLab();
              await signOut("local");
              router.replace("/");
            }}
          >
            Sign out
          </Button>
        </div>
      </Container>
    </div>
  );
}

// What each tool does today, and where it is in a design ("open" is added to the design's link; null when it has no link of
// its own). Every one runs in the browser, inside a design (Open a saved design or create one).
// Keep these honest: the compiler, simulator and synthesis take Verilog (SystemVerilog only as far as Icarus
// Verilog and Yosys read it); VHDL designs can be written and saved but not compiled. Synthesis counts generic
// Yosys gates; it gives no area or timing figures.
const TOOLS = [
  { id: "editor", name: "RTL Studio", open: "", text: "Write Verilog and SystemVerilog across several files in the Semitree Code Editor. Errors show on their line, and saves keep a version history." },
  { id: "files", name: "Project files", open: "&show=files", text: "Keep sources, include files and testbenches in folders. Set the top module, include directories and defines for the whole project." },
  { id: "compiler", name: "Compilation results", open: "&show=compile", text: "Check the whole project with the Semitree RTL Compiler and read each error explained in plain words, next to the line it is about." },
  { id: "simulator", name: "Simulation Studio", open: "&studio=sim", text: "Run your testbench on the Semitree Simulation Engine, see whether its checks pass, and read the waveforms." },
  { id: "history", name: "Simulation history", open: "&studio=sim&show=history", text: "Every run is kept with its settings, log and files, and says so when your code has changed since." },
  { id: "synthesis", name: "Synthesis", open: null, text: "Turn a design into logic gates with the Semitree Synthesis Engine, count them, and see them in the Semitree Circuit Visualizer, linked to your code. It is in a design's simple view." },
];

const HDL_OPTIONS = [
  { value: "verilog", label: "Verilog" },
  { value: "systemverilog", label: "SystemVerilog" },
  { value: "vhdl", label: "VHDL (edit and save only)" },
];

/** "Start from" value for a project with its folders and settings but no source file yet. */
const BLANK = "blank";
const MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,63}$/;
const NO_FILES: Record<string, string> = {};
const NO_FOLDERS: string[] = [];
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

/** Chip Lab home: the user's saved designs and the new-design form first, then what the tools do and the starter templates. */
export function ChipLabHome() {
  const { db } = useAuth();
  const chipProfile = useChipLabProfile();
  const router = useRouter();
  const [rows, setRows] = useState<DesignListRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [hdl, setHdl] = useState<Hdl>((chipProfile?.preferred_hdl as Hdl) ?? "verilog");
  const [type, setType] = useState<ProjectType>(chipProfile?.preferred_hdl === "systemverilog" ? "systemverilog" : "verilog");
  const [topName, setTopName] = useState("");
  const [topError, setTopError] = useState<string | undefined>();
  const [importing, setImporting] = useState(false);
  const [template, setTemplate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loads, setLoads] = useState(0);

  const load = useCallback(async () => {
    if (!db) return;
    setLoads((n) => n + 1);
    const { data, error } = await listDesigns(db);
    setLoadError(!!error);
    setRows((data as DesignListRow[] | null) ?? []);
  }, [db]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (db) void removeUnusedFiles(db);
  }, [db]);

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
    if (bad || badTop || !db) return setFormError(bad);
    setBusy(true);
    setFormError(null);
    const empty = emptyModule(name, hdl, wanted);
    const files = t?.files ?? (blank ? {} : empty.files);
    // Only settings that differ from what the files already say are stored, as for every earlier design.
    if (hdl !== "vhdl" && (blank || wanted || type === "mixed"))
      files[PROJECT_FILE] = serializeConfig({ ...DEFAULT_CONFIG, projectType: type, top: wanted, folders: blank ? STARTER_FOLDERS : [] });
    const { data, error } = await createDesign(db, { name, language: hdl, description, files, top: wanted || (t?.top ?? (blank ? undefined : empty.top)), templateId: t ? template : null });
    setBusy(false);
    if (error || !data) return setFormError(error?.message?.includes("200 designs") ? TOO_MANY : "The design couldn't be created. Please try again.");
    router.push(`${ROUTES.chipLabDesign}?id=${data.id}`);
  };

  /** A new project from an imported ZIP or set of files, after its preview. */
  const importProject = async (result: { files: Record<string, string> }, project: { name: string; type: ProjectType }): Promise<string | null> => {
    if (!db) return "Not signed in.";
    const cfg = parseConfig(result.files[PROJECT_FILE]);
    const kind = cfg.projectType || project.type;
    const files = { ...result.files, [PROJECT_FILE]: serializeConfig({ ...cfg, projectType: kind }) };
    const { data, error } = await createDesign(db, { name: project.name, language: kind === "verilog" ? "verilog" : "systemverilog", files, top: MODULE_NAME.test(cfg.top) ? cfg.top : undefined });
    if (error || !data) return error?.message?.includes("200 designs") ? TOO_MANY : "The project couldn't be created. Please try again.";
    router.push(`${ROUTES.chipLabDesign}?id=${data.id}`);
    return null;
  };

  /** "Open in editor" in the template browser: a new design holding the template's files, linked by template_id. */
  const openTemplate = async (t: ChipLabTemplate): Promise<string | null> => {
    if (!db) return "Not signed in.";
    const { files, top } = starterTemplateFiles(t);
    const { data, error } = await createDesign(db, { name: t.title, language: "verilog", description: t.summary, files, top, templateId: t.id });
    if (error || !data) return error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The template couldn't be opened. Please try again.";
    router.push(`${ROUTES.chipLabDesign}?id=${data.id}`);
    return null;
  };

  /** The design changed last that the studios can open. */
  const latest = rows?.find((r) => r.kind !== "logic-circuit" && r.language !== "vhdl");

  return (
    <>
      <ChipLabHeader />
      {/* Outside the spaced container so it adds no gap above the first section. */}
      <h1 className="sr-only">Chip Lab</h1>
      <Container className="space-y-8 py-8">
        {/* Saved designs come first: they are what a returning student opens Chip Lab for. The workspace
            (tools and the ten starter templates) follows. Only the order changed; data loading is the same. */}
        <section aria-labelledby="designs-title" className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          {/* A column, so the empty state can fill the height of the New design form beside it on wide screens. */}
          <div className="flex flex-col">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="designs-title" className="text-2xl font-bold tracking-tight">
                Saved designs
              </h2>
              <Link href={ROUTES.importWork} className="text-sm text-brand hover:underline">
                Import work from this browser
              </Link>
            </div>
            {loadError && (
              <Alert variant="warning" className="mb-3">
                Your designs couldn&apos;t be loaded. Check your connection and reload the page.
              </Alert>
            )}
            {rows === null ? (
              <p className="text-sm text-muted-foreground">Loading your designs…</p>
            ) : rows.length === 0 ? (
              <p className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="designs-empty">
                No designs yet. Create your first one with New design.
              </p>
            ) : (
              <DesignList rows={rows} onChanged={() => void load()} />
            )}
          </div>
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
            <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={() => setImporting(true)} data-testid="new-design-import">
              Import a ZIP or files…
            </Button>
            <p className="text-xs text-muted-foreground">Designs are private to your account until you make a share link.</p>
          </form>
        </section>

        <section aria-labelledby="tools-title">
          <h2 id="tools-title" className="text-2xl font-bold tracking-tight">
            Your chip design workspace
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Open a saved design above, or{" "}
            <a href="#new-design" className="text-brand underline underline-offset-2" data-testid="tools-new-design">
              start a new one
            </a>
            , and these tools run right in your browser. Your designs are saved privately to your account, with a version history; you choose what to share, if anything.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.map((t) => (
              <li key={t.id} className="rounded-xl border border-border bg-card p-4" data-testid={`tool-${t.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{t.name}</h3>
                  <Badge variant="success">Ready</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t.text}</p>
                {latest && t.open !== null && (
                  <Link href={`${designHref(latest.id)}${t.open}`} className="mt-2 inline-block max-w-full truncate text-sm text-brand underline underline-offset-2" data-testid={`tool-${t.id}-open`}>
                    Open in {latest.name}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        <ImportDialog open={importing} onClose={() => setImporting(false)} mode="new" existing={NO_FILES} folders={NO_FOLDERS} onImport={importProject} />

        <TemplateBrowser onOpen={openTemplate} />

        <TrashSection refreshKey={loads} onChanged={() => void load()} />
      </Container>
    </>
  );
}
