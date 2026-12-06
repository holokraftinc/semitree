import { isHiddenHref, LAB_ENABLED } from "@/lib/features";
import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo";
import { TOOLS } from "@/lib/data/tools";
import { LESSONS } from "@/lib/data/lessons";
import { GLOSSARY } from "@/lib/data/glossary";
import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { CATEGORIES as LEARN_CATEGORIES, ALL_QUIZZES, STRUCTURED_LESSONS } from "@/lib/learn/curriculum";
import { SEMI_TOOLS } from "@/lib/data/semi-tools";
import { MFG_PROCESSES } from "@/lib/knowledge/manufacturing";
import { FAB_MODULES } from "@/lib/labs/fabModules";
import { COMPANIES } from "@/lib/industry/companies";
import { SUPPLY_STAGES } from "@/lib/knowledge/supply-chain";
import { RESEARCH_TOPICS } from "@/lib/research/registry";
import { EQUIPMENT_TOPICS } from "@/lib/knowledge/equipment-topics";
import { MATERIAL_TOPICS } from "@/lib/knowledge/material-topics";
import { ARTICLES } from "@/lib/content/articles";
import { NEWSLETTER_ISSUES } from "@/lib/content/newsletter";
import { CMS_TYPES } from "@/lib/wordpress/config";
import { INDIA_STATES } from "@/lib/india/ecosystem";
import { PROBLEMS } from "@/lib/opportunities/opportunities";
import { PROJECTS } from "@/lib/projects/projects";
import { BUILD_PROJECTS } from "@/lib/projects/build-projects";

// Required for `output: "export"` — emit a static sitemap.xml.
export const dynamic = "force-static";

