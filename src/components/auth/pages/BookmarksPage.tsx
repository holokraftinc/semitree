"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import { chipModelName } from "@/components/lab/chip/journey";
import { getModel } from "@/three/models/registry";
import type { WorkspaceData } from "@/lib/auth/lessonIndex";
import { BOOKMARK_KINDS, resolveBookmark } from "@/lib/auth/workspace";
import { cn } from "@/lib/utils/cn";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

interface Row {
  id: string;
  resource_type: string;
  resource_id: string;
  created_at: string;
}

export function BookmarksPage({ data }: { data: WorkspaceData }) {
  return (
    <RequireAccount>
      <Bookmarks data={data} />
    </RequireAccount>
  );
}

// Bookmarks of a chip part were made in the 3D chip explorer, removed on 2026-12-15: they keep their name, without a link.
const component = (m: string, c: string) => ({
  title: `${getModel(m)?.definition.components.find((x) => x.id === c)?.name ?? c} · ${chipModelName(m)}`,
});

function Bookmarks({ data }: { data: WorkspaceData }) {
  const { db } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState<string>("all");

  useEffect(() => {
    if (!db) return;
    void db
      .from("bookmarks")
      .select("id, resource_type, resource_id, created_at")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(({ data: d, error: e }) => {
        if (e) setError(true);
        setRows((d ?? []) as Row[]);
      });
  }, [db]);

  const items = useMemo(() => (rows ?? []).map((r) => ({ ...r, ...resolveBookmark(r.resource_type, r.resource_id, { lessons: data.lessons, component }) })), [rows, data.lessons]);
  const shown = filter === "all" ? items : items.filter((i) => i.resource_type === filter);
  const kinds = BOOKMARK_KINDS.filter((k) => items.some((i) => i.resource_type === k.type));

  const remove = async (id: string) => {
    if (!db) return;
    await db.from("bookmarks").delete().eq("id", id);
    setRows((r) => (r ?? []).filter((x) => x.id !== id));
  };

  return (
    <Container className="space-y-6 py-10" data-testid="bookmarks-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Bookmarks</h1>
        <p className="mt-1 text-sm text-muted-foreground">Lessons, quizzes and pages you saved. Only you can see them.</p>
      </div>
      <WorkspaceNav current="bookmarks" />
      {error && <Alert variant="warning">Your bookmarks couldn&apos;t be loaded. Refresh the page to try again.</Alert>}
      {rows && rows.length === 0 && (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing bookmarked yet. Use the ☆ Bookmark button on a lesson, quiz or reference page.</div>
      )}
      {rows && rows.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Kind">
            {[{ type: "all", plural: `All (${items.length})` }, ...kinds.map((k) => ({ type: k.type as string, plural: `${k.plural} (${items.filter((i) => i.resource_type === k.type).length})` }))].map((k) => (
              <button key={k.type} type="button" role="tab" aria-selected={filter === k.type} onClick={() => setFilter(k.type)} className={cn("rounded-full border px-3 py-1 text-sm", filter === k.type ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")} data-testid={`bookmark-filter-${k.type}`}>
                {k.plural}
              </button>
            ))}
          </div>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card shadow-card" data-testid="bookmark-list">
            {shown.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-3 text-sm" data-testid="bookmark-row">
                <span className="w-28 shrink-0 text-xs text-muted-foreground">{BOOKMARK_KINDS.find((k) => k.type === b.resource_type)?.label ?? b.resource_type}</span>
                {b.href ? <Link href={b.href} className="min-w-0 flex-1 truncate font-medium text-brand hover:underline">{b.title}</Link> : <span className="min-w-0 flex-1 truncate">{b.title}</span>}
                <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => void remove(b.id)} aria-label={`Remove bookmark ${b.title}`}>Remove</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Container>
  );
}
