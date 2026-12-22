"use client";

/**
 * The workspace's right panel: the project, the selected file, and the compile and simulation settings. Settings
 * are kept in the project's chiplab.project.json, so versions, duplicates, shares and exports carry them.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { LANGUAGE_LABEL, languageOf, PROJECT_TYPES, ROLE_LABEL, roleOf, type ProjectConfig, type ProjectType } from "./project-files";
import type { ProjectCheck, ProjectModule } from "./project-build";

export interface WorkspaceInspectorProps {
  projectName: string;
  description: string;
  versionNumber: number;
  fileCount: number;
  /** Files Compile uses (design sources, without testbenches and include files). */
  sourceCount: number;
  projectType: ProjectType;
  /** The project's primary language, as shown. */
  language: string;
  createdAt: string | null;
  modifiedAt: string | null;
  /** Who owns the project, e.g. "You (@meera)". */
  owner: string;
  /** What looks wrong with the set-up, from reading the files. */
  checks: ProjectCheck[];
  /** The top the last successful compile really elaborated, and whether the code has changed since. */
  elaborated: { top: string; at: Date; stale: boolean } | null;
  totalChars: number;
  active: { path: string; lines: number; chars: number; dirty: boolean } | null;
  config: ProjectConfig;
  onConfig: (next: ProjectConfig) => void;
  modules: ProjectModule[];
  testbenches: string[];
  /** What Compile and Run would use now (after automatic choices). */
  resolved: { top?: string; testbench?: string; testbenchTop?: string; generation: "2005" | "2012" };
  running: boolean;
  onCompile: () => void;
  onSimulate: () => void;
  onStop: () => void;
}

const field = "w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const label = "mb-0.5 block text-xs font-medium text-muted-foreground";

const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
const mapText = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => (v ? `${k}=${v}` : k))
    .join("\n");
const parseMap = (s: string) => {
  const out: Record<string, string> = {};
  for (const l of lines(s)) {
    const i = l.indexOf("=");
    if (i < 0) out[l] = "";
    else out[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return out;
};

/** A textarea that edits a list or map, committed when it loses focus (so typing isn't fought by re-parsing). */
function ListField({ id, value, onCommit, placeholder, testId }: { id: string; value: string; onCommit: (s: string) => void; placeholder: string; testId: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <textarea
      id={id}
      className={cn(field, "min-h-[3.25rem] font-mono text-xs")}
      rows={2}
      value={text}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      data-testid={testId}
    />
  );
}

const MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,63}$/;

/** Typing a top module's name, for one that isn't in the list yet. Committed on Enter or when it loses focus. */
function TopNameField({ value, onCommit }: { value: string; onCommit: (s: string) => void }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(value);
    setBad(false);
  }, [value]);
  const commit = () => {
    const t = text.trim();
    if (t === value) return setBad(false);
    if (t && !MODULE_NAME.test(t)) return setBad(true);
    setBad(false);
    onCommit(t);
  };
  return (
    <>
      <input
        id="ws-top-name"
        className={cn(field, "font-mono text-xs", bad && "border-danger")}
        value={text}
        placeholder="or type a module name"
        aria-label="Top module name"
        aria-invalid={bad}
        spellCheck={false}
        autoCapitalize="off"
        maxLength={64}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          commit();
        }}
        data-testid="ws-top-name"
      />
      {bad && (
        <p className="text-xs text-danger" role="alert">
          A module name has letters, digits, _ and $ only, and starts with a letter or _.
        </p>
      )}
    </>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "–");

