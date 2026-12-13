import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";

// The Microfluidics concepts glossary that lived here was removed on 2026-12-13
// (docs/MICROFLUIDICS_REMOVAL.md). /concepts was linked as the site glossary,
// so it forwards to the semiconductor glossary; the old /concepts/<term> URLs
// return 404.
export const metadata = movedMetadata("/semiconductors/glossary/", "Glossary");

export default function Page() {
  return <MovedPage to="/semiconductors/glossary/" message="The glossary has moved." />;
}