/**
 * Sitemap of all indexable routes. The design-preview route (/tools/preview) is
 * intentionally omitted (it duplicates a real tool and is noindex).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const staticPaths: { path: string; priority: number }[] = [
    { path: "/", priority: 1 },
    { path: "/about", priority: 0.6 },
    { path: "/explore", priority: 0.9 },
    { path: "/semiconductors/learn", priority: 0.9 },
    { path: "/semiconductors/tools", priority: 0.9 },
    { path: "/semiconductors/concepts", priority: 0.8 },
    { path: "/semiconductors/design", priority: 0.8 },
    { path: "/semiconductors/equipment", priority: 0.8 },
    { path: "/semiconductors/materials", priority: 0.8 },
    { path: "/semiconductors/ecosystem", priority: 0.7 },
    { path: "/semiconductors/packaging", priority: 0.8 },
    { path: "/semiconductors/testing", priority: 0.8 },
    { path: "/semiconductors/testing/india", priority: 0.7 },
    { path: "/manufacturing", priority: 0.9 },
    { path: "/supply-chain", priority: 0.9 },
    { path: "/tools", priority: 0.9 },
    { path: "/learn", priority: 0.9 },
    { path: "/learn/microfluidics", priority: 0.8 },
    { path: "/concepts", priority: 0.8 },
    { path: "/industry", priority: 0.8 },
    { path: "/industry/companies", priority: 0.8 },
    { path: "/suppliers", priority: 0.8 },
    { path: "/ecosystem", priority: 0.7 },
    { path: "/industry/map", priority: 0.7 },
    { path: "/industry/map/india", priority: 0.7 },
    { path: "/companies", priority: 0.7 },
    { path: "/india", priority: 0.9 },
    { path: "/opportunities", priority: 0.7 },
    { path: "/opportunities/careers", priority: 0.6 },
    { path: "/opportunities/student", priority: 0.6 },
    { path: "/projects/industry", priority: 0.5 },
    ...(LAB_ENABLED ? [{ path: "/lab", priority: 0.8 }, { path: "/labs/inside-a-chip", priority: 0.8 }, { path: "/lab/electronics", priority: 0.6 }, ...["transistor", "transistor-simulator", "logic-gates", "circuit-builder", "cpu"].map((l) => ({ path: `/labs/${l}`, priority: 0.7 })), { path: "/labs/manufacturing", priority: 0.8 }, ...["wafer", "process", "cross-section", ...FAB_MODULES.map((m) => m.id)].map((l) => ({ path: `/labs/manufacturing/${l}`, priority: 0.6 }))] : []),
    { path: "/projects", priority: 0.7 },
    { path: "/submit", priority: 0.4 },
    { path: "/research", priority: 0.7 },
    { path: "/research/topics", priority: 0.7 },
    { path: "/resources", priority: 0.6 },
    { path: "/directory", priority: 0.6 },
    { path: "/insights", priority: 0.7 },
    ...CMS_TYPES.map((t) => ({ path: `/insights/${t.key}`, priority: 0.5 })),
    { path: "/newsletter", priority: 0.5 },
    { path: "/hub", priority: 0.4 },
    { path: "/events", priority: 0.5 },
    { path: "/events/semicon-india-2026", priority: 0.7 },
  ];

  const dynamicPaths: { path: string; priority: number }[] = [
    ...TOOLS.map((t) => ({ path: `/tools/${t.slug}`, priority: 0.8 })),
    ...LESSONS.map((l) => ({ path: `/learn/${l.slug}`, priority: 0.7 })),
    ...GLOSSARY.map((c) => ({ path: `/concepts/${c.slug}`, priority: 0.6 })),
    ...SEMI_LESSONS.map((l) => ({
      path: `/semiconductors/learn/${l.slug}`,
      priority: 0.7,
    })),
    // Learning platform (src/content/learn).
    ...STRUCTURED_LESSONS.map((l) => ({ path: `/semiconductors/learn/${l.slug}`, priority: 0.7 })),
    ...LEARN_CATEGORIES.map((c) => ({ path: `/semiconductors/learn/category/${c.id}`, priority: 0.7 })),
    { path: "/quizzes", priority: 0.6 },
    ...ALL_QUIZZES.map((q) => ({ path: `/quizzes/${q.id}`, priority: 0.4 })),
    { path: "/semiconductors/glossary", priority: 0.7 },
    ...SEMI_TOOLS.map((t) => ({
      path: `/semiconductors/tools/${t.slug}`,
      priority: 0.8,
    })),
    ...MFG_PROCESSES.map((p) => ({
      path: `/manufacturing/${p.slug}`,
      priority: 0.7,
    })),
    ...COMPANIES.map((c) => ({
      path: `/industry/companies/${c.slug}`,
      priority: 0.6,
    })),
    ...SUPPLY_STAGES.map((s) => ({
      path: `/supply-chain/${s.slug}`,
      priority: 0.7,
    })),
    ...RESEARCH_TOPICS.map((t) => ({
      path: `/research/topics/${t.slug}`,
      priority: 0.6,
    })),
    ...EQUIPMENT_TOPICS.map((t) => ({
      path: `/semiconductors/equipment/${t.slug}`,
      priority: 0.7,
    })),
    ...MATERIAL_TOPICS.map((t) => ({
      path: `/semiconductors/materials/${t.slug}`,
      priority: 0.7,
    })),
    ...ARTICLES.map((a) => ({ path: `/articles/${a.slug}`, priority: 0.7 })),
    ...NEWSLETTER_ISSUES.map((i) => ({ path: `/newsletter/${i.slug}`, priority: 0.5 })),
    ...INDIA_STATES.map((s) => ({ path: `/india/states/${s.slug}`, priority: 0.7 })),
    ...PROBLEMS.map((p) => ({ path: `/opportunities/problems/${p.slug}`, priority: 0.6 })),
    ...PROJECTS.map((p) => ({ path: `/projects/${p.slug}`, priority: 0.6 })),
    ...BUILD_PROJECTS.map((p) => ({ path: `/projects/build/${p.id}`, priority: 0.5 })),
  ];

  // The site is served with `trailingSlash: true`, so canonical URLs (and the
  // pages themselves) end in a slash. Emit matching trailing-slash URLs so no
  // sitemap entry is a redirect or a duplicate of its canonical form.
  const withTrailingSlash = (p: string) =>
    p === "/" || p.endsWith("/") ? p : `${p}/`;

  return [...staticPaths, ...dynamicPaths].filter((p) => !isHiddenHref(p.path)).map(({ path, priority }) => ({
    url: new URL(withTrailingSlash(path), SITE.url).toString(),
    changeFrequency: "monthly",
    priority,
  }));
}
