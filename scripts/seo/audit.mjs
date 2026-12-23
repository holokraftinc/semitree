#!/usr/bin/env node
/**
 * Technical SEO audit of the static export in out/ (run after `npm run build`).
 *
 *   node scripts/seo/audit.mjs [--out out] [--json report.json]
 *
 * Reads every exported HTML page, robots.txt and sitemap.xml and checks what
 * Google will see: titles, descriptions, canonicals, robots directives, Open
 * Graph / Twitter tags, H1s, image alt text, JSON-LD validity, internal links,
 * sitemap validity and that private areas are noindex and absent from the
 * sitemap. Exits 1 if any error is found. No network, no dependencies.
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const OUT = path.resolve(arg("--out", "out"));
const JSON_OUT = arg("--json", null);
const ORIGIN = "https://semitree.in";

/** Areas that must never be indexed (keep in step with src/lib/seo-routes.ts). */
const PRIVATE_PREFIXES = ["/account/", "/dashboard/", "/profile/", "/unsubscribe/", "/chip-lab/design/", "/chip-lab/project/", "/chip-lab/shared/", "/chip-lab/sign-in/", "/chip-lab/licences/"];
/** Retired sections: noindex forwarding pages (src/lib/features.ts RETIRED_PREFIXES). */
const RETIRED_PREFIXES = ["/india/", "/industry/", "/companies/", "/suppliers/", "/ecosystem/", "/events/", "/semiconductors/testing/india/"];
const startsWithAny = (p, list) => list.some((x) => p === x || p.startsWith(x));

const errors = [];
const warnings = [];
const err = (page, msg) => errors.push(`${page}: ${msg}`);
const warn = (page, msg) => warnings.push(`${page}: ${msg}`);

function walk(dir) {
  const files = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "_next" || e.name === "three" || e.name === "files") continue;
      files.push(...walk(p));
    } else if (e.name.endsWith(".html")) files.push(p);
  }
  return files;
}

const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#39;/g, "'");
const metaContent = (html, attr, name) => {
  const re = new RegExp(`<meta[^>]*${attr}="${name}"[^>]*>`, "i");
  const tag = html.match(re)?.[0];
  return tag ? decode(tag.match(/content="([^"]*)"/i)?.[1] ?? "") : null;
};

function routeOf(file) {
  const rel = "/" + path.relative(OUT, file).split(path.sep).join("/");
  if (rel.endsWith("/index.html")) return rel.slice(0, -"index.html".length);
  return rel; // e.g. /404.html
}

function fileForUrlPath(p) {
  const clean = decodeURIComponent(p.split("#")[0].split("?")[0]);
  const candidates = clean.endsWith("/")
    ? [path.join(OUT, clean, "index.html")]
    : [path.join(OUT, clean), path.join(OUT, clean, "index.html"), path.join(OUT, clean + ".html")];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null;
}

// ---------------------------------------------------------------- pages
const pages = [];
for (const file of walk(OUT)) {
  const route = routeOf(file);
  const html = fs.readFileSync(file, "utf8");
  const head = html.split("</head>")[0];
  const robots = (metaContent(head, "name", "robots") ?? "").toLowerCase();
  const is404 = route === "/404.html" || route === "/404/" || /<title>[^<]*(not found|404)/i.test(head) || html.includes('"NEXT_HTTP_ERROR_FALLBACK;404"');
  const body = html.split("<body")[1] ?? "";
  // Count H1s in server-rendered markup only (strip scripts first).
  const visible = body.replace(/<script[\s\S]*?<\/script>/gi, "");
  const h1 = (visible.match(/<h1[\s>]/gi) ?? []).length;
  const imgs = visible.match(/<img\b[^>]*>/gi) ?? [];
  const imgsNoAlt = imgs.filter((t) => !/\balt=/i.test(t)).length;
  const jsonLd = [];
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      jsonLd.push(JSON.parse(m[1]));
    } catch (e) {
      err(route, `invalid JSON-LD (${e.message})`);
    }
  }
  const ldTypes = [];
  const collect = (n) => {
    if (Array.isArray(n)) return n.forEach(collect);
    if (n && typeof n === "object") {
      if (n["@type"]) ldTypes.push(n["@type"]);
      if (n["@graph"]) collect(n["@graph"]);
    }
  };
  jsonLd.forEach(collect);
  const links = [...visible.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    href: decode(m[1]),
    text: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    aria: /aria-label="/.test(m[0]),
  }));
  pages.push({
    route,
    file,
    is404,
    noindex: robots.includes("noindex"),
    robots,
    title: decode(head.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim(),
    description: metaContent(head, "name", "description"),
    canonical: head.match(/<link[^>]*rel="canonical"[^>]*href="([^"]*)"/i)?.[1] ?? null,
    ogTitle: metaContent(head, "property", "og:title"),
    ogDescription: metaContent(head, "property", "og:description"),
    ogImage: metaContent(head, "property", "og:image"),
    ogUrl: metaContent(head, "property", "og:url"),
    twitterCard: metaContent(head, "name", "twitter:card"),
    h1,
    imgs: imgs.length,
    imgsNoAlt,
    ldTypes,
    links,
    redirectPage: /http-equiv="refresh"/i.test(head),
  });
}

