"use client";

import { useNewProject } from "@/components/chip-lab/NewProject";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { TemplateBrowser } from "@/features/chip-lab/templates/TemplateBrowser";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { useDesktop } from "../components/Shell";
import { goTo } from "../lib/bridge";

const RECENT = 6;
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** The first screen: what was worked on last, ways to start, and the starter templates. */
export default function Home() {
  const { projects, loadError, run, importArchive } = useDesktop();
  const { openTemplate } = useNewProject(goTo);
  return (
    <Container className="space-y-8 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Home</h1>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => run("new-project")} data-testid="home-new">
            New project
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("open-files")} data-testid="home-open-file">
            Open file…
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("open-folder")} data-testid="home-open-folder">
            Open folder…
          </Button>
          <Button size="sm" variant="outline" onClick={importArchive} data-testid="home-import">
            Import…
          </Button>
        </div>
      </header>
      <section aria-labelledby="recent-title">
        <h2 id="recent-title" className="mb-3 text-lg font-semibold tracking-tight">
          Recent projects
        </h2>
        {loadError && <Alert variant="danger">{loadError}</Alert>}
        {projects === null ? (
          <p className="text-sm text-muted-foreground">Loading your projects…</p>
        ) : projects.length === 0 ? (
          !loadError && (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="recent-empty">
              No projects yet. Make a new one, start from a template below, or drop a folder of Verilog files on this window.
            </p>
          )
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="recent-projects">
            {projects.slice(0, RECENT).map((p) => (
              <li key={p.id}>
                <a href={designHref(p.id)} className="block h-full rounded-xl border border-border bg-card p-4 hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="recent-project">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {HDL_LABEL[p.language] ?? p.language} · version {p.version_number} · changed {when(p.updated_at)}
                  </span>
                  {p.folder && (
                    <span className="mt-1 block truncate text-xs text-muted-foreground" title={p.folder}>
                      {p.single_files ? "File in" : "Folder"} {p.folder}
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      <TemplateBrowser onOpen={openTemplate} />
    </Container>
  );
}
