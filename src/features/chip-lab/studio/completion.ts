/**
 * RTL Studio's suggestions: keywords of the file's own language, snippets, and names read from the project (signals
 * and parameters in scope, modules, ports of the instance being connected, macros, package contents, include files).
 * Names come from hdl-index.ts, so the same limits apply: nothing here type-checks or elaborates the design.
 */
import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { SV_ONLY_KEYWORDS } from "../workspace/sv-support";
import { baseName, folderOf, isHdl, isHeader } from "../workspace/project-files";
import { RESERVED, type HdlUnit } from "./hdl-index";
import { snippetsFor, snippetTemplate } from "./hdl-snippets";
import { findUnits, indexOf, instanceAt, isSv, parametersOf, portsOf, topSymbols, visibleSymbols, type Project } from "./navigation";

const DIRECTIVES = ["`define", "`include", "`ifdef", "`ifndef", "`elsif", "`else", "`endif", "`undef", "`timescale", "`default_nettype", "`resetall"];
/** System tasks and functions the simulation engine runs. */
const SYSTEM: [string, string, boolean?][] = [
  ["$display", "print a line"],
  ["$write", "print without a new line"],
  ["$monitor", "print whenever a value changes"],
  ["$strobe", "print at the end of the time step"],
  ["$finish", "end the simulation"],
  ["$stop", "pause the simulation"],
  ["$time", "simulated time (integer)"],
  ["$realtime", "simulated time (real)"],
  ["$dumpfile", "name the waveform file"],
  ["$dumpvars", "record signals to the waveform"],
  ["$random", "signed random number"],
  ["$clog2", "bits needed to count to a value"],
  ["$signed", "treat as signed"],
  ["$unsigned", "treat as unsigned"],
  ["$readmemh", "load a memory from hex text"],
  ["$readmemb", "load a memory from binary text"],
  ["$urandom", "unsigned random number", true],
  ["$urandom_range", "random number in a range", true],
  ["$bits", "width of a value or type", true],
  ["$error", "report an error", true],
  ["$fatal", "report an error and stop", true],
  ["$warning", "report a warning", true],
  ["$info", "report a note", true],
];

/** `counter #(.W(W)) u_counter ( … );` with every port as a field. */
export function instanceSnippet(u: HdlUnit): string {
  const line = (names: string[]) => names.map((n) => `    .${n}(\${${n}})`).join(",\n");
  const params = parametersOf(u).map((s) => s.name);
  const ports = portsOf(u).map((s) => s.name);
  return `${u.name} ${params.length ? `#(\n${line(params)}\n) ` : ""}\${u_${u.name}} (${ports.length ? `\n${line(ports)}\n` : ""});`;
}

export interface CompletionSpot {
  project: Project;
  path: string;
}