function Section({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="space-y-2 border-b border-border pb-3 last:border-0" data-testid={testId}>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function WorkspaceInspector(p: WorkspaceInspectorProps) {
  const c = p.config;
  const set = (patch: Partial<ProjectConfig>) => p.onConfig({ ...c, ...patch });
  const designMods = p.modules.filter((m) => m.kind === "module" && roleOf(m.file) !== "testbench" && !c.exclude.includes(m.file));
  const tbFile = p.resolved.testbench;
  const tbMods = p.modules.filter((m) => (m.kind === "module" || m.kind === "program") && m.file === tbFile);

  return (
    <div className="space-y-3 text-sm" data-testid="workspace-inspector">
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" disabled={p.running} onClick={p.onCompile} data-testid="ws-compile" title="Compile the project (Ctrl+B)">
          Compile
        </Button>
        <Button size="sm" variant="outline" className="flex-1" disabled={p.running} onClick={p.onSimulate} data-testid="ws-simulate" title="Compile and run the testbench (Ctrl+Enter)">
          Run testbench
        </Button>
        {p.running && (
          <Button size="sm" variant="danger" onClick={p.onStop} data-testid="ws-stop">
            Stop
          </Button>
        )}
      </div>

      <Section title="Project" testId="inspector-project">
        <p className="font-medium" data-testid="inspector-project-name">
          {p.projectName}
        </p>
        {p.description && <p className="line-clamp-3 text-xs text-muted-foreground">{p.description}</p>}
        <div>
          <label htmlFor="ws-project-type" className={label}>
            Project type
          </label>
          <select id="ws-project-type" className={field} value={p.projectType} onChange={(e) => set({ projectType: e.target.value as ProjectType })} data-testid="ws-project-type">
            {PROJECT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs" data-testid="inspector-facts">
          <dt className="text-muted-foreground">Language</dt>
          <dd>{p.language}</dd>
          <dt className="text-muted-foreground">Source files</dt>
          <dd data-testid="inspector-source-count">
            {p.sourceCount} of {p.fileCount} file{p.fileCount === 1 ? "" : "s"}
          </dd>
          <dt className="text-muted-foreground">Size</dt>
          <dd>{p.totalChars.toLocaleString()} characters</dd>
          <dt className="text-muted-foreground">Created</dt>
          <dd data-testid="inspector-created">{day(p.createdAt)}</dd>
          <dt className="text-muted-foreground">Last saved</dt>
          <dd data-testid="inspector-modified">
            {day(p.modifiedAt)} (version {p.versionNumber})
          </dd>
          <dt className="text-muted-foreground">Owner</dt>
          <dd data-testid="inspector-owner">{p.owner}</dd>
          <dt className="text-muted-foreground">Visibility</dt>
          <dd>Private, except through share links you make</dd>
        </dl>
        {p.checks.length > 0 && (
          <ul className="space-y-1 text-xs" aria-label="Project checks" data-testid="ws-project-checks">
            {p.checks.map((k, i) => (
              <li key={i} className={cn("rounded border-l-2 bg-muted/40 px-2 py-1", k.level === "error" ? "border-danger" : k.level === "warning" ? "border-warning" : "border-border")} data-testid="ws-project-check" data-check={k.id} data-level={k.level}>
                {k.text}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Selected file" testId="inspector-file">
        {p.active ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-muted-foreground">Path</dt>
            <dd className="break-all font-mono" data-testid="inspector-file-path">
              {p.active.path}
            </dd>
            <dt className="text-muted-foreground">Language</dt>
            <dd data-testid="inspector-file-language">{LANGUAGE_LABEL[languageOf(p.active.path)]}</dd>
            <dt className="text-muted-foreground">Role</dt>
            <dd data-testid="inspector-file-role">{ROLE_LABEL[roleOf(p.active.path)]}</dd>
            <dt className="text-muted-foreground">Size</dt>
            <dd>
              {p.active.lines.toLocaleString()} lines · {p.active.chars.toLocaleString()} characters
            </dd>
            <dt className="text-muted-foreground">State</dt>
            <dd data-testid="inspector-file-state">{p.active.dirty ? "Unsaved changes" : "Saved"}</dd>
          </dl>
        ) : (
          <p className="text-xs text-muted-foreground">Open a file from the explorer.</p>
        )}
      </Section>

      <Section title="Compile settings" testId="inspector-compile">
        <div>
          <label htmlFor="ws-top" className={label}>
            Top module
          </label>
          <select id="ws-top" className={field} value={c.top} onChange={(e) => set({ top: e.target.value })} data-testid="ws-top">
            <option value="">Automatic{!c.top && p.resolved.top ? ` (${p.resolved.top})` : ""}</option>
            {c.top && !designMods.some((m) => m.name === c.top) && <option value={c.top}>{c.top} (not found)</option>}
            {designMods.map((m) => (
              <option key={`${m.file}:${m.name}`} value={m.name}>
                {m.name} — {m.file}
              </option>
            ))}
          </select>
          <div className="mt-1">
            <TopNameField value={c.top} onCommit={(top) => set({ top })} />
          </div>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground" data-testid="ws-top-state">
            {designMods.length === 0 ? "No modules found yet." : `${designMods.length} module${designMods.length === 1 ? "" : "s"} found by reading the files.`}{" "}
            {p.elaborated ? (
              <span className={p.elaborated.stale ? "" : "text-success"} data-testid="ws-top-elaborated">
                {p.elaborated.top} compiled as the top at {p.elaborated.at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                {p.elaborated.stale ? ", before your latest changes." : "."}
              </span>
            ) : (
              "None confirmed as the top yet: Compile checks it."
            )}
          </p>
        </div>
        <div>
          <label htmlFor="ws-generation" className={label}>
            Language standard
          </label>
          <select id="ws-generation" className={field} value={c.generation} onChange={(e) => set({ generation: e.target.value as ProjectConfig["generation"] })} data-testid="ws-generation">
            <option value="auto">Automatic ({p.resolved.generation === "2012" ? "SystemVerilog" : "Verilog-2005"})</option>
            <option value="2005">Verilog (IEEE 1364-2005)</option>
            <option value="2012">SystemVerilog (IEEE 1800-2012)</option>
          </select>
        </div>
        <div>
          <label htmlFor="ws-includes" className={label}>
            Include folders (one per line)
          </label>
          <ListField id="ws-includes" value={c.includeDirs.join("\n")} onCommit={(s) => set({ includeDirs: lines(s) })} placeholder="include" testId="ws-include-dirs" />
        </div>
        <div>
          <label htmlFor="ws-defines" className={label}>
            Macros (NAME or NAME=value)
          </label>
          <ListField id="ws-defines" value={mapText(c.defines)} onCommit={(s) => set({ defines: parseMap(s) })} placeholder="WIDTH=8" testId="ws-defines" />
        </div>
        <div>
          <label htmlFor="ws-params" className={label}>
            Parameters of the top module (NAME=value)
          </label>
          <ListField id="ws-params" value={mapText(c.parameters)} onCommit={(s) => set({ parameters: parseMap(s) })} placeholder="N=16" testId="ws-parameters" />
        </div>
      </Section>

      <Section title="Simulation settings" testId="inspector-sim">
        <div>
          <label htmlFor="ws-tb" className={label}>
            Testbench file
          </label>
          <select id="ws-tb" className={field} value={c.testbench} onChange={(e) => set({ testbench: e.target.value, testbenchTop: "" })} data-testid="ws-testbench">
            <option value="">Automatic{p.resolved.testbench ? ` (${p.resolved.testbench})` : " (none found)"}</option>
            {p.testbenches.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ws-tbtop" className={label}>
            Testbench top module
          </label>
          <select id="ws-tbtop" className={field} value={c.testbenchTop} onChange={(e) => set({ testbenchTop: e.target.value })} data-testid="ws-testbench-top">
            <option value="">Automatic{!c.testbenchTop && p.resolved.testbenchTop ? ` (${p.resolved.testbenchTop})` : ""}</option>
            {c.testbenchTop && !tbMods.some((m) => m.name === c.testbenchTop) && <option value={c.testbenchTop}>{c.testbenchTop} (not found in the testbench)</option>}
            {tbMods.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ws-simparams" className={label}>
            Testbench parameters (NAME=value, or dut.NAME=value)
          </label>
          <ListField id="ws-simparams" value={mapText(c.simParameters)} onCommit={(s) => set({ simParameters: parseMap(s) })} placeholder="dut.WIDTH=16" testId="ws-sim-parameters" />
        </div>
        <div>
          <label htmlFor="ws-plusargs" className={label}>
            Run-time arguments (+NAME=value, one per line)
          </label>
          <ListField id="ws-plusargs" value={c.plusargs.join("\n")} onCommit={(s) => set({ plusargs: lines(s) })} placeholder="+SEED=5" testId="ws-plusargs" />
        </div>
        <div>
          <span className={label}>Simulated-time limit</span>
          <div className="flex gap-1.5">
            <input
              type="number"
              min={1}
              step="any"
              className={cn(field, "w-24")}
              value={c.simTimeLimit?.value ?? ""}
              placeholder="max"
              aria-label="Simulated-time limit"
              onChange={(e) => {
                const v = Number(e.target.value);
                set({ simTimeLimit: e.target.value && v > 0 ? { value: v, unit: c.simTimeLimit?.unit ?? "us" } : null });
              }}
              data-testid="ws-sim-limit"
            />
            <select
              className={cn(field, "w-20")}
              aria-label="Unit"
              value={c.simTimeLimit?.unit ?? "us"}
              onChange={(e) => c.simTimeLimit && set({ simTimeLimit: { ...c.simTimeLimit, unit: e.target.value as "ns" | "us" | "ms" } })}
              data-testid="ws-sim-limit-unit"
            >
              <option value="ns">ns</option>
              <option value="us">µs</option>
              <option value="ms">ms</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="ws-timeout" className={label}>
            Stop a run after (seconds of real time)
          </label>
          <input
            id="ws-timeout"
            type="number"
            min={5}
            max={60}
            className={cn(field, "w-24")}
            value={c.runTimeoutSec}
            onChange={(e) => set({ runTimeoutSec: Math.min(60, Math.max(5, Math.round(Number(e.target.value) || 15))) })}
            data-testid="ws-timeout"
          />
        </div>
      </Section>
      <p className="text-[11px] leading-snug text-muted-foreground">
        Shortcuts: Ctrl+S save · Ctrl+B compile · Ctrl+Enter run testbench · F8 next problem · Ctrl+F find and replace · Shift+Alt+F format
      </p>
    </div>
  );
}
