"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { CompilerService } from "@/features/chip-lab/compiler/compiler-service";
import { browserCompiler } from "@/features/chip-lab/engine/browser-compiler";
import { compileProject } from "@/features/chip-lab/engine/compile-project";
import { finishBeforeClose } from "@/features/chip-lab/platform/device";
import { DiffView } from "@/features/chip-lab/project-workspace/ui";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { cn } from "@/lib/utils/cn";
import { callAccount, failureMessage, type SyncState } from "../lib/account";
import { call, messageOf } from "../lib/bridge";
import { CHOSEN, NO_MERGE, WHAT, assemble, canMerge, choicesFor, isCompiled, mergedProblem, withMerged, type Choice, type ConflictDetail, type OpenConflict, type Piece, type PieceChoice } from "../lib/sync";
import { useDesktop } from "./Shell";

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "not known");
const CLIENT: Record<string, string> = { web: "on the website", macos: "in the Mac app" };
const pre = "max-h-[45vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs";
const SHOWN = 500_000;

/** A project's files in conflict, each with a way to look at it. A choice made without a connection is listed as made. */
export function ConflictList({ state }: { state: SyncState }) {
  const { reload } = useDesktop();
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const undo = (file: string) => void call("sync_undecide", { id: state.project, file }).then(reload, (e) => setError(messageOf(e)));
  return (
    <div className="space-y-2" data-testid="sync-conflicts">
      {error && <Alert variant="danger">{error}</Alert>}
      <ul className="space-y-2">
        {state.conflicts.map((c) => (
          <li key={c.file} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm" data-testid="sync-conflict" data-path={c.path} data-kind={c.kind} data-chosen={c.chosen ?? ""}>
            <div className="min-w-0">
              <p className="break-all font-mono text-xs">{c.path}</p>
              <p className="text-xs text-muted-foreground">{c.chosen ? `You chose: ${CHOSEN[c.chosen]}. It is carried out as soon as possible.` : `${WHAT[c.kind]}.`}</p>
            </div>
            <span className="flex gap-1.5">
              {c.chosen && (
                <Button size="sm" variant="ghost" onClick={() => undo(c.file)} data-testid="conflict-undo">
                  Take back
                </Button>
              )}
              <Button size="sm" variant={c.chosen ? "outline" : "primary"} onClick={() => setOpen(c.file)} data-testid="conflict-review">
                Review
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <ConflictDialog project={state.project} conflict={state.conflicts.find((c) => c.file === open) ?? null} onClose={() => (setOpen(null), reload())} />
    </div>
  );
}

function ConflictDialog({ project, conflict, onClose }: { project: string; conflict: OpenConflict | null; onClose: () => void }) {
  return (
    <Dialog open={!!conflict} onClose={onClose} title="Choose what to keep" wide="full" testId="conflict-screen">
      {conflict && <Review key={conflict.file} project={project} file={conflict.file} onClose={onClose} />}
    </Dialog>
  );
}

type View = "differences" | "mine" | "theirs" | "base" | "merge";

function Review({ project, file, onClose }: { project: string; file: string; onClose: () => void }) {
  const [c, setC] = useState<ConflictDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("differences");
  const [busy, setBusy] = useState(false);
  // What is typed and not saved yet belongs to this Mac's side.
  const read = useCallback(async () => {
    await finishBeforeClose();
    await call<ConflictDetail>("sync_conflict", { id: project, file }).then(setC, (e) => setError(messageOf(e)));
  }, [project, file]);
  useEffect(() => void read(), [read]);

  const choose = async (choice: Choice, text?: string) => {
    if (!c) return;
    setBusy(true);
    setError(null);
    const there = c.theirs.sha256 ? c.theirs.revisionId : null;
    const { failure } = await callAccount("sync_resolve", { id: project, choices: { [file]: { choice, there, mine: c.mine.sha256, text } } });
    if (failure) setError(failureMessage(failure));
    const now = (await call<SyncState[]>("sync_status").catch(() => [])).find((s) => s.project === project);
    setBusy(false);
    const left = now?.conflicts.find((x) => x.file === file);
    if (!left || left.chosen) return onClose();
    if (failure) return;
    // One of the two copies is another one by now, so the choice was not about these.
    setError("One of the two copies changed in the meantime, so nothing was done. This is how they are now.");
    await read();
  };

  if (!c) return error ? <Alert variant="danger">{error}</Alert> : <p className="text-sm text-muted-foreground">Reading both copies…</p>;
  const texts = c.mine.text !== null && c.theirs.text !== null;
  const mergeable = texts && canMerge(c.merge.why);
  const names = [c.mine.path, c.theirs.path, c.base.path];
  const views: [View, string][] = [["differences", "Differences"], ["mine", "Local content"], ["theirs", "Cloud content"], ...(c.base.text !== null ? [["base", "Before both"] as [View, string]] : [])];
  return (
    <div className="space-y-4 text-sm">
      {error && <Alert variant="danger">{error}</Alert>}
      <div>
        <p className="break-all font-mono" data-testid="conflict-path">
          {c.path}
        </p>
        <p className="text-muted-foreground">{WHAT[c.kind]}. Both copies are kept until you choose, and the one you don&apos;t keep stays in the version history.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs" data-testid="conflict-facts">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-4 font-medium" />
              <th className="py-1 pr-4 font-medium">Local (this Mac)</th>
              <th className="py-1 pr-4 font-medium">Cloud (your account)</th>
              <th className="py-1 font-medium">Before both changes</th>
            </tr>
          </thead>
          <tbody className="align-top">
            <tr className="border-t border-border">
              <th className="py-1 pr-4 font-medium text-muted-foreground">Changed</th>
              <td className="py-1 pr-4">{when(c.mine.modifiedAt)}</td>
              <td className="py-1 pr-4">
                {when(c.theirs.modifiedAt)} {c.theirs.client && (CLIENT[c.theirs.client] ?? "")}
              </td>
              <td className="py-1">–</td>
            </tr>
            <tr className="border-t border-border">
              <th className="py-1 pr-4 font-medium text-muted-foreground">Revision</th>
              <td className="py-1 pr-4">{c.mine.revision === null ? "–" : `${c.mine.revision} on this Mac`}</td>
              <td className="py-1 pr-4">{c.theirs.revision === null ? "–" : `${c.theirs.revision} in your account`}</td>
              <td className="py-1">{c.base.revision === null || !c.base.revisionId ? "none in common" : `${c.base.revision} in your account`}</td>
            </tr>
            {new Set(names.filter(Boolean)).size > 1 && (
              <tr className="border-t border-border">
                <th className="py-1 pr-4 font-medium text-muted-foreground">Name</th>
                {names.map((n, i) => (
                  <td key={i} className="break-all py-1 pr-4 font-mono">
                    {n ?? "–"}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {view === "merge" ? (
        <MergeEditor conflict={c} busy={busy} onBack={() => setView("differences")} onUse={(text) => void choose("merged", text)} />
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="What to show">
            {views.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} data-testid={`conflict-view-${id}`} className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", view === id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border hover:bg-muted")}>
                {label}
              </button>
            ))}
          </div>
          <div data-testid="conflict-texts">
            {view === "differences" ? (
              texts ? (
                <>
                  <p className="mb-2 text-xs text-muted-foreground">From the cloud&apos;s copy to this Mac&apos;s: lines with + are only here, lines with − only in your account.</p>
                  <div className="max-h-[45vh] overflow-auto">
                    <DiffView a={c.theirs.text!} b={c.mine.text!} />
                  </div>
                </>
              ) : (
                <p className="text-muted-foreground">{c.mine.text === null ? "The file is deleted on this Mac. Your account has a changed copy." : "The file is deleted in your account. This Mac has a changed copy."} Look at the content above.</p>
              )
            ) : (
              <Text text={c[view].text} />
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="What to do">
            {choicesFor(c.kind).map((o) => (
              <Option key={o.choice} label={o.label} text={o.text} disabled={busy} onClick={() => void choose(o.choice)} testId={`conflict-${o.choice}`} />
            ))}
            {c.kind !== "renamed-both" && (
              <Option label="Compare and Merge" text={mergeable ? (c.merge.clean ? "The changes are in different places. See the merged text and confirm it." : NO_MERGE[c.merge.why ?? "overlap"]) : NO_MERGE[c.merge.why ?? "deleted"]} disabled={busy || !mergeable} onClick={() => setView("merge")} testId="conflict-merge" />
            )}
            <Option label="Resolve Later" text="Nothing changes. This file isn't synced until you choose, and your work goes on." disabled={busy} onClick={onClose} testId="conflict-later" />
          </div>
        </>
      )}
    </div>
  );
}

function Text({ text }: { text: string | null }) {
  if (text === null) return <p className="text-muted-foreground">Deleted.</p>;
  return (
    <>
      <pre className={pre}>{text.slice(0, SHOWN)}</pre>
      {text.length > SHOWN && <p className="mt-1 text-xs text-muted-foreground">Only the beginning is shown.</p>}
    </>
  );
}

function Option({ label, text, disabled, onClick, testId }: { label: string; text: string; disabled: boolean; onClick: () => void; testId: string }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} data-testid={testId} className="rounded-lg border border-border p-3 text-left hover:border-brand hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60">
      <span className="block font-medium">{label}</span>
      <span className="block text-xs text-muted-foreground">{text}</span>
    </button>
  );
}

type Checked = { text: string; ok: boolean; say: string } | null;

/** The merged text, whole, and checked before it can be used. Nothing is decided for the person: a place that both changed waits for a pick. */
function MergeEditor({ conflict: c, busy, onBack, onUse }: { conflict: ConflictDetail; busy: boolean; onBack: () => void; onUse: (text: string) => void }) {
  const [picks, setPicks] = useState<Record<number, PieceChoice>>({});
  const [text, setText] = useState<string | null>(() => c.draft ?? (c.merge.pieces.length ? assemble(c.merge.pieces, {}) : null));
  const [edited, setEdited] = useState(c.draft !== null);
  const [checked, setChecked] = useState<Checked>(null);
  const [checking, setChecking] = useState(false);
  const [read, setRead] = useState(false);
  const pieces = c.merge.pieces;
  const path = c.mine.path ?? c.path;
  const open = pieces.flatMap((p, i) => (p.kind === "conflict" && !picks[i] ? [i] : []));
  const put = (t: string | null) => {
    setText(t);
    setChecked(null);
    setRead(false);
  };
  const choose = (i: number, pick: PieceChoice) => {
    const next = { ...picks, [i]: pick };
    setPicks(next);
    setEdited(false);
    put(assemble(pieces, next));
  };
  const service = useRef<CompilerService | null>(null);
  useEffect(() => () => service.current?.dispose(), []);

  const check = async (t: string): Promise<Checked> => {
    const problem = mergedProblem(path, t);
    if (problem) return { text: t, ok: false, say: problem };
    if (!isCompiled(path)) return { text: t, ok: true, say: "No conflict marks are left in it." };
    try {
      const p = await call<{ files: Record<string, string>; top_module: string | null; language: string | null } | null>("get_project", { id: c.project });
      if (!p) return { text: t, ok: false, say: "The project can't be read." };
      service.current ??= new CompilerService();
      const { result: r } = await compileProject(browserCompiler(async () => service.current!), { jobId: "merge", projectId: c.project, project: withMerged(p, c.mine.path, path, t) });
      if (r.outcome === "success") return { text: t, ok: true, say: `The project compiles with it${r.warningCount ? `, with ${r.warningCount} warning${r.warningCount === 1 ? "" : "s"}` : ""}. That doesn't show that the design does what it should: simulate it again.` };
      const first = r.diagnostics.find((d) => d.severity === "error" || d.severity === "sorry");
      return { text: t, ok: false, say: `The project doesn't compile with it${first ? `: ${first.path ? `${first.path}${first.line ? `, line ${first.line}` : ""}: ` : ""}${first.message}` : r.message ? `: ${r.message}` : "."}` };
    } catch (e) {
      return { text: t, ok: false, say: `It couldn't be compiled: ${messageOf(e)}` };
    }
  };
  const look = async () => {
    if (text === null) return;
    setChecking(true);
    const r = await check(text);
    setChecking(false);
    setChecked(r);
  };
  const unusable = useMemo(() => (text === null ? null : mergedProblem(path, text)), [path, text]);
  const now = checked && checked.text === text ? checked : null;

  return (
    <div className="space-y-4" data-testid="merge-editor">
      {c.merge.why === "no-base" && <Alert variant="info">{NO_MERGE["no-base"]}</Alert>}
      {pieces.some((p) => p.kind !== "same") && (
        <section>
          <h3 className="font-medium">What each side changed</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            {open.length ? `${open.length === 1 ? "1 place was" : `${open.length} places were`} changed by both. Choose what to use.` : "Every place has an answer. You can still take a change out."}
            {edited && " You edited the merged text below by hand. Choosing here again replaces it."}
          </p>
          <ul className="max-h-[40vh] space-y-2 overflow-y-auto">
            {pieces.map((p, i) => p.kind !== "same" && <Change key={i} piece={p} pick={picks[i]} onPick={(k) => choose(i, k)} />)}
          </ul>
        </section>
      )}
      <section>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">The merged file, whole</h3>
          <span className="flex gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => (setEdited(true), put(c.mine.text))} data-testid="merge-from-mine">
              Start from Local
            </Button>
            <Button size="sm" variant="ghost" onClick={() => (setEdited(true), put(c.theirs.text))} data-testid="merge-from-theirs">
              Start from Cloud
            </Button>
          </span>
        </div>
        {text === null ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-muted-foreground">It shows here when every place above has an answer. Or start from one of the two copies and edit it yourself.</p>
        ) : (
          <textarea value={text} onChange={(e) => (setEdited(true), put(e.target.value))} spellCheck={false} rows={16} aria-label="The merged file" data-testid="merge-text" className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        )}
      </section>
      {text !== null && unusable && <Alert variant="danger">{unusable}</Alert>}
      {now && !unusable && (
        <Alert variant={now.ok ? "success" : "warning"} data-testid="merge-checked" data-ok={now.ok}>
          {now.say}
        </Alert>
      )}
      {now && !unusable && (
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" data-testid="merge-read" />
          {now.ok ? "I have read the merged file, and it is what I want to keep." : "I have read the merged file, and I want to keep it although it doesn't compile yet."}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={text === null || !!unusable || checking || busy} onClick={() => void look()} data-testid="merge-check">
          {checking ? "Checking…" : now ? "Check again" : "Check the merged file"}
        </Button>
        <Button size="sm" disabled={!now || !!unusable || !read || busy} onClick={() => onUse(text!)} data-testid="merge-use">
          Use the merged file
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>
          Back
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">It becomes a new revision after the cloud&apos;s. Both copies stay in the version history.</p>
    </div>
  );
}

const PICKS: Record<Exclude<Piece["kind"], "same">, [PieceChoice, string][]> = {
  mine: [["mine", "Use this Mac's change"], ["base", "Leave it as it was"]],
  theirs: [["theirs", "Use the account's change"], ["base", "Leave it as it was"]],
  both: [["mine", "Use the change both made"], ["base", "Leave it as it was"]],
  conflict: [["mine", "Local"], ["theirs", "Cloud"], ["mine-theirs", "Local, then Cloud"], ["theirs-mine", "Cloud, then Local"], ["base", "As it was"]],
};
const BY = { mine: "Only this Mac changed this", theirs: "Only the other device changed this", both: "Both made the same change", conflict: "Both changed this, each in another way" };

function Change({ piece: p, pick, onPick }: { piece: Exclude<Piece, { kind: "same" }>; pick: PieceChoice | undefined; onPick: (p: PieceChoice) => void }) {
  const name = useId();
  const chosen = pick ?? (p.kind === "conflict" ? undefined : p.kind === "both" ? "mine" : p.kind);
  const sides: [string, string, string][] = [["As it was", p.base, ""], ...("mine" in p ? [[p.kind === "both" ? "Both" : "Local", p.mine, "bg-success/5"] as [string, string, string]] : []), ...("theirs" in p ? [["Cloud", p.theirs, "bg-info/5"] as [string, string, string]] : [])];
  return (
    <li className={cn("rounded-lg border p-2", chosen ? "border-border" : "border-warning")} data-testid="merge-piece" data-kind={p.kind}>
      <p className="mb-1 text-xs font-medium">{BY[p.kind]}</p>
      <div className={cn("grid gap-2", sides.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {sides.map(([label, text, tone]) => (
          <div key={label} className="min-w-0">
            <p className="text-xs text-muted-foreground">{label}</p>
            <pre className={cn("max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-border p-2 font-mono text-xs", tone)}>{text || "(nothing)"}</pre>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" role="radiogroup" aria-label={BY[p.kind]}>
        {PICKS[p.kind].map(([k, label]) => (
          <label key={k} className="flex items-center gap-1.5">
            <input type="radio" name={name} checked={chosen === k} onChange={() => onPick(k)} data-testid={`merge-pick-${k}`} />
            {label}
          </label>
        ))}
      </div>
    </li>
  );
}
