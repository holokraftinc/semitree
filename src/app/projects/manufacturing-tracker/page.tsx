import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";
import { LABS_AND_PROJECTS_FORWARDS } from "@/lib/removed/labs-and-projects";

// The Manufacturing Tracker research project was removed on 2026-12-15 with the Projects section (docs/LABS_AND_PROJECTS_REMOVAL.md).
// This old URL forwards to its replacement; see src/lib/removed/labs-and-projects.ts.
const f = LABS_AND_PROJECTS_FORWARDS["/projects/manufacturing-tracker/"];

export const metadata = movedMetadata(f.to, f.title);

export default function Page() {
  return <MovedPage to={f.to} message={f.message} />;
}
