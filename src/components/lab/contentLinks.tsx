"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ContentLinks } from "@/lib/learn/labContent";

const EMPTY: ContentLinks = { lessons: {}, glossary: {} };
const Ctx = createContext<ContentLinks>(EMPTY);

/** Lesson and glossary links for the components of the models on this page (see contentLinksFor). */
export function ContentLinksProvider({ links, children }: { links: ContentLinks; children: ReactNode }) {
  return <Ctx.Provider value={links}>{children}</Ctx.Provider>;
}

export function useContentLinks(): ContentLinks {
  return useContext(Ctx);
}
