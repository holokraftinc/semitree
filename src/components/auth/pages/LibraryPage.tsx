"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SearchInput } from "@/components/ui/SearchInput";
import { chipModelName, JOURNEY } from "@/components/lab/chip/journey";
import {
  LIBRARY_SORTS,
  chipsIn,
  createShare,
  deleteSaved,
  duplicateSaved,
  editSaved,
  filterLibrary,
  levelTitle,
  listLibrary,
  savedHref,
  shareHref,
  sharesOf,
  sortLibrary,
  stopShare,
  thumbnailUrls,
  toItem,
  type LibraryItem,
  type LibrarySort,
  type ShareRow,
} from "@/components/lab/chip/library";
import { ROUTES } from "@/lib/auth/routes";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { useAuth } from "../context";
import { RequireAccount } from "./shared";
import { WorkspaceNav } from "./WorkspaceNav";

export function LibraryPage() {
  return (
    <RequireAccount>
      <Library />
    </RequireAccount>
  );
}

export const when = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

const selectClass = "rounded-md border border-input bg-background px-2 py-2 text-sm text-foreground";

function Library() {
  const { db, user } = useAuth();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState("");
  const [level, setLevel] = useState("");
  const [sort, setSort] = useState<LibrarySort>("recent");

  const load = useCallback(async () => {
    if (!db) return;
    const r = await listLibrary(db);
    if (r.error) {
      setError("Your library couldn't be loaded. Check your connection and refresh the page.");
      return;
    }
    setError(null);
    setItems(r.items);
    setThumbs(await thumbnailUrls(db, r.items.map((i) => i.thumbnail_url ?? "")));
  }, [db]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(
    () => (items ? sortLibrary(filterLibrary(items, { query, modelId: chip || null, journeyLevel: level ? Number(level) : null }), sort) : []),
    [items, query, chip, level, sort],
  );

  const replace = (row: LibraryItem) => setItems((l) => (l ?? []).map((i) => (i.id === row.id ? row : i)));

  return (
    <Container className="space-y-6 py-10" data-testid="library">
      <WorkspaceNav current="explorations" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My chip library</h1>
          <p className="mt-1 text-sm text-muted-foreground">Views you saved in the chip explorer. Open one to carry on exactly where you left off.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={ROUTES.notes} variant="outline" size="sm">
            My notes
          </ButtonLink>
          <ButtonLink href={ROUTES.dashboard} variant="outline" size="sm">
            Dashboard
          </ButtonLink>
          <ButtonLink href="/labs/inside-a-chip/" size="sm">
            Open the chip explorer
          </ButtonLink>
        </div>
      </div>

      {error && <Alert variant="warning">{error}</Alert>}
      {notice && (
        <Alert variant="info" className="flex items-center justify-between gap-3">
          <span role="status">{notice}</span>
          <button type="button" className="text-xs underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </Alert>
      )}

      <div className="flex flex-wrap items-end gap-3" role="search">
        <div className="min-w-[14rem] flex-1">
          <SearchInput id="library-search" label="Search your library" placeholder="Search titles, descriptions and chips" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery("")} data-testid="library-search" />
        </div>
        <label className="text-xs text-muted-foreground">
          <span className="mb-1 block">Chip</span>
          <select className={selectClass} value={chip} onChange={(e) => setChip(e.target.value)} data-testid="library-chip">
            <option value="">All chips</option>
            {chipsIn(items ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">
          <span className="mb-1 block">Level</span>
          <select className={selectClass} value={level} onChange={(e) => setLevel(e.target.value)} data-testid="library-level">
            <option value="">All levels</option>
            {JOURNEY.map((j) => (
              <option key={j.n} value={j.n}>
                {j.n}. {j.title}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">
          <span className="mb-1 block">Sort by</span>
          <select className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)} data-testid="library-sort">
            {LIBRARY_SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!items ? (
        !error && <p className="text-sm text-muted-foreground">Loading your library…</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Nothing saved yet. In the <Link href="/labs/inside-a-chip/" className="text-brand hover:underline">chip explorer</Link>, press Save to keep a view here.
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="library-empty">
          No saved views match. <button type="button" className="text-brand underline" onClick={() => (setQuery(""), setChip(""), setLevel(""))}>Clear the filters</button>
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {shown.length === items.length ? `${items.length} saved ${items.length === 1 ? "view" : "views"}` : `${shown.length} of ${items.length} saved views`}
          </p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="library-list">
            {shown.map((item) => (
              <LibraryCard
                key={item.id}
                db={db!}
                userId={user!.id}
                item={item}
                thumb={item.thumbnail_url ? thumbs[item.thumbnail_url] : undefined}
                onChanged={replace}
                onAdded={async (row) => {
                  setItems((l) => [row, ...(l ?? [])]);
                  if (row.thumbnail_url && db) {
                    const t = await thumbnailUrls(db, [row.thumbnail_url]);
                    setThumbs((x) => ({ ...x, ...t }));
                  }
                  setNotice(`Made a copy: "${row.title}".`);
                }}
                onRemoved={(id, title) => {
                  setItems((l) => (l ?? []).filter((i) => i.id !== id));
                  setNotice(`Deleted "${title}".`);
                }}
                onConflict={() => {
                  setNotice("That view was changed in another tab or device, so nothing was overwritten. The library now shows the latest version.");
                  void load();
                }}
              />
            ))}
          </ul>
        </>
      )}
      <p className="text-xs text-muted-foreground">Descriptions and notes are private. A share link shows only the view, and a description only if you write one for the link.</p>
    </Container>
  );
}

type Panel = null | "edit" | "share" | "delete";

function LibraryCard({
  db,
  userId,
  item,
  thumb,
  onChanged,
  onAdded,
  onRemoved,
  onConflict,
}: {
  db: SemitreeSupabase;
  userId: string;
  item: LibraryItem;
  thumb?: string;
  onChanged: (row: LibraryItem) => void;
  onAdded: (row: LibraryItem) => void;
  onRemoved: (id: string, title: string) => void;
  onConflict: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [shares, setShares] = useState<ShareRow[] | null>(null);
  const [publicDescription, setPublicDescription] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const open = (p: Panel) => {
    setErr(null);
    setPanel(panel === p ? null : p);
    if (p === "edit") {
      setTitle(item.title);
      setDescription(item.description ?? "");
    }
    if (p === "share" && shares === null) void sharesOf(db, item.id).then(setShares);
  };

  const copy = async (slug: string) => {
    const url = shareHref(window.location.origin, slug);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(slug);
    } catch {
      window.prompt("Copy this link", url);
    }
  };

  const level = JOURNEY.find((j) => j.n === item.journeyLevel);
  const small = "text-xs font-medium text-brand hover:underline disabled:opacity-50";

  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card" data-testid="library-card" data-id={item.id}>
      <Link href={savedHref(item.id)} className="block aspect-[16/10] bg-slate-900" aria-label={`Open ${item.title}`} data-testid="card-open-image">
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- a private, signed storage URL; the static export has no image optimiser
          <img src={thumb} alt={`Saved view of the ${chipModelName(item.model_id)}`} className="h-full w-full object-cover" loading="lazy" data-testid="card-thumbnail" />
        ) : (
          <span className="grid h-full place-items-center px-4 text-center text-xs text-slate-400">No picture saved for this view</span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="brand">{chipModelName(item.model_id)}</Badge>
          <Badge variant="neutral">
            Level {item.journeyLevel}
            {level ? ` · ${levelTitle(item.journeyLevel)}` : ""}
          </Badge>
        </div>
        <h2 className="text-base font-semibold leading-snug" data-testid="card-title">
          {item.title}
        </h2>
        {item.description && <p className="line-clamp-3 text-sm text-muted-foreground" data-testid="card-description">{item.description}</p>}
        <p className="mt-auto text-xs text-muted-foreground">Last changed {when(item.updated_at)}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
          <Link href={savedHref(item.id)} className={small} data-testid="card-open">
            Open
          </Link>
          <button type="button" className={small} onClick={() => open("edit")} aria-expanded={panel === "edit"} data-testid="card-edit">
            Rename or edit
          </button>
          <button
            type="button"
            className={small}
            disabled={busy}
            data-testid="card-duplicate"
            onClick={async () => {
              setBusy(true);
              const { data, error } = await duplicateSaved(db, userId, item.id);
              setBusy(false);
              if (error || !data) setErr("Couldn't make a copy. Please try again.");
              else onAdded(toItem(data));
            }}
          >
            Duplicate
          </button>
          <button type="button" className={small} onClick={() => open("share")} aria-expanded={panel === "share"} data-testid="card-share">
            Share
          </button>
          <button type="button" className={cn(small, "text-danger")} onClick={() => open("delete")} aria-expanded={panel === "delete"} data-testid="card-delete">
            Delete
          </button>
        </div>

        {err && (
          <p className="text-xs text-danger" role="alert">
            {err}
          </p>
        )}

        {panel === "edit" && (
          <form
            className="space-y-2 rounded-lg border border-border p-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const r = await editSaved(db, item, { title, description });
              setBusy(false);
              if (r.ok) {
                onChanged(toItem(r.row));
                setPanel(null);
              } else if (r.conflict) onConflict();
              else setErr(r.error);
            }}
            data-testid="card-edit-form"
          >
            <label className="block text-xs text-muted-foreground">
              Title
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground" data-testid="card-edit-title" />
            </label>
            <label className="block text-xs text-muted-foreground">
              Description (private)
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground" data-testid="card-edit-description" />
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy || !title.trim()} data-testid="card-edit-save">
                Save
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setPanel(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {panel === "share" && (
          <div className="space-y-2 rounded-lg border border-border p-3 text-sm" data-testid="card-share-panel">
            <p className="text-xs text-muted-foreground">Anyone with a link can open this view without signing in. Your notes and private description are never shared.</p>
            {shares === null ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : (
              shares.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5">…?share={s.share_slug}</code>
                  <button type="button" className={small} onClick={() => void copy(s.share_slug)} data-testid="card-share-copy">
                    {copied === s.share_slug ? "Link copied" : "Copy link"}
                  </button>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:underline"
                    onClick={async () => {
                      await stopShare(db, s.id);
                      setShares((l) => (l ?? []).filter((x) => x.id !== s.id));
                    }}
                    data-testid="card-share-stop"
                  >
                    Stop sharing
                  </button>
                </div>
              ))
            )}
            <label className="block text-xs text-muted-foreground">
              Public description for a new link (optional)
              <textarea
                value={publicDescription}
                onChange={(e) => setPublicDescription(e.target.value)}
                maxLength={2000}
                rows={2}
                placeholder="Shown to people who open the link"
                className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground"
                data-testid="card-share-description"
              />
            </label>
            <Button
              size="sm"
              disabled={busy}
              data-testid="card-share-create"
              onClick={async () => {
                setBusy(true);
                const { data, error } = await createShare(db, item.id, publicDescription);
                setBusy(false);
                if (error || !data) {
                  setErr("Couldn't create a link. Please try again.");
                  return;
                }
                setShares((l) => [{ id: data.id, share_slug: data.share_slug, description: data.description, revoked_at: null }, ...(l ?? [])]);
                setPublicDescription("");
                await copy(data.share_slug);
              }}
            >
              Create a share link
            </Button>
          </div>
        )}

        {panel === "delete" && (
          <div className="space-y-2 rounded-lg border border-danger/40 p-3 text-sm" data-testid="card-delete-panel">
            <p>Delete &ldquo;{item.title}&rdquo;? Its share links stop working and notes attached to this saved view are deleted too. Notes on the chip or its parts are kept.</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                data-testid="card-delete-confirm"
                onClick={async () => {
                  setBusy(true);
                  const { error } = await deleteSaved(db, item);
                  setBusy(false);
                  if (error) setErr("Couldn't delete it. Please try again.");
                  else onRemoved(item.id, item.title);
                }}
              >
                Delete
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPanel(null)}>
                Keep it
              </Button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}
