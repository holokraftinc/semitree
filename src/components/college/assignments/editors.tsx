"use client";

import { useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { fieldBase, Input } from "@/components/ui/Input";
import { getDesign, listDesigns } from "@/features/chip-lab/projects/DesignRepository";
import type { Db } from "@/lib/college/api";
import { asFiles, fileNameOk, moduleHeader, readPorts, type Files, type Port, type TestCase } from "@/lib/college/assignments";
import { day } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Dialog } from "../ui";
import { Check, Textarea } from "../courses/shared";

/** Files with their order kept while they are being renamed. */
export type FileRow = { path: string; text: string };
export const toRows = (f: Files): FileRow[] => Object.keys(f).sort().map((path) => ({ path, text: f[path] }));
export const toFiles = (rows: FileRow[]): Files => Object.fromEntries(rows.map((r) => [r.path.trim(), r.text]));

/**
 * Verilog files of an assignment. Not a code editor: a teacher writes and tries the code in Chip Lab and takes it from a saved design
 * there, or uploads files. Small corrections can be typed here.
 */
export function FilesField({ db, label, help, rows, onChange, error, testId, starter }: { db: Db; label: string; help: string; rows: FileRow[]; onChange: (r: FileRow[]) => void; error?: string; testId: string; starter?: { path: string; text: string } }) {
  const upload = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [picking, setPicking] = useState<Array<{ id: string; name: string; updated_at: string }> | null | "loading">(null);
  const [problem, setProblem] = useState<string | null>(null);
  const add = (more: FileRow[]) => {
    const names = new Set(more.map((m) => m.path));
    onChange([...rows.filter((r) => !names.has(r.path)), ...more]);
  };
  const set = (i: number, v: Partial<FileRow>) => onChange(rows.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const twice = rows.some((r, i) => rows.findIndex((x) => x.path.trim() === r.path.trim()) !== i);
  return (
    <fieldset className="space-y-2" data-testid={testId}>
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">{help}</p>
      {rows.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((r, i) => (
            <li key={i} className="space-y-2 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label={`Name of file ${i + 1}`}
                  value={r.path}
                  onChange={(e) => set(i, { path: e.target.value })}
                  spellCheck={false}
                  aria-invalid={!fileNameOk(r.path.trim()) || undefined}
                  className={cn(fieldBase, "h-9 min-w-0 flex-1 font-mono text-xs")}
                />
                <Button size="sm" variant="outline" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                  {open === i ? "Close" : "Show"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${r.path}`}
                  onClick={() => {
                    setOpen(null);
                    onChange(rows.filter((_, n) => n !== i));
                  }}
                >
                  Remove
                </Button>
              </div>
              {open === i && <textarea aria-label={`Text of ${r.path}`} value={r.text} rows={14} spellCheck={false} maxLength={200000} onChange={(e) => set(i, { text: e.target.value })} className={cn(fieldBase, "w-full font-mono text-xs leading-relaxed")} />}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            setPicking("loading");
            const { data } = await listDesigns(db);
            setPicking((data ?? []).filter((d) => d.kind === "hdl"));
          }}
          data-testid="from-chip-lab"
        >
          Take from my Chip Lab designs
        </Button>
        <Button size="sm" variant="outline" onClick={() => upload.current?.click()}>
          Upload files
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const used = new Set(rows.map((r) => r.path));
            const first = starter && !used.has(starter.path) ? starter : { path: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `file${n}.v`).find((n) => !used.has(n)) ?? `file${rows.length + 1}.v`, text: "" };
            onChange([...rows, first]);
            setOpen(rows.length);
          }}
          data-testid="add-file"
        >
          Write a file
        </Button>
        <input
          ref={upload}
          type="file"
          multiple
          accept=".v,.vh,.sv,.svh,.vhd,.vhdl,.txt,.mem,.hex,.json,.md"
          className="hidden"
          aria-label={`Upload: ${label}`}
          onChange={async (e) => {
            const list = [...(e.target.files ?? [])];
            e.target.value = "";
            if (list.some((f) => f.size > 200_000)) return setProblem("A file can have 200,000 characters at most.");
            setProblem(null);
            add(await Promise.all(list.map(async (f) => ({ path: f.name.replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^[.-]+/, "").replace(/\.{2,}/g, ".") || "file.v", text: (await f.text()).replace(/\u0000/g, "") }))));
          }}
        />
      </div>
      {(error || problem || twice) && <p className="text-xs text-danger">{problem ?? (twice ? "Two files have the same name." : error)}</p>}
      <Dialog open={picking !== null} onClose={() => setPicking(null)} title="Take files from a design" testId="pick-design">
        {picking === "loading" || picking === null ? (
          <p className="text-sm text-muted-foreground">Loading your designs…</p>
        ) : picking.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no saved designs in Chip Lab yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {picking.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 break-words">
                  {d.name} <span className="text-muted-foreground">{day(d.updated_at)}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const { data } = await getDesign(db, d.id);
                    setPicking(null);
                    if (!data) return setProblem("The design couldn't be read. Try again.");
                    setProblem(null);
                    add(toRows(asFiles(data.files)));
                  }}
                >
                  Copy its files
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </fieldset>
  );
}

export function PortsField({ name, ports, onChange, error }: { name: string; ports: Port[]; onChange: (p: Port[]) => void; error?: string }) {
  const [paste, setPaste] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const set = (i: number, v: Partial<Port>) => onChange(ports.map((p, n) => (n === i ? { ...p, ...v } : p)));
  return (
    <fieldset className="space-y-2" data-testid="ports">
      <legend className="text-sm font-medium">Input and output ports</legend>
      {ports.length > 0 && (
        <ul className="space-y-2">
          {ports.map((p, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <select aria-label={`Direction of port ${i + 1}`} value={p.direction} onChange={(e) => set(i, { direction: e.target.value as Port["direction"] })} className={cn(fieldBase, "h-9 py-1")}>
                {["input", "output", "inout"].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <input aria-label={`Name of port ${i + 1}`} placeholder="name" value={p.name} spellCheck={false} onChange={(e) => set(i, { name: e.target.value.trim() })} className={cn(fieldBase, "h-9 w-32 font-mono text-xs")} />
              <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <input aria-label={`Width of port ${i + 1}`} type="number" min={1} max={9999} value={p.width || ""} onChange={(e) => set(i, { width: Number(e.target.value) })} className={cn(fieldBase, "h-9 w-20")} />
                bits
              </label>
              <input aria-label={`Description of port ${i + 1}`} placeholder="What it is (optional)" maxLength={300} value={p.description ?? ""} onChange={(e) => set(i, { description: e.target.value })} className={cn(fieldBase, "h-9 min-w-[10rem] flex-1")} />
              <Button size="sm" variant="ghost" aria-label={`Remove port ${p.name || i + 1}`} onClick={() => onChange(ports.filter((_, n) => n !== i))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => onChange([...ports, { name: "", direction: "input", width: 1 }])} data-testid="add-port">
          Add a port
        </Button>
        <Button size="sm" variant="outline" onClick={() => setPaste(paste === null ? "" : null)} data-testid="paste-ports">
          Paste a module header
        </Button>
      </div>
      {paste !== null && (
        <div className="space-y-2">
          <Textarea label="Module header" rows={5} spellCheck={false} className="font-mono text-xs" placeholder={"input clk, rst,\noutput reg [3:0] q"} value={paste} onChange={(e) => setPaste(e.target.value)} error={bad ?? undefined} />
          <Button
            size="sm"
            data-testid="read-ports"
            onClick={() => {
              const r = readPorts(paste);
              if (typeof r === "string") return setBad(`This part isn't clear: ${r.slice(0, 80)}. Write it as "input [3:0] name".`);
              setBad(null);
              setPaste(null);
              onChange(r);
            }}
          >
            Use these ports
          </Button>
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
      {ports.length > 0 && ports.every((p) => p.name) && <pre className="overflow-x-auto rounded-lg bg-muted/50 p-3 font-mono text-xs">{moduleHeader(name, ports)}</pre>}
    </fieldset>
  );
}

export function CasesField({ label, help, cases, onChange, marks = false, testbenches = [], error, testId }: { label: string; help: string; cases: TestCase[]; onChange: (c: TestCase[]) => void; marks?: boolean; testbenches?: string[]; error?: string; testId: string }) {
  const set = (i: number, v: Partial<TestCase>) => onChange(cases.map((c, n) => (n === i ? { ...c, ...v } : c)));
  return (
    <fieldset className="space-y-2" data-testid={testId}>
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">{help}</p>
      {cases.map((c, i) => (
        <div key={i} className="space-y-3 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[12rem] flex-1">
              <Input label="Name" maxLength={200} value={c.name} onChange={(e) => set(i, { name: e.target.value })} />
            </div>
            {marks && (
              <div className="w-24">
                <Input label="Marks" type="number" min={0} value={c.marks ?? ""} onChange={(e) => set(i, { marks: e.target.value === "" ? undefined : Number(e.target.value) })} />
              </div>
            )}
            <Button size="sm" variant="ghost" aria-label={`Remove ${c.name || `case ${i + 1}`}`} onClick={() => onChange(cases.filter((_, n) => n !== i))}>
              Remove
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Textarea label="Input or steps" rows={3} spellCheck={false} className="font-mono text-xs" value={c.input ?? ""} onChange={(e) => set(i, { input: e.target.value })} />
            <Textarea label="Expected" rows={3} spellCheck={false} className="font-mono text-xs" value={c.expected ?? ""} onChange={(e) => set(i, { expected: e.target.value })} disabled={!!c.testbench && c.mode === "self_check"} help={!c.testbench ? undefined : c.mode === "self_check" ? "Not used: the testbench decides." : "What the testbench prints with a right design, line by line."} />
          </div>
          {marks && (testbenches.length > 0 || c.testbench) && <AutomaticCase c={c} i={i} testbenches={testbenches} set={(v) => set(i, v)} />}
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => onChange([...cases, { name: "" }])} data-testid="add-case">
        Add {marks ? "a private test case" : "an example"}
      </Button>
      {error && <p className="text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

/** How a private test case is run automatically. */
function AutomaticCase({ c, i, testbenches, set }: { c: TestCase; i: number; testbenches: string[]; set: (v: Partial<TestCase>) => void }) {
  const options = c.testbench && !testbenches.includes(c.testbench) ? [c.testbench, ...testbenches] : testbenches;
  const select = cn(fieldBase, "mt-1 h-10 w-full py-1");
  return (
    <div className="space-y-3 rounded-lg bg-muted/40 p-3 text-sm" data-testid="automatic-case">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium">
          Run automatically with
          <select aria-label={`Testbench of case ${i + 1}`} value={c.testbench ?? ""} onChange={(e) => set({ testbench: e.target.value || undefined })} className={select}>
            <option value="">Nothing, I check it myself</option>
            {options.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        {c.testbench && (
          <label className="font-medium">
            A right answer is
            <select aria-label={`How case ${i + 1} is checked`} value={c.mode ?? "compare"} onChange={(e) => set({ mode: e.target.value as TestCase["mode"] })} className={select}>
              <option value="compare">the expected output, line by line</option>
              <option value="self_check">what the testbench says: PASS and FAIL lines</option>
            </select>
          </label>
        )}
      </div>
      {c.testbench && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Argument for the testbench (optional)" placeholder="+CASE=3" spellCheck={false} value={c.args ?? ""} onChange={(e) => set({ args: e.target.value })} />
            <Input label="Time limit in seconds" type="number" min={1} max={30} value={c.seconds ?? 5} onChange={(e) => set({ seconds: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </div>
          <Check label="Give part of the marks for the lines that are right" checked={!!c.partial} onChange={(e) => set({ partial: e.target.checked })} />
          <Check label="Students see this test's name and result" help="When they see results at all. Never the testbench or the expected output." checked={!!c.show} onChange={(e) => set({ show: e.target.checked })} />
        </>
      )}
    </div>
  );
}

export function Problems({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <Alert variant="danger" data-testid="form-problems">
      {list.length === 1 ? (
        list[0]
      ) : (
        <ul className="list-disc space-y-1 pl-4">
          {list.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}
