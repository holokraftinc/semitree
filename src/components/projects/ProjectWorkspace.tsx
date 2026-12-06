"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils/cn";
import { useAuth } from "@/components/auth/context";
import { QuestionCard } from "@/components/learn/platform/QuestionCard";
import { LABS, labHref } from "@/lib/learn/labLaunch";
import { resolveLesson, sourcesFor } from "@/lib/learn/curriculum";
import { LAB_ENABLED } from "@/lib/features";
import { LEVEL_META, stepHref, type BuildProject } from "@/lib/projects/build-projects";
import { MAX_NOTES, MAX_THUMBNAIL_CHARS, answerQuestion, deleteCopy, duplicateCopy, getCopy, copiesOf, readiness, shareText, startProject, submitCopy, toggleStep, updateCopy, type ProjectCopy } from "@/lib/projects/progress";
import { useProjects } from "./useProjects";

const SYNC_NOTE = {
  local: "Saved in this browser only.",
  syncing: "Saving to your account…",
  synced: "Saved to your account.",
  error: "Saved in this browser; your account could not be reached. It will retry on your next change.",
} as const;

/** Shrink a screenshot to a small JPEG data URL that fits the storage limit. */
export async function makeThumbnail(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return null;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 320 / bmp.width, 200 / bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  for (const q of [0.75, 0.55, 0.4]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if (url.length <= MAX_THUMBNAIL_CHARS) return url;
  }
  return null;
}

