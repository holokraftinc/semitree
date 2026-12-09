/**
 * SEO helpers: site config, per-page metadata, and JSON-LD structured data.
 *
 * The canonical base URL is env-driven via NEXT_PUBLIC_SITE_URL (the deploy
 * workflow sets it to https://semitree.in). It falls back to the production
 * domain so canonicals, the sitemap and robots.txt are correct even if the
 * env var is ever missing — never a placeholder or a temporary host.
 */
import type { Metadata } from "next";

export const SITE = {
  name: "Semitree",
  url: process.env.NEXT_PUBLIC_SITE_URL || "https://semitree.in",
  description:
    "Learn semiconductors from the fundamentals to chip design. Explore interactive 3D semiconductor labs, understand transistors and chip manufacturing, and build hands-on projects with Semitree.",
} as const;

/** Homepage title (the root layout's default title; other pages use "<page> | Semitree"). */
export const HOME_TITLE = "Semitree | Learn Semiconductors Through Interactive 3D Labs and Projects";

/** Separator for the "<page> | Semitree" title template, shared by every layout. */
export const TITLE_TEMPLATE = "%s | Semitree";

export function absoluteUrl(path: string): string {
  return new URL(path, SITE.url).toString();
}

/**
 * Default social-share (Open Graph / Twitter) image — a committed, Semitree-
 * branded PNG served at a real .png URL so link previews (LinkedIn, X, Slack)
 * always show an image with the correct content type on static hosting.
 */
export const OG_IMAGE_PATH = "/og/semitree-learn-semiconductors-3d-labs.png";
export const OG_IMAGE = {
  url: absoluteUrl(OG_IMAGE_PATH),
  width: 1200,
  height: 630,
  alt: "Semitree: learn semiconductors through interactive 3D labs and projects",
  type: "image/png",
} as const;

/** Robots directive for pages that must stay out of search results but may be crawled. */
export const NOINDEX: Metadata["robots"] = { index: false, follow: false, googleBot: { index: false, follow: false } };

/**
 * The canonical form of a site path: the site is exported with
 * `trailingSlash: true`, so every page lives at a URL ending in "/". Query
 * strings and fragments never belong in a canonical.
 */
export function canonicalPath(path: string): string {
  const p = path.split("#")[0].split("?")[0] || "/";
  if (p === "/" || p.endsWith("/") || /\.[a-z0-9]+$/i.test(p)) return p;
  return `${p}/`;
}

/**
 * Build per-page metadata with canonical + Open Graph + Twitter. `title` is the
 * page part only; the layout template adds " | Semitree". Social titles get
 * the full form so shares read well out of context.
 */
export function pageMeta({
  title,
  description,
  path,
  noindex = false,
}: {
  title: string;
  description: string;
  path: string;
  /** Keep this page out of search results (it stays crawlable so Google can read the noindex). */
  noindex?: boolean;
}): Metadata {
  const url = canonicalPath(path);
  const socialTitle = title.endsWith(SITE.name) ? title : `${title} | ${SITE.name}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    ...(noindex ? { robots: NOINDEX } : {}),
    openGraph: {
      type: "website",
      siteName: SITE.name,
      locale: "en_US",
      url,
      title: socialTitle,
      description,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title: socialTitle, description, images: [OG_IMAGE.url] },
  };
}

/* --------------------------- JSON-LD structured data -------------------- */

type LdNode = Record<string, unknown>;

/** Wrap one or more schema.org nodes in a single @graph document. */
export function jsonLdGraph(nodes: LdNode[]): LdNode {
  return { "@context": "https://schema.org", "@graph": nodes };
}

/**
 * BreadcrumbList. Every crumb but the last needs a path; the last one (the
 * current page) may leave it out, as Google allows.
 */
export function breadcrumbLd(items: { name: string; path?: string }[]): LdNode {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      ...(item.path ? { item: absoluteUrl(canonicalPath(item.path)) } : {}),
    })),
  };
}

/** Publisher/provider reference used by content nodes (a full node, so each page stands alone). */
export function publisherRef(): LdNode {
  return { "@type": "Organization", name: SITE.name, url: SITE.url };
}

/** Stable @id anchors so the WebSite and Organization nodes link to each other. */
export const ORG_ID = `${SITE.url}#organization`;
export const WEBSITE_ID = `${SITE.url}#website`;

export function webSiteLd(): LdNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: SITE.name,
    url: SITE.url,
    description: SITE.description,
    inLanguage: "en",
    publisher: { "@id": ORG_ID },
  };
}

/**
 * Organization node. `logo` and `sameAs` are added only when real values exist
 * (a resolvable logo image and official profile URLs) — never fabricated, since
 * Google requires them to be real. Wire them in once a logo asset and the
 * official social links are available.
 */
export function organizationLd(): LdNode {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE.name,
    url: SITE.url,
    // public/semitree-logo.png: the site icon (src/app/icon.svg) rendered at 512 px.
    logo: absoluteUrl("/semitree-logo.png"),
    description: SITE.description,
  };
}

/**
 * Event structured data — factual event information only. No offers, ticket
 * prices, or event status are asserted, and Semitree is never listed as the
 * organizer (organizer comes from the official event source; sameAs points to
 * the official event site).
 */
