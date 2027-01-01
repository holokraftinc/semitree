"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink, buttonClasses } from "@/components/ui/Button";
import { ROUTES } from "@/lib/auth/routes";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { usePlatform } from "../platform/platform";
import type { DesignListRow } from "./DesignRepository";
import { ConfirmDialog, RenameDialog } from "./DesignDialogs";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export const designHref = (id: string) => `${ROUTES.chipLabDesign}?id=${id}`;
/** The same project, with Simulation Studio open. */
export const simulationHref = (id: string) => `${designHref(id)}&studio=sim`;
export const projectPageHref = (id: string) => `${ROUTES.chipLabProject}?id=${id}`;

/**
 * The learner's saved designs with Open, Project, Rename, Duplicate and Delete (to the trash). Used on the Chip Lab home page and in the
 * design page's Open dialog (`compact`). Every action is checked by the database; the list only shows its answer.
 */
export function DesignList({
  rows,
  onChanged,
  compact = false,
  currentId,
  search = rows.length > 5,
  about,
  actions,
}: {
  rows: DesignListRow[];
  /** Called after a change, with the id of a new design (duplicate) if there is one. */
  onChanged: (newId?: string) => void;
  compact?: boolean;
  currentId?: string;
  /** Whether the list has its own search field. */
  search?: boolean;
  /** What the application adds to a row, and its own actions there. */
  about?: (row: DesignListRow) => ReactNode;
  actions?: (row: DesignListRow) => ReactNode;
}) {
  // In the Open dialog the page is already a design page, so links load the page afresh (the id is read once).
  const NameLink = compact ? "a" : Link;
  const { store, cloud } = usePlatform();
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<DesignListRow | null>(null);
  const [deleting, setDeleting] = useState<DesignListRow | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const duplicate = async (r: DesignListRow) => {
    if (!store) return;
    setBusyId(r.id);
    setMsg(null);
    const { data, error } = await store.duplicateDesign(r.id);
    setBusyId(null);
    if (error || !data) return setMsg({ ok: false, text: error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The design couldn't be duplicated. Please try again." });
    setMsg({ ok: true, text: `Made "Copy of ${r.name}".` });
    onChanged(data as string);
  };

  return (
    <div className="space-y-3">
      {search && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a design"
          aria-label="Find a design"
          data-testid="designs-search"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}
      {msg && (
        <Alert variant={msg.ok ? "success" : "danger"} data-testid="designs-message">
          {msg.text}
        </Alert>
      )}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card" data-testid="designs-list">
        {shown.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="design-row" data-design-id={r.id}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <NameLink href={designHref(r.id)} className="truncate font-medium hover:underline" data-testid="design-row-name">
                  {r.name}
                </NameLink>
                {r.id === currentId && <Badge>Open now</Badge>}
              </div>
              {!compact && r.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{r.description}</p>}
              <p className="text-xs text-muted-foreground">
                {HDL_LABEL[r.language] ?? r.language} · version {r.version_number}
                {r.origin === "browser-import" ? " · imported from this browser" : r.origin === "shared-copy" ? " · copied from a shared link" : ""} · changed {when(r.updated_at)}
              </p>
              {about?.(r)}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {compact ? (
                <a href={designHref(r.id)} className={buttonClasses("outline", "sm")} data-testid="design-open">
                  Open
                </a>
              ) : (
                <ButtonLink href={designHref(r.id)} variant="outline" size="sm" data-testid="design-open">
                  Open
                </ButtonLink>
              )}
              {!compact && (
                <>
                  {r.kind !== "logic-circuit" && r.language !== "vhdl" && (
                    <ButtonLink href={simulationHref(r.id)} variant="ghost" size="sm" data-testid="design-simulation" title="Open in Simulation Studio">
                      Simulate
                    </ButtonLink>
                  )}
                  {cloud && (
                    <ButtonLink href={projectPageHref(r.id)} variant="ghost" size="sm" data-testid="design-project">
                      Project
                    </ButtonLink>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setRenaming(r)} data-testid="design-rename">
                    Rename
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busyId === r.id} onClick={() => void duplicate(r)} data-testid="design-duplicate">
                    {busyId === r.id ? "Duplicating…" : "Duplicate"}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(r)} data-testid="design-delete">
                    Delete
                  </Button>
                  {actions?.(r)}
                </>
              )}
            </div>
          </li>
        ))}
        {shown.length === 0 && <li className="p-4 text-sm text-muted-foreground">No design matches &ldquo;{query}&rdquo;.</li>}
      </ul>

      <RenameDialog
        open={!!renaming}
        name={renaming?.name ?? ""}
        description={renaming?.description ?? ""}
        onClose={() => setRenaming(null)}
        onRename={async (name, description) => {
          if (!store || !renaming) return "Not signed in.";
          const res = await store.renameDesign(renaming.id, name, description, renaming.name);
          if (res.status !== "saved") return res.status === "error" && /^It was renamed/.test(res.message) ? res.message : "The design couldn't be renamed. Please try again.";
          setRenaming(null);
          setMsg({ ok: true, text: `Renamed to "${name}".` });
          onChanged();
          return null;
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        title="Move this design to the trash?"
        body={
          <>
            &ldquo;{deleting?.name}&rdquo; goes to the trash with everything in it ({cloud ? "files, versions, specifications, results" : "files, versions, results"}). {cloud && "Its share links stop working while it is there. "}You can restore it from the trash, or delete it forever there. {cloud ? "A linked GitHub repository is never changed." : "A folder you opened from this Mac is never deleted."}
          </>
        }
        confirmLabel="Move to trash"
        danger
        testId="delete-dialog"
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!store || !deleting) return;
          const error = await store.trashDesign(deleting.id, true);
          setDeleting(null);
          setMsg(error ? { ok: false, text: "The design couldn't be moved to the trash. Please try again." } : { ok: true, text: "Moved to the trash. You can restore it from the trash below." });
          onChanged();
        }}
      />
    </div>
  );
}