/** The workspace for one project: objective, steps, notes, assessment, submit, duplicate and share. */
export function ProjectWorkspace({ project }: { project: BuildProject }) {
  const { store, change, sync, signedIn } = useProjects();
  const { status, requireAuth } = useAuth();
  const [active, setActive] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // /dashboard/projects/ links here with ?copy=<id>, so Continue reopens that copy.
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("copy");
    if (c) setActive(c);
  }, []);
  const copies = store ? copiesOf(store, project.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt)) : [];
  const copy: ProjectCopy | undefined = (store && active ? getCopy(store, active) : undefined) ?? copies[0];
  const sources = useMemo(() => sourcesFor(project.assessment), [project]);
  const ready = copy ? readiness(copy, project) : undefined;

  const start = () => change((s) => startProject(s, project).store);
  const notesTimer = useRef<number | undefined>(undefined);
  const [notes, setNotes] = useState("");
  const noteFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (copy && noteFor.current !== copy.copyId) {
      noteFor.current = copy.copyId;
      setNotes(copy.notes);
    }
  }, [copy]);
  const saveNotes = (v: string) => {
    setNotes(v);
    window.clearTimeout(notesTimer.current);
    if (copy) notesTimer.current = window.setTimeout(() => change((s) => updateCopy(s, copy.copyId, { notes: v })), 500);
  };

  const url = typeof window === "undefined" ? "" : `${window.location.origin}/projects/build/${project.id}/`;
  const share = async () => {
    if (!copy) return;
    const text = shareText(copy, project, url);
    try {
      if (navigator.share) await navigator.share({ title: project.title, text });
      else {
        await navigator.clipboard.writeText(text);
        setMessage("Summary copied. It lists the project, your progress and a link, nothing else.");
      }
    } catch {
      setMessage("Sharing was cancelled or not allowed here. You can copy the page address instead.");
    }
  };

  const labLinkFor = (target: NonNullable<BuildProject["workspace"]>, label: string, testid: string) =>
    LAB_ENABLED ? (
      <Link href={labHref(target, { task: project.objective })} className="inline-flex rounded-lg border border-brand px-3 py-1.5 text-sm font-semibold text-brand hover:bg-brand/10" data-testid={testid}>
        {label} · {LABS[target.lab].title} →
      </Link>
    ) : null;

  return (
    <div className="space-y-8" data-testid="project-workspace">
      <section className="grid gap-4 sm:grid-cols-2" aria-label="About this project">
        <Card className="space-y-2 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Objective</h2>
          <p className="text-sm leading-relaxed" data-testid="objective">
            {project.objective}
          </p>
          <p className="text-xs text-muted-foreground">
            {LEVEL_META[project.level].label} · about {project.minutes} minutes
          </p>
          <h3 className="pt-2 text-sm font-semibold">Before you start</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm" data-testid="prerequisites">
            {project.prerequisites.map((ref) => {
              const l = resolveLesson(ref);
              return l ? (
                <li key={ref}>
                  <Link href={l.href} className="text-brand hover:underline">
                    {l.title}
                  </Link>
                </li>
              ) : null;
            })}
          </ul>
        </Card>
        <Card className="space-y-2 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Components</h2>
          <ul className="space-y-1.5 text-sm" data-testid="components">
            {project.components.map((c) => (
              <li key={c.name}>
                <span className="font-medium">{c.name}.</span> <span className="text-muted-foreground">{c.note}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-2">
            {project.view3d && labLinkFor(project.view3d, "3D view", "open-3d")}
            {project.workspace && labLinkFor(project.workspace, "Workspace", "open-workspace")}
          </div>
          {!LAB_ENABLED && <p className="text-xs text-muted-foreground">The interactive labs are not available yet.</p>}
        </Card>
      </section>

      {store && !copy && (
        <Card className="space-y-3 border-brand/30 bg-brand/5 p-5">
          <p className="text-sm">Start this project to tick off steps, keep notes, answer the final assessment and submit it when you are done.</p>
          <button type="button" onClick={start} className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90" data-testid="start-project">
            Start project
          </button>
        </Card>
      )}

      {copy && ready && (
        <>
          <section aria-labelledby="mycopy-h" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="mycopy-h" className="text-xl font-semibold tracking-tight">
                Your work
              </h2>
              <Badge variant={copy.status === "completed" ? "brand" : "neutral"} data-testid="copy-status">
                {copy.status === "completed" ? "Submitted" : "In progress"}
              </Badge>
              <span className="text-xs text-muted-foreground" data-testid="sync-note">
                {SYNC_NOTE[sync]}
              </span>
            </div>
            {copies.length > 1 && (
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Your copies of this project">
                {copies.map((c) => (
                  <button
                    key={c.copyId}
                    type="button"
                    role="tab"
                    aria-selected={c.copyId === copy.copyId}
                    onClick={() => {
                      noteFor.current = undefined;
                      setActive(c.copyId);
                    }}
                    className={cn("rounded-full border px-3 py-1 text-sm", c.copyId === copy.copyId ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted-foreground hover:bg-muted")}
                    data-testid={`copy-${c.copyId}`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            <label className="block text-sm">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Name</span>
              <input
                key={copy.copyId}
                defaultValue={copy.name}
                maxLength={120}
                onBlur={(e) => e.target.value.trim() && e.target.value !== copy.name && change((s) => updateCopy(s, copy.copyId, { name: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
                data-testid="copy-name"
              />
            </label>
          </section>

          <section aria-labelledby="steps-h" className="space-y-3">
            <h2 id="steps-h" className="text-xl font-semibold tracking-tight">
              Steps{" "}
              <span className="text-sm font-normal text-muted-foreground" data-testid="steps-count">
                {ready.stepsDone} of {ready.stepsTotal} done
              </span>
            </h2>
            <ol className="space-y-2">
              {project.steps.map((s, i) => {
                const href = s.lab && !LAB_ENABLED ? undefined : s.lab ? labHref(s.lab, { task: s.text }) : stepHref(s);
                const done = copy.steps.includes(i);
                return (
                  <li key={i} className={cn("flex gap-3 rounded-lg border p-3 text-sm", done ? "border-success/40 bg-success/5" : "border-border")}>
                    <input type="checkbox" checked={done} onChange={() => change((st) => toggleStep(st, copy.copyId, i))} aria-label={`Step ${i + 1} done`} className="mt-1 h-4 w-4 shrink-0" data-testid={`step-${i}`} />
                    <span>
                      <span className="font-semibold">Step {i + 1}. </span>
                      {s.text}
                      {href && (
                        <>
                          {" "}
                          <Link href={href} className="whitespace-nowrap font-medium text-brand hover:underline">
                            {s.linkLabel ?? "Open the lab"} →
                          </Link>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <section aria-labelledby="notes-h" className="space-y-2">
            <h2 id="notes-h" className="text-xl font-semibold tracking-tight">
              Notes
            </h2>
            <textarea
              value={notes}
              onChange={(e) => saveNotes(e.target.value.slice(0, MAX_NOTES))}
              rows={5}
              placeholder="Write what you observed, measured or worked out."
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              aria-label="Project notes"
              data-testid="notes"
            />
            <p className="text-xs text-muted-foreground">{notes.length} of {MAX_NOTES} characters. Notes are private to you.</p>
          </section>

          <section aria-labelledby="out-h" className="grid gap-4 sm:grid-cols-2">
            <Card className="space-y-1 p-5">
              <h2 id="out-h" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Expected output
              </h2>
              <p className="text-sm leading-relaxed" data-testid="expected">
                {project.expected}
              </p>
            </Card>
            <Card className="space-y-1 p-5">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Why it works</h2>
              <p className="text-sm leading-relaxed" data-testid="explanation">
                {project.explanation}
              </p>
            </Card>
          </section>

          <section aria-labelledby="assess-h" className="space-y-3">
            <h2 id="assess-h" className="text-xl font-semibold tracking-tight">
              Final assessment{" "}
              <span className="text-sm font-normal text-muted-foreground" data-testid="assess-count">
                {ready.answered} of {ready.questions} answered · {ready.correct} right
              </span>
            </h2>
            {project.assessment.map((q, i) => {
              const a = copy.answers[q.id];
              return a ? (
                <div key={q.id} className={cn("rounded-xl border p-4 text-sm", a.correct ? "border-success/40 bg-success/5" : "border-danger/40 bg-danger/5")} data-testid={`answered-${q.id}`}>
                  <p className="font-semibold">
                    {i + 1}. {q.prompt}
                  </p>
                  <p className={cn("mt-1 font-semibold", a.correct ? "text-success" : "text-danger")}>{a.correct ? "Correct." : "Not quite."}</p>
                  <p className="mt-1 text-muted-foreground">{q.explanation}</p>
                </div>
              ) : (
                <QuestionCard key={`${copy.copyId}:${q.id}`} q={q} index={i} total={project.assessment.length} sources={sources} onAnswered={(r) => change((s) => answerQuestion(s, copy.copyId, q, r.response))} />
              );
            })}
          </section>

          <section aria-labelledby="finish-h" className="space-y-3 rounded-xl border border-border p-5">
            <h2 id="finish-h" className="text-xl font-semibold tracking-tight">
              Finish
            </h2>
            {copy.thumbnail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={copy.thumbnail} alt={`Screenshot of ${copy.name}`} className="max-h-40 rounded-lg border border-border" data-testid="thumbnail" />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted">
                {copy.thumbnail ? "Replace screenshot" : "Add a screenshot"}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  data-testid="thumbnail-input"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    const url = await makeThumbnail(f).catch(() => null);
                    if (!url) return setMessage("That image could not be used. Try a smaller screenshot.");
                    change((s) => updateCopy(s, copy.copyId, { thumbnail: url }));
                    setMessage(null);
                  }}
                />
              </label>
              {copy.thumbnail && (
                <button type="button" onClick={() => change((s) => updateCopy(s, copy.copyId, { thumbnail: "" }))} className="text-sm text-muted-foreground hover:underline">
                  Remove
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">A screenshot is shrunk to a small thumbnail and kept with your copy. Do not include personal information.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const r = submitCopy(store!, copy.copyId);
                  if (!r.ok) return setMessage(r.reason ?? "Not finished yet.");
                  change(() => r.store);
                  setMessage("Submitted. You can still edit it; editing reopens it.");
                }}
                className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-40"
                disabled={copy.status === "completed"}
                data-testid="submit-project"
              >
                {copy.status === "completed" ? "Submitted" : "Submit completion"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = duplicateCopy(store!, copy.copyId);
                  if (!d) return;
                  change(() => d.store);
                  noteFor.current = undefined;
                  setActive(d.copy.copyId);
                  setMessage("Duplicated. The copy keeps your steps and notes; its assessment starts fresh.");
                }}
                className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium hover:bg-muted"
                data-testid="duplicate-project"
              >
                Duplicate
              </button>
              <button type="button" onClick={share} className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium hover:bg-muted" data-testid="share-project">
                Share summary
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm("Delete this copy? This cannot be undone.")) return;
                  change((s) => deleteCopy(s, copy.copyId));
                  setActive(null);
                }}
                className="rounded-lg border border-danger/40 px-4 py-1.5 text-sm font-medium text-danger hover:bg-danger/5"
                data-testid="delete-project"
              >
                Delete this copy
              </button>
            </div>
            {!ready.ready && copy.status !== "completed" && (
              <p className="text-sm text-muted-foreground" data-testid="not-ready">
                To submit: {ready.missing.join(" and ")}.
              </p>
            )}
            {message && (
              <p className="text-sm text-foreground" role="status" data-testid="workspace-message">
                {message}
              </p>
            )}
          </section>

          {status === "signed-out" && (
            <p className="text-sm text-muted-foreground">
              Your work is saved in this browser.{" "}
              <button type="button" className="font-medium text-brand hover:underline" onClick={() => requireAuth("projects:save", { reason: "Sign in to keep your projects on your account and open them on any device." })}>
                Sign in
              </button>{" "}
              to keep it on your account.
            </p>
          )}
          {signedIn && null}
        </>
      )}
    </div>
  );
}
