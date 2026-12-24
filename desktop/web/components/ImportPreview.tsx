"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { call, goTo, messageOf } from "../lib/bridge";
import { useJob } from "../lib/jobs";

type Kind = "hdl" | "config" | "text" | "other" | "git";
interface Item {
  from: string;
  to: string;
  kind: Kind;
  bytes: number;
  note?: string;
}
interface Plan {
  name: string;
  description: string;
  language: string;
  top: string | null;
  items: Item[];
  left: { path: string; why: string }[];
  problem: string | null;
  exported: boolean;
}
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "hdl", label: "Verilog, SystemVerilog and VHDL" },
  { kind: "config", label: "Settings of Chip Lab and other tools" },
  { kind: "text", label: "Documents and text" },
  { kind: "other", label: "Other files (kept, not opened in the editor)" },
];
const SHOWN = 200;
export const size = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** What an import would copy, before anything is copied. The original is only read. */
export function ImportPreview({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [name, setName] = useState("");
  const [others, setOthers] = useState(true);
  const [git, setGit] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const { progress, run, stop } = useJob();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void run((job) => call<Plan>("plan_import", { job })).then(
      (p) => {
        setPlan(p);
        setName(p.name);
      },
      (e) => setError(messageOf(e)),
    );
    // Once, for what was just chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const groups = useMemo(() => KINDS.map((k) => ({ ...k, items: plan?.items.filter((i) => i.kind === k.kind) ?? [] })).filter((g) => g.items.length), [plan]);
  const gitFiles = plan?.items.filter((i) => i.kind === "git").length ?? 0;
  const renamed = plan?.items.filter((i) => i.kind !== "git" && i.to !== i.from).length ?? 0;

  const go = async () => {
    setCopying(true);
    setError(null);
    try {
      goTo(designHref(await run((job) => call<string>("run_import", { job, choices: { name: name.trim(), others, git } }))));
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setCopying(false);
    }
  };
  const close = () => {
    stop();
    onClose();
  };
  return (
    <Dialog open onClose={close} title="Import a copy" wide testId="import-preview">
      <div className="space-y-4 text-sm">
        {!plan && !error && <p className="text-muted-foreground">Looking through the files…{progress?.done ? ` ${progress.done} so far.` : ""}</p>}
        {error && (
          <Alert variant="danger" data-testid="import-error">
            {error}
          </Alert>
        )}
        {plan && (
          <>
            <p className="text-muted-foreground">Chip Lab copies these files into a project of its own. The original folder or archive is only read, and nothing in it is run.</p>
            <Input label="Project name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="import-name" />
            <p data-testid="import-summary">
              {HDL_LABEL[plan.language as keyof typeof HDL_LABEL] ?? plan.language}
              {plan.top && <>, top module {plan.top}</>}. {plan.items.length - gitFiles} files, {size(plan.items.reduce((n, i) => n + i.bytes, 0))}.{plan.exported && " Exported by Chip Lab: its name and settings come with it."}
            </p>
            {plan.problem && <Alert variant="danger">{plan.problem}</Alert>}
            {renamed > 0 && <Alert variant="info">{renamed === 1 ? "One file gets" : `${renamed} files get`} a different name in the copy, because the editor can&apos;t use the old one or two names are the same on a Mac. They are marked below.</Alert>}
            <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-border p-3">
              {groups.map((g) => (
                <details key={g.kind} open={g.kind === "hdl"} data-testid={`import-${g.kind}`}>
                  <summary className="cursor-pointer font-medium">
                    {g.label} ({g.items.length})
                  </summary>
                  <ul className="mt-1 space-y-0.5 pl-4">
                    {g.items.slice(0, SHOWN).map((i) => (
                      <li key={i.from}>
                        <span className="break-all font-mono text-xs">{i.from}</span> {i.note && <span className="text-xs text-muted-foreground">({i.note})</span>}
                      </li>
                    ))}
                    {g.items.length > SHOWN && <li className="text-xs text-muted-foreground">and {g.items.length - SHOWN} more</li>}
                  </ul>
                </details>
              ))}
              {plan.left.length > 0 && (
                <details data-testid="import-left">
                  <summary className="cursor-pointer font-medium">Left out ({plan.left.length})</summary>
                  <ul className="mt-1 space-y-0.5 pl-4">
                    {plan.left.slice(0, SHOWN).map((l) => (
                      <li key={l.path}>
                        <span className="break-all font-mono text-xs">{l.path}</span> <span className="text-xs text-muted-foreground">({l.why})</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            {plan.items.some((i) => i.kind === "other") && (
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={others} onChange={(e) => setOthers(e.target.checked)} data-testid="import-others" />
                Copy the other files too
              </label>
            )}
            {gitFiles > 0 && (
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={git} onChange={(e) => setGit(e.target.checked)} data-testid="import-git" />
                Copy the Git repository, with its history
              </label>
            )}
          </>
        )}
        {copying && (
          <p role="status" data-testid="import-progress">
            Copying{progress?.total ? `: ${progress.done} of ${progress.total} files` : "…"}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={copying ? stop : close} data-testid="import-cancel">
            {copying ? "Stop" : "Cancel"}
          </Button>
          {plan && !plan.problem && (
            <Button onClick={() => void go()} disabled={copying || !name.trim()} data-testid="import-go">
              Import
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** A folder came in by a drop or from Finder: a copy, or the folder itself. */
export function FolderChooser({ name, onCopy, onOpen, onClose }: { name: string; onCopy: () => void; onOpen: () => void; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={`How do you want to open ${name}?`} testId="folder-chooser">
      <div className="space-y-3 text-sm">
        <button type="button" onClick={onCopy} autoFocus data-testid="folder-copy" className="block w-full rounded-lg border border-brand p-3 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="block font-medium">Import a copy (recommended)</span>
          <span className="text-muted-foreground">Chip Lab works on its own copy. This folder stays exactly as it is.</span>
        </button>
        <button type="button" onClick={onOpen} data-testid="folder-in-place" className="block w-full rounded-lg border border-border p-3 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="block font-medium">Open in place</span>
          <span className="text-muted-foreground">Saving in Chip Lab writes to this folder, and changes made by other apps show here. Choose this to keep using the folder with other tools.</span>
        </button>
      </div>
    </Dialog>
  );
}