const byRoute = new Map(pages.map((p) => [p.route, p]));

// ---------------------------------------------------------------- robots.txt
const robotsTxt = fs.existsSync(path.join(OUT, "robots.txt")) ? fs.readFileSync(path.join(OUT, "robots.txt"), "utf8") : null;
if (!robotsTxt) err("/robots.txt", "missing");
else {
  if (!robotsTxt.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) err("/robots.txt", "does not declare the sitemap");
  const disallows = [...robotsTxt.matchAll(/^Disallow:\s*(\S*)/gim)].map((m) => m[1]);
  for (const d of disallows) {
    if (d === "/" ) err("/robots.txt", "Disallow: / blocks the whole site");
    if (/^\/_next/.test(d) || /\.(css|js)$/.test(d)) err("/robots.txt", `Disallow ${d} blocks rendering resources`);
  }
  // A noindex page must stay crawlable so Google can read the noindex.
  for (const p of pages) {
    if (p.noindex && disallows.some((d) => d && p.route.startsWith(d))) warn(p.route, "noindex page is also disallowed in robots.txt (Google can't see the noindex)");
  }
}

// ---------------------------------------------------------------- sitemap.xml
const sitemapPath = path.join(OUT, "sitemap.xml");
const sitemapUrls = [];
if (!fs.existsSync(sitemapPath)) err("/sitemap.xml", "missing");
else {
  const xml = fs.readFileSync(sitemapPath, "utf8");
  if (!xml.startsWith("<?xml")) err("/sitemap.xml", "missing XML declaration");
  if (!xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')) err("/sitemap.xml", "missing sitemap namespace");
  const opens = (xml.match(/<url>/g) ?? []).length;
  const closes = (xml.match(/<\/url>/g) ?? []).length;
  if (opens !== closes) err("/sitemap.xml", "unbalanced <url> elements");
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = m[1].match(/<loc>([^<]*)<\/loc>/)?.[1];
    const lastmod = m[1].match(/<lastmod>([^<]*)<\/lastmod>/)?.[1] ?? null;
    if (!loc) {
      err("/sitemap.xml", "url without <loc>");
      continue;
    }
    sitemapUrls.push({ loc, lastmod });
  }
  if (sitemapUrls.length > 50000) err("/sitemap.xml", "more than 50,000 URLs: split into a sitemap index");
  if (Buffer.byteLength(xml) > 50 * 1024 * 1024) err("/sitemap.xml", "larger than 50 MB");
  const seen = new Set();
  for (const { loc, lastmod } of sitemapUrls) {
    if (seen.has(loc)) err("/sitemap.xml", `duplicate ${loc}`);
    seen.add(loc);
    if (!loc.startsWith(ORIGIN + "/")) err("/sitemap.xml", `${loc} is not on ${ORIGIN}`);
    if (/[?#]/.test(loc)) err("/sitemap.xml", `${loc} has a query or fragment`);
    if (!loc.endsWith("/")) err("/sitemap.xml", `${loc} lacks the trailing slash`);
    if (lastmod && Number.isNaN(Date.parse(lastmod))) err("/sitemap.xml", `${loc} has an invalid lastmod`);
    if (lastmod && Date.parse(lastmod) > Date.now() + 86400000) err("/sitemap.xml", `${loc} has a future lastmod`);
    const route = loc.slice(ORIGIN.length);
    const page = byRoute.get(route);
    if (!page) err("/sitemap.xml", `${loc} has no exported page`);
    else {
      if (page.is404) err("/sitemap.xml", `${loc} renders the 404 page`);
      if (page.noindex) err("/sitemap.xml", `${loc} is noindex`);
      if (page.canonical && page.canonical !== loc) err("/sitemap.xml", `${loc} canonical points elsewhere (${page.canonical})`);
    }
    if (startsWithAny(route, PRIVATE_PREFIXES)) err("/sitemap.xml", `${loc} is a private area`);
    if (startsWithAny(route, RETIRED_PREFIXES)) err("/sitemap.xml", `${loc} is a retired section`);
  }
}
const inSitemap = new Set(sitemapUrls.map((u) => u.loc.slice(ORIGIN.length)));

// ---------------------------------------------------------------- per page
// Alias pages: crawlable, but their canonical names another page (e.g.
// /semiconductors/learn/quiz/* → /quizzes/*). Google folds them into the target.
const isAlias = (p) => p.canonical && p.canonical !== ORIGIN + p.route;
const aliases = pages.filter((p) => !p.is404 && !p.noindex && isAlias(p));
for (const a of aliases) {
  const target = byRoute.get(a.canonical.slice(ORIGIN.length));
  if (!a.canonical.startsWith(ORIGIN + "/")) err(a.route, `canonical not on ${ORIGIN}: ${a.canonical}`);
  else if (!target) err(a.route, `canonical target ${a.canonical} does not exist`);
  else if (target.noindex || target.is404) err(a.route, `canonical target ${a.canonical} is not indexable`);
  else if (!inSitemap.has(target.route)) err(a.route, `canonical target ${a.canonical} is not in the sitemap`);
  if (/\/account\/|sign-in/.test(a.canonical)) err(a.route, "canonical points at a login page");
}
const indexable = pages.filter((p) => !p.is404 && !p.noindex && !isAlias(p));
for (const p of pages) {
  if (p.is404) continue;
  if (startsWithAny(p.route, PRIVATE_PREFIXES) && !p.noindex) err(p.route, "private area is indexable");
  if (startsWithAny(p.route, RETIRED_PREFIXES) && !p.noindex) err(p.route, "retired section is indexable");
}
for (const p of indexable) {
  const r = p.route;
  if (!p.title) err(r, "missing <title>");
  else if (p.title.length > 70) warn(r, `title is ${p.title.length} chars (may be truncated): ${p.title}`);
  if (!p.description) err(r, "missing meta description");
  else if (p.description.length < 50) warn(r, `description is short (${p.description.length} chars)`);
  else if (p.description.length > 170) warn(r, `description is ${p.description.length} chars (may be truncated)`);
  if (!p.canonical) err(r, "missing canonical");
  else {
    if (!p.canonical.startsWith(ORIGIN + "/")) err(r, `canonical not on ${ORIGIN}: ${p.canonical}`);
    const expected = ORIGIN + r;
    if (p.canonical !== expected) err(r, `canonical ${p.canonical} is not this page (${expected})`);
  }
  if (!p.ogTitle) err(r, "missing og:title");
  if (!p.ogDescription) err(r, "missing og:description");
  if (!p.ogImage) err(r, "missing og:image");
  if (p.ogUrl && p.canonical && p.ogUrl !== p.canonical) err(r, `og:url ${p.ogUrl} differs from canonical`);
  if (!p.twitterCard) err(r, "missing twitter:card");
  if (p.h1 === 0) err(r, "no <h1> in the server-rendered HTML");
  if (p.h1 > 1) warn(r, `${p.h1} <h1> elements`);
  if (p.imgsNoAlt) err(r, `${p.imgsNoAlt} <img> without alt`);
  const crumbs = p.ldTypes.filter((t) => t === "BreadcrumbList").length;
  if (crumbs > 1) err(r, `${crumbs} BreadcrumbList nodes (expected at most one)`);
  for (const t of ["WebSite", "Organization"]) if (r !== "/" && p.ldTypes.includes(t)) warn(r, `${t} structured data outside the homepage`);
  if (!inSitemap.has(r)) warn(r, "indexable but not in the sitemap");
  const generic = p.links.filter((l) => /^(click here|here|read more|more|link)$/i.test(l.text) && !l.aria);
  if (generic.length) warn(r, `${generic.length} link(s) with generic text`);
}

// Duplicate titles / descriptions across indexable pages.
const dupes = (key) => {
  const map = new Map();
  for (const p of indexable) {
    const v = p[key];
    if (!v) continue;
    map.set(v, [...(map.get(v) ?? []), p.route]);
  }
  return [...map.entries()].filter(([, rs]) => rs.length > 1);
};
for (const [t, rs] of dupes("title")) err(rs.join(", "), `duplicate title "${t}"`);
for (const [d, rs] of dupes("description")) err(rs.join(", "), `duplicate description "${d.slice(0, 60)}…"`);

// Broken internal links (from every exported page, indexable or not).
const broken = new Map();
for (const p of pages) {
  for (const { href } of p.links) {
    let target = null;
    if (href.startsWith(ORIGIN)) target = href.slice(ORIGIN.length) || "/";
    else if (href.startsWith("/") && !href.startsWith("//")) target = href;
    if (!target) continue;
    const pathOnly = target.split("#")[0].split("?")[0] || "/";
    if (!fileForUrlPath(pathOnly)) broken.set(pathOnly, [...(broken.get(pathOnly) ?? []), p.route]);
  }
}
for (const [target, from] of broken) err(from.slice(0, 3).join(", ") + (from.length > 3 ? ` (+${from.length - 3})` : ""), `broken internal link ${target}`);

// Internal links without trailing slash (each one costs Google a redirect hop on Pages).
const noSlash = new Set();
for (const p of indexable)
  for (const { href } of p.links) {
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    const pathOnly = href.split("#")[0].split("?")[0];
    if (pathOnly && !pathOnly.endsWith("/") && !path.extname(pathOnly)) noSlash.add(pathOnly);
  }
if (noSlash.size) warn("(site)", `${noSlash.size} internal link target(s) without a trailing slash, e.g. ${[...noSlash].slice(0, 5).join(", ")}`);

// ---------------------------------------------------------------- report
const typeCounts = {};
for (const p of indexable) for (const t of p.ldTypes.flat()) typeCounts[t] = (typeCounts[t] ?? 0) + 1;
const summary = {
  exportedPages: pages.length,
  indexablePages: indexable.length,
  aliasPages: aliases.length,
  noindexPages: pages.filter((p) => !p.is404 && p.noindex).length,
  notFoundPages: pages.filter((p) => p.is404).length,
  sitemapUrls: sitemapUrls.length,
  sitemapUrlsWithLastmod: sitemapUrls.filter((u) => u.lastmod).length,
  structuredDataTypes: typeCounts,
  errors: errors.length,
  warnings: warnings.length,
};
if (JSON_OUT)
  fs.writeFileSync(
    JSON_OUT,
    JSON.stringify(
      {
        summary,
        errors,
        warnings,
        pages: pages.map(({ links, file, ...p }) => ({ ...p, links: links.length })),
      },
      null,
      2,
    ),
  );
console.log(JSON.stringify(summary, null, 2));
const show = (label, list) => {
  if (!list.length) return;
  console.log(`\n${label} (${list.length})`);
  for (const l of list.slice(0, 200)) console.log("  " + l);
  if (list.length > 200) console.log(`  … ${list.length - 200} more`);
};
show("ERRORS", errors);
show("WARNINGS", warnings);
process.exit(errors.length ? 1 : 0);
