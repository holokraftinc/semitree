"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SearchInput } from "@/components/ui/SearchInput";
import { Markdown } from "@/components/notes/Markdown";
import { NoteEditor, formatWhen } from "@/components/notes/NoteEditor";
import { chipHref, chipModelName } from "@/components/lab/chip/journey";
import { savedHref } from "@/components/lab/chip/library";
import { ROUTES } from "@/lib/auth/routes";
import { deleteNote, listNotes } from "@/lib/notes/notesApi";
import { NOTE_VIEWS, SCOPE_LABEL, groupNotes, noteHeading, noteScope, viewNotes, type NoteRow, type NoteView } from "@/lib/notes/notes";
import { getModel } from "@/three/models/registry";
import { cn } from "@/lib/utils/cn";
import { useAuth } from "../context";
import type { LessonIndex } from "./DashboardPage";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

export function NotesPage({ lessons }: { lessons: LessonIndex }) {
  return (
    <RequireAccount>
      <Notes lessons={lessons} />
    </RequireAccount>
  );
}

const partName = (modelId: string | null, id: string | null) => (id ? getModel(modelId ?? "")?.definition.components.find((c) => c.id === id)?.name ?? id : "");

/** A lesson ref ("learn:<slug>" from the explorer may be a "semi:" lesson), to a title and link. */
function lessonOf(lessons: LessonIndex, ref: string | null) {
  if (!ref) return null;
  const slug = ref.split(":")[1] ?? ref;
  return lessons[ref] ?? lessons[`semi:${slug}`] ?? lessons[`learn:${slug}`] ?? { title: slug.replace(/-/g, " "), href: `/semiconductors/learn/${slug}/` };
}

