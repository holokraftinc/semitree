"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Container } from "@/components/ui/Container";
import { useProjects } from "@/components/projects/useProjects";
import { deleteCopy, duplicateCopy, updateCopy, type ProjectCopy } from "@/lib/projects/progress";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

const when = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function ProjectsPage({ data }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Projects data={data} />
    </RequireAccount>
  );
}

export const copyHref = (base: string, copyId: string) => `${base}?copy=${encodeURIComponent(copyId)}`;

function Projects({ data }: { data: WorkspaceData }) {
  const { store, change, sync } = useProjects();
  const { notify } = useAuth();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const copies = useMemo(() => (store ? [...store.copies].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : null), [store]);
  const doing = copies?.filter((c) => c.status !== "completed") ?? [];
  const done = copies?.filter((c) => c.status === "completed") ?? [];

  const share = async (c: ProjectCopy) => {
    const info = data.projects[c.projectId];
    const url = `${window.location.origin}${info?.href ?? "/projects/build/"}`;
    try {
      await navigator.clipboard.writeText(url);
      notify("Link to the project copied. Your own progress stays private; whoever opens it starts their own copy.");
    } catch {
      window.prompt("Copy this link:", url);
    }
  };

  const row = (c: ProjectCopy) => {
    const info = data.projects[c.projectId];
    const base = info?.href ?? `/projects/build/${c.projectId}/`;
    const total = info?.steps ?? 0;
    const pct = total ? Math.round((c.steps.length / total) * 100) : 0;
    return (
      <li key={c.copyId} className="rounded-xl border border-border bg-card p-4 shadow-card" data-testid="project-row">
        <div className="flex flex-wrap items-center gap-2">
          {renaming === c.copyId ? (
            <form
              className="flex min-w-0 flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                change((s) => updateCopy(s, c.copyId, { name }));
                setRenaming(null);
              }}
            >
              <input aria-label="Project name" autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 text-sm" data-testid="project-rename-input" />
              <button className="text-sm font-medium text-brand hover:underline" data-testid="project-rename-save">Save</button>
              <button type="button" className="text-sm text-muted-foreground hover:underline" onClick={() => setRenaming(null)}>Cancel</button>
            </form>
          ) : (
            <h3 className="min-w-0 flex-1 truncate font-semibold" data-testid="project-name">{c.name}</h3>
          )}
          <Badge variant={c.status === "completed" ? "brand" : "neutral"} data-testid="project-status">{c.status === "completed" ? "Completed" : "In progress"}</Badge>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {info?.title ?? c.projectId}
          {info ? ` · ${info.level}` : ""} · Updated {when(c.updatedAt)}
        </p>
        <div className="mt-2" aria-label={`${c.steps.length} of ${total} steps done`}>
          <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${c.status === "completed" ? 100 : pct}%` }} /></div>
          <p className="mt-1 text-xs text-muted-foreground">{c.steps.length} of {total} steps</p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <Link href={copyHref(base, c.copyId)} className="font-medium text-brand hover:underline" data-testid="project-open">{c.status === "completed" ? "Open" : "Continue"}</Link>
          <button type="button" className="hover:underline" onClick={() => { setName(c.name); setRenaming(c.copyId); }} data-testid="project-rename">Rename</button>
          <button type="button" className="hover:underline" onClick={() => change((s) => duplicateCopy(s, c.copyId)?.store ?? s)} data-testid="project-duplicate">Duplicate</button>
          <button type="button" className="hover:underline" onClick={() => void share(c)} data-testid="project-share">Share</button>
          {confirm === c.copyId ? (
            <span className="flex items-center gap-2">
              <span className="text-danger">Delete this project?</span>
              <button type="button" className="font-medium text-danger hover:underline" onClick={() => { change((s) => deleteCopy(s, c.copyId)); setConfirm(null); }} data-testid="project-delete-yes">Delete</button>
              <button type="button" className="text-muted-foreground hover:underline" onClick={() => setConfirm(null)}>Keep</button>
            </span>
          ) : (
            <button type="button" className="text-danger hover:underline" onClick={() => setConfirm(c.copyId)} data-testid="project-delete">Delete</button>
          )}
        </div>
      </li>
    );
  };

  return (
    <Container className="space-y-6 py-10" data-testid="projects-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My projects</h1>
        <p className="mt-1 text-sm text-muted-foreground">Everything you have started. Continue opens the project with your steps, notes and answers as you left them.</p>
      </div>
      <WorkspaceNav current="projects" />
      {sync === "error" && <Alert variant="warning">Your projects are kept in this browser, but they couldn&apos;t be synced to your account just now.</Alert>}
      {!copies ? (
        <p className="text-sm text-muted-foreground">Loading your projects…</p>
      ) : copies.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No projects yet. <Link href="/projects/build/" className="text-brand hover:underline">Pick a project</Link> and it will appear here.
        </div>
      ) : (
        <>
          <section aria-label="Projects in progress" className="space-y-3">
            <h2 className="text-lg font-semibold">In progress ({doing.length})</h2>
            {doing.length ? <ul className="grid gap-4 md:grid-cols-2" data-testid="projects-doing">{doing.map(row)}</ul> : <p className="text-sm text-muted-foreground">Nothing in progress.</p>}
          </section>
          <section aria-label="Completed projects" className="space-y-3">
            <h2 className="text-lg font-semibold">Completed ({done.length})</h2>
            {done.length ? <ul className="grid gap-4 md:grid-cols-2" data-testid="projects-done">{done.map(row)}</ul> : <p className="text-sm text-muted-foreground">Submit a finished project and it moves here.</p>}
          </section>
        </>
      )}
    </Container>
  );
}
