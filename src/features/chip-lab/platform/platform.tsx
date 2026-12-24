"use client";

import { createContext, useContext, useMemo, type ComponentType } from "react";
import { useAuth } from "@/components/auth/context";
import { cloudStore } from "./cloud-store";
import type { ProjectStore } from "./project-store";

/**
 * What the shared Chip Lab workspace needs from the application around it. The website's answer is worked out from
 * the signed-in account; the Mac app provides its own with PlatformContext (desktop/web). Shared components ask here
 * instead of checking where they run.
 */
export interface Platform {
  /** Null until someone is signed in (never null in the Mac app). */
  store: ProjectStore | null;
  /** Keeps browser drafts of different people apart. */
  userId: string | null;
  /** The owner as shown in a project's details. */
  owner: string;
  /** Share links, the project page (specifications, reports) and other parts that need the account. */
  cloud: boolean;
  /** The bar above a project page; null for the page's own. */
  Header: ComponentType | null;
  /** Exports a project in the application's own way, instead of the page's dialog. */
  exportProject?: (id: string) => void;
  /** Told when a project is open on the page, and when it is renamed. */
  onProject?: (project: { id: string; name: string }) => void;
}

export const PlatformContext = createContext<Platform | null>(null);

export function usePlatform(): Platform {
  const provided = useContext(PlatformContext);
  const { db, user, profile } = useAuth();
  const userId = user?.id ?? null;
  const web = useMemo<Platform>(
    () => ({
      store: db && userId ? cloudStore(db, userId) : null,
      userId,
      owner: profile?.username ? `You (@${profile.username})` : "You",
      cloud: true,
      Header: null,
    }),
    [db, userId, profile?.username],
  );
  return provided ?? web;
}
