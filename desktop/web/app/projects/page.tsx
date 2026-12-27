"use client";

import { useEffect, useState } from "react";
import { NewDesignForm } from "@/components/chip-lab/NewProject";
import { Container } from "@/components/ui/Container";
import { TrashSection } from "@/features/chip-lab/project-workspace/TrashSection";
import { CloudProjects } from "../../components/CloudProjects";
import { Library } from "../../components/Library";
import { useDesktop } from "../../components/Shell";

/** Every project on this Mac, the new-project form and the trash. */
export default function Projects() {
  const { reload, run } = useDesktop();
  const [changes, setChanges] = useState(0);
  const changed = () => {
    setChanges((n) => n + 1);
    reload();
  };
  useEffect(() => {
    if (new URLSearchParams(location.search).has("new")) document.querySelector<HTMLInputElement>("[data-testid=new-design-name]")?.focus();
  }, []);
  return (
    <Container className="space-y-8 py-6">
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="projects-title">
          <h1 id="projects-title" className="mb-3 text-2xl font-bold tracking-tight">
            Projects on this Mac
          </h1>
          <Library start="all" onChanged={() => setChanges((n) => n + 1)} />
        </section>
        <NewDesignForm onImport={() => run("import-zip")} note="Kept on this Mac. Nothing is uploaded unless you turn on Sync for a project." />
      </div>
      <CloudProjects />
      <TrashSection refreshKey={changes} onChanged={changed} />
    </Container>
  );
}
