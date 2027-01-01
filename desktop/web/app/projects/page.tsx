"use client";

import { useEffect, useState } from "react";
import { NewDesignForm } from "@/components/chip-lab/NewProject";
import { Alert } from "@/components/ui/Alert";
import { Container } from "@/components/ui/Container";
import { TrashSection } from "@/features/chip-lab/project-workspace/TrashSection";
import { DesignList } from "@/features/chip-lab/projects/DesignList";
import { CloudProjects } from "../../components/CloudProjects";
import { useDesktop } from "../../components/Shell";

/** Every project on this Mac, the new-project form and the trash. */
export default function Projects() {
  const { projects, loadError, reload, importArchive } = useDesktop();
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
          {loadError && <Alert variant="danger">{loadError}</Alert>}
          {projects === null ? (
            <p className="text-sm text-muted-foreground">Loading your projects…</p>
          ) : projects.length === 0 ? (
            !loadError && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No projects yet. Create your first one with New design.</p>
          ) : (
            <DesignList rows={projects} onChanged={changed} />
          )}
        </section>
        <NewDesignForm onImport={importArchive} note="Kept on this Mac only. Nothing is uploaded." />
      </div>
      <CloudProjects />
      <TrashSection refreshKey={changes} onChanged={changed} />
    </Container>
  );
}
