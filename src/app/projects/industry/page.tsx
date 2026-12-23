import { notFound } from "next/navigation";
import { OPPORTUNITIES_ENABLED } from "@/lib/features";
import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";
import { LABS_AND_PROJECTS_FORWARDS } from "@/lib/removed/labs-and-projects";

// "Projects linked to industry problems" was removed on 2026-12-15 with the Projects section (docs/LABS_AND_PROJECTS_REMOVAL.md).
// This old URL forwards to its replacement; see src/lib/removed/labs-and-projects.ts.
const f = LABS_AND_PROJECTS_FORWARDS["/projects/industry/"];

export const metadata = movedMetadata(f.to, f.title);

export default function Page() {
  // Its replacement, Opportunities, is hidden for now (docs/OPPORTUNITIES_HIDDEN.md).
  if (!OPPORTUNITIES_ENABLED) notFound();
  return <MovedPage to={f.to} message={f.message} />;
}
