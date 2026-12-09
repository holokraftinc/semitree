import { getSemiTool } from "@/lib/data/semi-tools";
import { JsonLd } from "./JsonLd";
import { jsonLdGraph, softwareApplicationLd } from "@/lib/seo";

/** BreadcrumbList + SoftwareApplication structured data for a semiconductor tool. */
export function SemiToolSeo({ slug }: { slug: string }) {
  const tool = getSemiTool(slug);
  if (!tool) return null;
  const path = `/semiconductors/tools/${slug}`;
  return (
    <JsonLd
      data={jsonLdGraph([
        softwareApplicationLd({
          name: tool.name,
          description: tool.summary,
          path,
        }),
      ])}
    />
  );
}
