import { listModels } from "@/three/models/registry";
import { getGlossaryEntry, glossaryHref, resolveLesson } from "./curriculum";

/**
 * Links from 3D model components to the learning platform. Built on the
 * server (it reads all lesson content) and handed to lab pages as a small
 * map, so the lessons themselves never enter the 3D bundle.
 */
export interface ContentLink {
  title: string;
  href: string;
  summary?: string;
}

export interface ContentLinks {
  lessons: Record<string, ContentLink>;
  glossary: Record<string, ContentLink>;
}

/** Every lesson and glossary link used by the given models (all models if omitted). */
export function contentLinksFor(modelIds?: string[]): ContentLinks {
  const out: ContentLinks = { lessons: {}, glossary: {} };
  const want = modelIds ? new Set(modelIds) : null;
  for (const def of listModels()) {
    if (want && !want.has(def.id)) continue;
    for (const c of def.components) {
      for (const ref of c.content?.lessons ?? []) {
        const l = resolveLesson(ref);
        if (l) out.lessons[ref] = { title: l.title, href: l.href, summary: l.summary };
      }
      for (const id of c.content?.glossary ?? []) {
        const g = getGlossaryEntry(id);
        if (g) out.glossary[id] = { title: g.term, href: glossaryHref(id) };
      }
    }
  }
  return out;
}
