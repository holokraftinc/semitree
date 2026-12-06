"use client";

import { useEffect, useState } from "react";
import type { BookmarkType } from "@/lib/auth/workspace";
import { cn } from "@/lib/utils/cn";
import { useAuth, usePendingAction } from "./context";

/**
 * A bookmark button for a lab, quiz, project, model part or industry page (lessons have their own in
 * LessonTools). Visitors can press it: they are asked to sign in and the bookmark is made afterwards.
 * Renders nothing while accounts are switched off.
 */
export function BookmarkToggle({ type, id, title, noun, className, compact = false }: { type: BookmarkType; id: string; title: string; noun: string; className?: string; compact?: boolean }) {
  const { status, db, requireAuth, notify } = useAuth();
  const [bid, setBid] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const action = `bookmark:${type}:${id}`;

  useEffect(() => {
    setBid(undefined);
    if (status !== "signed-in" || !db) {
      setBid(null);
      return;
    }
    void db
      .from("bookmarks")
      .select("id")
      .eq("resource_type", type)
      .eq("resource_id", id)
      .maybeSingle()
      .then(({ data }) => setBid(data?.id ?? null));
  }, [status, db, type, id]);

  const add = async () => {
    if (!db) return;
    setBusy(true);
    let { data, error } = await db.from("bookmarks").insert({ resource_type: type, resource_id: id }).select("id").single();
    if (error?.code === "23505") ({ data, error } = await db.from("bookmarks").select("id").eq("resource_type", type).eq("resource_id", id).single());
    setBusy(false);
    if (error || !data) notify("The bookmark couldn't be saved. Please try again.");
    else {
      setBid(data.id);
      notify(`Bookmarked "${title}". Find it on your dashboard.`);
    }
  };
  usePendingAction(action, add);

  if (status === "disabled") return null;
  const on = !!bid;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={busy || bid === undefined}
      onClick={async () => {
        if (!requireAuth(action, { reason: `Sign in to bookmark this ${noun} and find it again on any device.` })) return;
        if (!db) return;
        if (on) {
          setBusy(true);
          await db.from("bookmarks").delete().eq("id", bid!);
          setBusy(false);
          setBid(null);
        } else await add();
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        compact ? "px-2 py-1 text-xs" : "px-3 py-1.5 text-sm",
        on ? "border-brand bg-brand/10 text-brand" : "border-border hover:bg-muted",
        className,
      )}
      data-testid={`bookmark-${type}`}
    >
      <span aria-hidden="true">{on ? "★" : "☆"}</span>
      {on ? "Bookmarked" : `Bookmark this ${noun}`}
    </button>
  );
}
