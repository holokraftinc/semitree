"use client";

import { useNewProject } from "@/components/chip-lab/NewProject";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { TemplateBrowser } from "@/features/chip-lab/templates/TemplateBrowser";
import { Library, RecentFiles } from "../components/Library";
import { useDesktop } from "../components/Shell";
import { goTo } from "../lib/bridge";

/** The first screen: what was worked on last, ways to start, and the starter templates. */
export default function Home() {
  const { run } = useDesktop();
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
            Open folder in place…
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("import-folder")} data-testid="home-import">
            Import folder…
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("import-zip")} data-testid="home-import-zip">
            Import ZIP…
          </Button>
          <Button size="sm" variant="outline" onClick={() => run("clone")} data-testid="home-clone">
            Clone…
          </Button>
        </div>
      </header>
      <section aria-labelledby="library-title">
        <h2 id="library-title" className="sr-only">
          Projects
        </h2>
        <Library />
      </section>
      <RecentFiles />
      <TemplateBrowser onOpen={openTemplate} />
    </Container>
  );
}