function Notes({ lessons }: { lessons: LessonIndex }) {
  const { db } = useAuth();
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<NoteView>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [attach, setAttach] = useState("");

  const load = useCallback(async () => {
    if (!db) return;
    const r = await listNotes(db);
    if (r.error) setError("Your notes couldn't be loaded. Check your connection and refresh the page.");
    else {
      setError(null);
      setNotes(r.notes);
    }
  }, [db]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (NOTE_VIEWS.some((x) => x.id === v)) setView(v as NoteView);
  }, []);

  const shown = useMemo(() => (notes ? viewNotes(notes, view, query) : []), [notes, view, query]);
  const groups = useMemo(() => groupNotes(shown, view), [shown, view]);

  const groupTitle = (key: string, sample: NoteRow) => {
    if (view === "chip") return key === "saved-view" ? "Saved views" : chipModelName(key);
    if (view === "component") return `${partName(sample.model_id, sample.component_id)} · ${chipModelName(sample.model_id)}`;
    if (view === "module") return lessonOf(lessons, key)?.title ?? key;
    return "";
  };

  const where = (n: NoteRow) => {
    const s = noteScope(n);
    if (n.learning_module_id) {
      const l = lessonOf(lessons, n.learning_module_id)!;
      return { label: `${n.learning_module_id.startsWith("project:") ? "Project" : "Lesson"}: ${l.title}`, href: `${l.href}#my-notes`, open: "Open the lesson" };
    }
    if (s === "component") return { label: `${partName(n.model_id, n.component_id)} · ${chipModelName(n.model_id)}`, href: chipHref({ modelId: n.model_id!, levelId: n.level_id, componentId: n.component_id }), open: "Show this part in 3D" };
    if (s === "chip") return { label: `Whole chip · ${chipModelName(n.model_id)}`, href: chipHref({ modelId: n.model_id!, levelId: n.level_id }), open: "Open in 3D" };
    return { label: SCOPE_LABEL.exploration, href: savedHref(n.exploration_id!), open: "Open the saved view" };
  };

  const card = (n: NoteRow) =>
    editing === n.id && db ? (
      <li key={n.id}>
        <NoteEditor
          db={db}
          note={n}
          target={{}}
          contextLabel={where(n).label}
          autoFocus
          onSaved={(row) => setNotes((l) => (l ?? []).map((x) => (x.id === row.id ? row : x)))}
          onClose={() => setEditing(null)}
          onDelete={async (id) => {
            await deleteNote(db, id);
            setNotes((l) => (l ?? []).filter((x) => x.id !== id));
            setEditing(null);
          }}
        />
      </li>
    ) : (
      <li key={n.id} className="rounded-xl border border-border bg-card p-4 shadow-card" data-testid="notes-card">
        <div className="flex flex-wrap items-start gap-2">
          <h3 className="min-w-0 flex-1 font-semibold">
            {n.is_pinned && (
              <span className="mr-1.5 text-amber-500" aria-label="Pinned" title="Pinned">
                ●
              </span>
            )}
            {noteHeading(n)}
          </h3>
          <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => setEditing(n.id)} data-testid="notes-card-edit">
            Edit
          </button>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="neutral">{SCOPE_LABEL[n.learning_module_id ? "lesson" : noteScope(n)]}</Badge>
          <span>{where(n).label}</span>
        </p>
        <div className="mt-2 line-clamp-6">
          <Markdown source={n.content} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>Created {formatWhen(n.created_at)}</span>
          {n.updated_at !== n.created_at && <span>Edited {formatWhen(n.updated_at)}</span>}
          <Link href={where(n).href} className="ml-auto font-medium text-brand hover:underline" data-testid="notes-card-open">
            {where(n).open} →
          </Link>
        </div>
      </li>
    );

  return (
    <Container className="space-y-6 py-10" data-testid="notes-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My notes</h1>
          <p className="mt-1 text-sm text-muted-foreground">Notes from the 3D explorer and from lessons. Only you can see them.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={ROUTES.library} variant="outline" size="sm">
            My chip library
          </ButtonLink>
          <ButtonLink href={ROUTES.dashboard} variant="outline" size="sm">
            Dashboard
          </ButtonLink>
        </div>
      </div>
      <WorkspaceNav current="notes" />
      {error && <Alert variant="warning">{error}</Alert>}
      <div>
        {!creating ? (
          <button type="button" className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" onClick={() => setCreating(true)} data-testid="note-new">
            + New note
          </button>
        ) : (
          <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card" data-testid="note-new-form">
            <label className="block text-sm font-medium">
              Attach it to
              <select value={attach} onChange={(e) => setAttach(e.target.value)} className="mt-1 block w-full max-w-md rounded-md border border-input bg-background px-2 py-2 text-sm" data-testid="note-new-target">
                <option value="">Choose a project or a lesson…</option>
                <optgroup label="Projects">
                  {Object.entries(lessons).filter(([k]) => k.startsWith("project:")).map(([k, v]) => <option key={k} value={k}>{v.title}</option>)}
                </optgroup>
                <optgroup label="Lessons">
                  {Object.entries(lessons).filter(([k]) => k.startsWith("semi:") || k.startsWith("learn:")).map(([k, v]) => <option key={k} value={k}>{v.title}</option>)}
                </optgroup>
              </select>
            </label>
            <p className="text-xs text-muted-foreground">To attach a note to a part of a chip, open the part in the <Link href="/labs/inside-a-chip/" className="text-brand hover:underline">chip explorer</Link> and press Notes.</p>
            {attach && db && (
              <NoteEditor
                key={attach}
                db={db}
                target={{ learning_module_id: attach }}
                draftKey={`new:${attach}`}
                autoFocus
                contextLabel={lessonOf(lessons, attach)?.title}
                onSaved={(row) => setNotes((l) => [row, ...(l ?? []).filter((x) => x.id !== row.id)])}
                onClose={() => { setCreating(false); setAttach(""); }}
              />
            )}
            {!attach && <button type="button" className="text-sm text-muted-foreground hover:underline" onClick={() => setCreating(false)}>Cancel</button>}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Show notes">
          {NOTE_VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn("rounded-full border px-3 py-1 text-sm", view === v.id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
              data-testid={`notes-view-${v.id}`}
            >
              {v.label}
            </button>
          ))}
        </div>
        <div className="min-w-[14rem] flex-1">
          <SearchInput id="notes-search" label="Search notes" placeholder="Search your notes" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery("")} data-testid="notes-page-search" />
        </div>
      </div>
      {!notes ? (
        !error && <p className="text-sm text-muted-foreground">Loading your notes…</p>
      ) : notes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No notes yet. Open <Link href="/labs/inside-a-chip/" className="text-brand hover:underline">the chip explorer</Link> and press Notes, or write one at the end of any lesson.
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{query ? "No notes match your search." : view === "recent" ? "No notes changed in the last 7 days." : "No notes here yet."}</p>
      ) : groups ? (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.key} aria-label={groupTitle(g.key, g.notes[0])} data-testid="notes-group">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {groupTitle(g.key, g.notes[0])} <span className="font-normal">({g.notes.length})</span>
              </h2>
              <ul className="grid gap-4 md:grid-cols-2">{g.notes.map(card)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2" data-testid="notes-page-list">
          {shown.map(card)}
        </ul>
      )}
    </Container>
  );
}
