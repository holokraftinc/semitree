"use client";

import Link from "next/link";
import { ROUTES } from "@/lib/auth/routes";
import { cn } from "@/lib/utils/cn";

export const WORKSPACE_TABS = [
  { id: "overview", label: "Overview", href: ROUTES.dashboard },
  { id: "projects", label: "My projects", href: ROUTES.projects },
  { id: "explorations", label: "3D explorations", href: ROUTES.explorations },
  { id: "notes", label: "My notes", href: ROUTES.notes },
  { id: "quizzes", label: "My quizzes", href: ROUTES.quizzes },
  { id: "learning", label: "My learning", href: ROUTES.learning },
  { id: "bookmarks", label: "Bookmarks", href: ROUTES.bookmarks },
] as const;

export type WorkspaceTab = (typeof WORKSPACE_TABS)[number]["id"];

/** The row of links between the student's workspace pages. */
export function WorkspaceNav({ current }: { current: WorkspaceTab }) {
  return (
    <nav aria-label="My workspace" className="flex flex-wrap gap-1.5" data-testid="workspace-nav">
      {WORKSPACE_TABS.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? "page" : undefined}
          className={cn("rounded-full border px-3 py-1 text-sm", t.id === current ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
          data-testid={`workspace-tab-${t.id}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
