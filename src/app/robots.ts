import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo";

// Required for `output: "export"`: emit a static robots.txt.
export const dynamic = "force-static";

/**
 * https://semitree.in/robots.txt
 *
 * Everything public is crawlable, including /_next/ CSS, JS and images that
 * Google needs to render pages. Private areas (account, dashboard, profile,
 * previews, retired sections) are NOT disallowed on purpose: each of those
 * pages carries a noindex robots meta tag, and Google has to be able to crawl
 * a page to see its noindex. Real protection is the sign-in, not robots.txt.
 *
 * Only non-page data files are disallowed.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // The client-side search index is a JSON data file, not a page.
        disallow: ["/search-index.json"],
      },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