/** `spot` gives the file being edited and the project as it is now. */
export function hdlCompletions(spot: () => CompletionSpot | null): CompletionSource {
  return (ctx: CompletionContext): CompletionResult | null => {
    const here = spot();
    if (!here || !isHdl(here.path)) return null;
    const { project, path } = here;
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);

    const inc = /^\s*`include\s+"([^"]*)$/.exec(before);
    if (inc) {
      const names = Object.keys(project.files).filter((f) => f !== path && isHeader(f));
      const direct = (f: string) => folderOf(f) === folderOf(path) || project.includeDirs.includes(folderOf(f));
      return { from: ctx.pos - inc[1].length, options: names.map((f) => ({ label: direct(f) ? baseName(f) : f, detail: f, type: "text" })), validFor: /^[\w./-]*$/ };
    }
    if (/(comment|string)/.test(syntaxTree(ctx.state).resolveInner(ctx.pos, -1).name)) return null;

    const word = /([`$]?[A-Za-z_][\w$]*|[`$])$/.exec(before);
    const typed = word?.[0] ?? "";
    const from = ctx.pos - typed.length;
    const lead = before.slice(0, before.length - typed.length);
    const sv = isSv(path);
    const index = indexOf(path, project.files[path] ?? "");

    if (typed[0] === "`") {
      const seen = new Set<string>();
      const macros: Completion[] = [];
      for (const f of Object.keys(project.files).filter(isHdl))
        for (const m of indexOf(f, project.files[f]).macros) {
          if (seen.has(m.name)) continue;
          seen.add(m.name);
          macros.push({ label: `\`${m.name}`, detail: f === path ? "macro" : f, type: "constant", boost: 1 });
        }
      return { from, options: [...macros, ...DIRECTIVES.map((d) => ({ label: d, type: "keyword" }))], validFor: /^`\w*$/ };
    }
    if (typed[0] === "$") return { from, options: SYSTEM.filter((s) => sv || !s[2]).map(([label, detail]) => ({ label, detail, type: "function" })), validFor: /^\$\w*$/ };

    // pkg::name
    const pkg = /([A-Za-z_][\w$]*)::$/.exec(lead);
    if (pkg) {
      const options = findUnits(project, pkg[1]).flatMap(({ unit }) => topSymbols(unit).map((s) => ({ label: s.name, detail: s.detail || s.kind, type: "constant" })));
      return options.length ? { from, options, validFor: /^\w*$/ } : null;
    }
    if (/\.$/.test(lead)) {
      const inst = instanceAt(index, ctx.pos);
      if (inst && /[(,]\s*\.$|^\s*\.$/.test(lead)) {
        // The ports (or parameters) this instance doesn't connect yet.
        const list = inst.list === "ports" ? inst.instance.ports : (inst.instance.params ?? [0, 0]);
        const rest = ctx.state.sliceDoc(list[0], from) + ctx.state.sliceDoc(ctx.pos, list[1]);
        const used = new Set([...rest.matchAll(/\.([A-Za-z_][\w$]*)/g)].map((m) => m[1]));
        const unit = findUnits(project, inst.instance.module)[0]?.unit;
        const names = unit ? (inst.list === "ports" ? portsOf(unit) : parametersOf(unit)).filter((s) => !used.has(s.name)) : [];
        return names.length ? { from, options: names.map((s) => snippetCompletion(`${s.name}(\${${s.name}})`, { label: s.name, detail: s.detail, type: "property" })), validFor: /^\w*$/ } : null;
      }
      // bus.valid
      const owner = /([A-Za-z_][\w$]*)\.$/.exec(lead)?.[1];
      const own = owner ? visibleSymbols(index, ctx.pos).find((s) => s.name === owner) : undefined;
      const type = own?.kind === "instance" ? own.detail : own ? /^(?:virtual )?(?:interface )?([A-Za-z_][\w$]*)/.exec(own.detail)?.[1] : undefined;
      const unit = type ? findUnits(project, type).find((u) => own?.kind === "instance" || u.unit.kind === "interface")?.unit : undefined;
      return unit ? { from, options: topSymbols(unit).filter((s) => s.kind !== "instance").map((s) => ({ label: s.name, detail: s.detail, type: "property" })), validFor: /^\w*$/ } : null;
    }

    if (!ctx.explicit && typed.length < 2) return null;
    // Inside a number such as 8'hFF.
    if (/['\d]$/.test(lead)) return null;
    const options: Completion[] = [];
    const seen = new Set<string>([typed]);
    const add = (c: Completion) => {
      if (seen.has(c.label)) return;
      seen.add(c.label);
      options.push(c);
    };
    for (const s of visibleSymbols(index, ctx.pos)) add({ label: s.name, detail: s.kind === "instance" ? `instance of ${s.detail}` : s.detail.length > 40 ? s.kind : s.detail || s.kind, type: s.kind === "parameter" || s.kind === "localparam" || s.kind === "enum value" ? "constant" : "variable", boost: 2 });
    for (const im of index.imports) {
      if (ctx.pos < im.from || ctx.pos > im.to) continue;
      for (const { unit } of findUnits(project, im.pkg)) for (const s of topSymbols(unit)) if (im.name === "*" || im.name === s.name) add({ label: s.name, detail: im.pkg, type: "constant", boost: 1 });
    }
    const atStart = !lead.trim();
    const inUnit = index.units.some((u) => u.from < ctx.pos && ctx.pos < u.to);
    for (const f of Object.keys(project.files).filter(isHdl))
      for (const u of indexOf(f, project.files[f]).units) {
        const c: Completion = { label: u.name, detail: `${u.kind} · ${f}`, type: "class", boost: 1 };
        add(atStart && inUnit && (u.kind === "module" || u.kind === "interface") ? snippetCompletion(snippetTemplate(instanceSnippet(u)), c) : c);
      }
    if (atStart)
      for (const s of snippetsFor(sv ? "systemverilog" : "verilog"))
        options.push(snippetCompletion(snippetTemplate(s.body.replace(/\n$/, "")), { label: s.label, detail: s.title, type: "snippet", boost: 0.5, ...(s.label === typed ? { boost: 3 } : {}) }));
    for (const k of RESERVED) if (sv || !SV_ONLY_KEYWORDS.has(k)) if (!options.some((o) => o.label === k && o.type === "snippet")) add({ label: k, type: "keyword", boost: -1 });
    return options.length ? { from, options, validFor: /^[A-Za-z_][\w$]*$/ } : null;
  };
}
