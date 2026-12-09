import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo";
import { sitemapRoutes } from "@/lib/seo-sitemap/routes";
import { lastModifiedFromGit } from "@/lib/seo-sitemap/lastmod";

// Required for `output: "export"`: emit a static /sitemap.xml at build time.
export const dynamic = "force-static";

/**
 * https://semitree.in/sitemap.xml: every public page meant for Google's index
 * (the list and its rules live in src/lib/seo-sitemap/routes.ts).
 *
 * lastmod is a real date: an article's own updated date, or else the last git
 * commit that touched the page's source files. Without git history it is left
 * out rather than guessed. changefreq is not emitted (Google ignores it).
 *
 * One file holds up to 50,000 URLs; Semitree has a few hundred. The unit test
 * (routes.test.ts) fails at 45,000 so there is time to split into a sitemap
 * index (Next's generateSitemaps) before the limit is reached.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapRoutes().map((r) => {
    const lastModified = r.contentDate ?? lastModifiedFromGit(r.sources);
    return {
      url: new URL(r.path, SITE.url).toString(),
      ...(lastModified ? { lastModified } : {}),
      priority: r.priority,
    };
  });
}