export function eventLd(e: {
  name: string;
  startDate: string;
  endDate: string;
  /** Semitree event page path (canonical page for this coverage). */
  path: string;
  description?: string;
  locationName: string;
  addressLocality: string;
  addressCountry: string; // ISO country code, e.g. "IN"
  sameAs?: string[];
  organizers?: { name: string; url?: string }[];
}): LdNode {
  return {
    "@type": "Event",
    name: e.name,
    startDate: e.startDate,
    endDate: e.endDate,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: {
      "@type": "Place",
      name: e.locationName,
      address: {
        "@type": "PostalAddress",
        addressLocality: e.addressLocality,
        addressCountry: e.addressCountry,
      },
    },
    url: absoluteUrl(e.path),
    ...(e.description ? { description: e.description } : {}),
    ...(e.sameAs && e.sameAs.length ? { sameAs: e.sameAs } : {}),
    ...(e.organizers && e.organizers.length
      ? {
          organizer: e.organizers.map((o) => ({
            "@type": "Organization",
            name: o.name,
            ...(o.url ? { url: o.url } : {}),
          })),
        }
      : {}),
  };
}

export function softwareApplicationLd(tool: {
  name: string;
  description: string;
  path: string;
}): LdNode {
  return {
    "@type": "SoftwareApplication",
    name: tool.name,
    description: tool.description,
    url: absoluteUrl(tool.path),
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Web browser",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    isAccessibleForFree: true,
  };
}

export function definedTermLd(concept: {
  name: string;
  description: string;
  path: string;
  /** The term set this belongs to (defaults to the concepts glossary). */
  setPath?: string;
}): LdNode {
  return {
    "@type": "DefinedTerm",
    name: concept.name,
    description: concept.description,
    url: absoluteUrl(concept.path),
    inDefinedTermSet: absoluteUrl(concept.setPath ?? "/concepts"),
  };
}

export function learningResourceLd(lesson: {
  name: string;
  description: string;
  path: string;
  /** Numeric level (rendered "Level n") or a label such as "Beginner". */
  level?: number | string;
  /** schema.org learningResourceType, e.g. "lesson", "quiz", "interactive simulation", "project". */
  type?: string;
  /** Topics the resource teaches (visible on the page). */
  teaches?: string[];
}): LdNode {
  const level = lesson.level === undefined ? undefined : typeof lesson.level === "number" ? `Level ${lesson.level}` : lesson.level;
  return {
    "@type": "LearningResource",
    name: lesson.name,
    description: lesson.description,
    url: absoluteUrl(canonicalPath(lesson.path)),
    learningResourceType: lesson.type ?? "lesson",
    ...(level ? { educationalLevel: level } : {}),
    ...(lesson.teaches && lesson.teaches.length ? { teaches: lesson.teaches } : {}),
    inLanguage: "en",
    isAccessibleForFree: true,
    publisher: publisherRef(),
  };
}

/**
 * Course node for a learning path: an ordered, self-paced set of free lessons
 * that Semitree provides. Only name, description, provider and the lessons it
 * is made of are stated; no dates, prices, instructors, ratings or durations.
 */
export function courseLd(course: { name: string; description: string; path: string; lessons: { name: string; path: string }[] }): LdNode {
  return {
    "@type": "Course",
    name: course.name,
    description: course.description,
    url: absoluteUrl(canonicalPath(course.path)),
    provider: publisherRef(),
    inLanguage: "en",
    isAccessibleForFree: true,
    hasPart: course.lessons.map((l) => ({ "@type": "LearningResource", name: l.name, url: absoluteUrl(canonicalPath(l.path)) })),
  };
}

/** An ordered list of links (hub pages: lab list, quiz list, project list). */
export function itemListLd(name: string, items: { name: string; path: string }[]): LdNode {
  return {
    "@type": "ItemList",
    name,
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, url: absoluteUrl(canonicalPath(it.path)) })),
  };
}

/** Per-page metadata for an article (OpenGraph type "article" + timestamps). */
export function articleMeta({
  title,
  description,
  path,
  publishedTime,
  modifiedTime,
  authors,
  tags,
}: {
  title: string;
  description: string;
  path: string;
  publishedTime?: string;
  modifiedTime?: string;
  authors?: string[];
  tags?: string[];
}): Metadata {
  const url = canonicalPath(path);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      siteName: SITE.name,
      locale: "en_US",
      url,
      title,
      description,
      publishedTime,
      modifiedTime,
      authors,
      tags,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE.url] },
  };
}

export function articleLd(article: {
  headline: string;
  description: string;
  path: string;
  datePublished: string;
  dateModified?: string;
  authorName: string;
  section?: string;
  keywords?: string[];
}): LdNode {
  return {
    "@type": "BlogPosting",
    headline: article.headline,
    description: article.description,
    mainEntityOfPage: absoluteUrl(article.path),
    url: absoluteUrl(article.path),
    datePublished: article.datePublished,
    dateModified: article.dateModified ?? article.datePublished,
    author: { "@type": "Organization", name: article.authorName, url: SITE.url },
    publisher: { "@type": "Organization", name: SITE.name, url: SITE.url },
    ...(article.section ? { articleSection: article.section } : {}),
    ...(article.keywords ? { keywords: article.keywords.join(", ") } : {}),
    isAccessibleForFree: true,
  };
}
