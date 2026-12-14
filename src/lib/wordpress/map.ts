/**
 * WordPress REST → CmsArticle mapping + small HTML helpers.
 * Keeping this separate means UI components never see raw WP shapes.
 */
import DOMPurify from "dompurify";
import type { CmsType } from "./config";
import type { CmsArticle, CmsTermGroups, WpRawPost } from "./types";

export function decodeHtml(input: string): string {
  if (!input) return "";
  if (typeof document !== "undefined") {
    const el = document.createElement("textarea");
    el.innerHTML = input;
    return el.value;
  }
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

export function stripHtml(input: string): string {
  if (!input) return "";
  return decodeHtml(input.replace(/<[^>]*>/g, "")).trim();
}

/**
 * Sanitizer for `content.rendered` before it is injected with dangerouslySetInnerHTML.
 *
 * Security review 2026-12-14 (docs/SECURITY_REPORT.md, finding M-2): the earlier regex-only sanitizer (kept below,
 * commented out) let through unquoted handlers (`<img src=x onerror=alert(1)>`), `<svg onload>`, `<iframe srcdoc>`
 * and entity-encoded `javascript:` URLs. A compromised CMS editor account could have run script on semitree.in with
 * the visitor's session. In the browser this now uses DOMPurify (allowlist, parses like the browser does). The
 * regex fallback is only for non-browser callers (tests, build scripts) and is stricter than before.
 */
const FORBID_TAGS = ["style", "form", "input", "button", "textarea", "select", "option", "iframe", "frame", "frameset", "object", "embed", "base", "link", "meta"];

export function sanitizeHtml(html: string): string {
  if (!html) return "";
  if (typeof window !== "undefined" && DOMPurify.isSupported) {
    return DOMPurify.sanitize(html, { FORBID_TAGS, FORBID_ATTR: ["style", "srcdoc", "formaction"], ALLOW_DATA_ATTR: false });
  }
  return sanitizeHtmlFallback(html);
}

/** No DOM available: drop dangerous elements, every on* attribute (any quoting) and script-capable URLs. */
export function sanitizeHtmlFallback(html: string): string {
  let out = html;
  // Elements removed with their content, then any stray opening/closing tags of the same kinds.
  out = out.replace(/<(script|style|iframe|object|embed|svg|math|template|noscript|frame|frameset|form|textarea|select|button)\b[\s\S]*?<\/\1\s*>/gi, "");
  out = out.replace(/<\/?(script|style|iframe|object|embed|svg|math|template|noscript|frame|frameset|form|textarea|select|button|input|base|link|meta)\b[^>]*>/gi, "");
  // Event handlers and other risky attributes, quoted or not.
  out = out.replace(/[\s/]+(on[a-z]+|style|srcdoc|formaction)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  // URLs that can run script, also when written with entities or whitespace inside the scheme.
  out = out.replace(/(href|src|xlink:href|action)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (m, attr: string, value: string) => {
    const raw = value.replace(/^["']|["']$/g, "");
    const decoded = decodeHtml(
      raw
        .replace(/&#x([0-9a-f]+);?/gi, (_e, h: string) => String.fromCodePoint(parseInt(h, 16) % 0x110000))
        .replace(/&#(\d+);?/g, (_e, d: string) => String.fromCodePoint(parseInt(d, 10) % 0x110000))
        .replace(/&colon;/gi, ":")
        .replace(/&tab;|&newline;/gi, ""),
    )
      .replace(/[\s\u0000-\u001f]+/g, "")
      .toLowerCase();
    return /^(javascript|vbscript|data):/.test(decoded) ? `${attr}="#"` : m;
  });
  return out.replace(/javascript:/gi, "");
}

// Previous sanitizer (replaced 2026-12-14, see above):
// /**
//  * Defensive sanitizer for `content.rendered`. Content is first-party (authored
//  * by trusted CMS users, and WordPress runs kses on save), but we still strip
//  * scripts, styles, inline event handlers, and javascript: URLs before injecting.
//  */
// export function sanitizeHtml(html: string): string {
//   if (!html) return "";
//   return html
//     .replace(/<script[\s\S]*?<\/script>/gi, "")
//     .replace(/<style[\s\S]*?<\/style>/gi, "")
//     .replace(/ on\w+="[^"]*"/gi, "")
//     .replace(/ on\w+='[^']*'/gi, "")
//     .replace(/javascript:/gi, "");
// }

const TAXONOMY_TO_GROUP: Record<string, keyof CmsTermGroups> = {
  st_domain: "domains",
  st_content_category: "categories",
  st_topic: "topics",
  st_tag: "tags",
  st_difficulty: "difficulty",
};

function extractTerms(raw: WpRawPost): CmsTermGroups {
  const groups: CmsTermGroups = { domains: [], categories: [], topics: [], tags: [], difficulty: [] };
  const embedded = raw._embedded?.["wp:term"];
  if (!embedded) return groups;
  for (const list of embedded) {
    for (const term of list || []) {
      const g = TAXONOMY_TO_GROUP[term.taxonomy];
      if (g) groups[g].push(term.name);
    }
  }
  return groups;
}

function toReadingTime(meta: Record<string, unknown> | undefined): number | null {
  const raw = meta?.st_reading_time;
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function mapPost(type: CmsType, raw: WpRawPost): CmsArticle {
  const seo = raw.st_seo
    ? {
        title: raw.st_seo.title ?? "",
        description: raw.st_seo.description ?? "",
        canonical: raw.st_seo.canonical ?? "",
        ogTitle: raw.st_seo.og_title ?? "",
        ogDescription: raw.st_seo.og_description ?? "",
        socialImage: raw.st_seo.social_image ?? null,
      }
    : null;

  return {
    id: raw.id,
    type,
    slug: raw.slug,
    title: decodeHtml(raw.title?.rendered ?? ""),
    excerpt: stripHtml(raw.excerpt?.rendered ?? ""),
    contentHtml: sanitizeHtml(raw.content?.rendered ?? ""),
    publishedDate: raw.date,
    modifiedDate: raw.modified,
    author: raw.st_author ? { id: raw.st_author.id, name: raw.st_author.name, slug: raw.st_author.slug } : null,
    featuredImage: raw.st_featured_image ? { url: raw.st_featured_image.url, alt: raw.st_featured_image.alt } : null,
    seo,
    terms: extractTerms(raw),
    readingTime: toReadingTime(raw.meta),
    fields: raw.meta ?? {},
  };
}
