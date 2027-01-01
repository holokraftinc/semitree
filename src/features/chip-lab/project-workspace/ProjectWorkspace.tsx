"use client";

/**
 * The project workspace (Chip Lab design and verification, Phase 5): one page per project with its overview,
 * specifications, design files and documents, results, traceability and exports. Editing HDL with compile and
 * simulate stays in the design editor, which this page links to.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ChipLabHeader } from "@/components/chip-lab/ChipLabWorkspace";
import { ROUTES } from "@/lib/auth/routes";
import { designHref, simulationHref } from "../projects/DesignList";
import { cloudStore } from "../platform/cloud-store";
import { loadProject, filesOf, type ProjectData } from "./project-data";
import { parseConfig, PROJECT_FILE } from "../workspace/project-files";
import { browserSimulator } from "../sim-studio/browser-simulator";
import { useFreshness } from "../results/useFreshness";
import { buildTrace } from "./traceability";
import { OverviewSection } from "./OverviewSection";
import { SpecsSection } from "./SpecsSection";
import { FilesSection } from "./FilesSection";
import { ResultsSection } from "./ResultsSection";
import { TraceSection } from "./TraceSection";
import { ExportsSection } from "./ExportsSection";

/** Only its limits and settings are used here. Nothing runs on this page. */
const SIMULATOR = browserSimulator(() => Promise.reject(new Error("Nothing is simulated on the project page")));

const TABS = [
  ["overview", "Overview"],
  ["specs", "Specifications"],
  ["files", "Design files"],
  ["results", "Results"],
  ["trace", "Traceability"],
  ["exports", "Exports"],
] as const;
type Tab = (typeof TABS)[number][0];

export const projectHref = (id: string, tab?: Tab) => `${ROUTES.chipLabProject}?id=${id}${tab && tab !== "overview" ? `#${tab}` : ""}`;

function tabFromHash(): Tab {
  const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
  return (TABS.find(([k]) => k === h)?.[0] ?? "overview") as Tab;
}

export function ProjectWorkspace() {
  const { db, user, profile } = useAuth();
  const id = useQueryParam("id");
  const [data, setData] = useState<ProjectData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "not_found" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [restoring, setRestoring] = useState(false);

  const reload = useCallback(async () => {
    if (!db || !id) return;
    const r = await loadProject(db, id);
    if (r.ok) {
      setData(r.data);
      setState("ready");
    } else {
      setState(r.reason);
      setError(r.message ?? null);
    }
  }, [db, id]);

  useEffect(() => {
    if (id === null) setState("not_found");
    else void reload();
  }, [id, reload]);
  useEffect(() => {
    setTab(tabFromHash());
    const on = () => setTab(tabFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const files = useMemo(() => (data ? filesOf(data.design) : {}), [data]);
  // The saved project, to say which stored results are still about it.
  const savedProject = useMemo(() => (data ? { files, config: parseConfig(files[PROJECT_FILE]), rowTop: data.design.top_module, language: data.design.language } : null), [data, files]);
  const freshness = useFreshness(data?.runs ?? null, savedProject, data?.design.revision ?? 0, SIMULATOR);
  const trace = useMemo(
    () =>
      data
        ? buildTrace({ specs: data.specs, specVersions: data.specVersions, links: data.links, files: Object.keys(files), runs: data.runs, assertions: data.assertions, coverage: data.coverage, reports: data.reports, versions: data.versions })
        : [],
    [data, files],
  );
  const owner = profile?.username ? `@${profile.username}` : user?.email ?? "you";

  if (state === "loading" || id === undefined)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10 text-sm text-muted-foreground" data-testid="project-loading">
          Opening the project…
        </Container>
      </>
    );
  if (state !== "ready" || !data || !db || !user)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10">
          <Alert variant={state === "error" ? "danger" : "warning"} data-testid="project-missing">
            {state === "error" ? `The project couldn't be loaded (${error ?? "unknown error"}). Check your connection and try again.` : "This project doesn't exist, or it isn't yours."}
          </Alert>
          <ButtonLink href={ROUTES.chipLab} className="mt-4" variant="outline">
            Back to Chip Lab
          </ButtonLink>
        </Container>
      </>
    );

  const trashed = !!data.design.deleted_at;
  return (
    <>
      <ChipLabHeader />
      <Container className="space-y-4 py-6" data-testid="project-workspace" data-project-id={data.design.id}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              <Link href={ROUTES.chipLab} className="hover:underline">
                Chip Lab
              </Link>{" "}
              / Project
            </p>
            <h1 className="truncate text-2xl font-semibold tracking-tight" data-testid="project-title">
              {data.design.name}
            </h1>
          </div>
          {!trashed && (
            <div className="flex flex-wrap gap-2">
              <ButtonLink href={designHref(data.design.id)} data-testid="project-open-editor">
                Open in the editor
              </ButtonLink>
              <ButtonLink href={simulationHref(data.design.id)} variant="outline" data-testid="project-open-simulation">
                Open in Simulation Studio
              </ButtonLink>
            </div>
          )}
        </div>
        {trashed && (
          <Alert variant="warning" data-testid="project-trashed">
            This project is in the trash, so it can&apos;t be changed. Restore it to work on it again, or delete it forever from the Chip Lab home page.
            <Button
              size="sm"
              variant="outline"
              className="ml-3"
              disabled={restoring}
              data-testid="project-restore"
              onClick={async () => {
                setRestoring(true);
                const e = await cloudStore(db, data.design.user_id).trashDesign(data.design.id, false);
                setRestoring(false);
                if (e) setError(e);
                await reload();
              }}
            >
              Restore
            </Button>
          </Alert>
        )}
        <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label="Project sections">
          {TABS.map(([k, label]) => (
            <a
              key={k}
              href={`#${k}`}
              onClick={() => setTab(k)}
              aria-current={tab === k ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === k ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              data-testid={`project-tab-${k}`}
            >
              {label}
              {k === "specs" && data.specs.length ? <Badge className="ml-1.5">{data.specs.length}</Badge> : null}
            </a>
          ))}
        </nav>
        <div data-testid={`project-section-${tab}`}>
          {tab === "overview" && <OverviewSection data={data} freshness={freshness} owner={owner} files={files} />}
          {tab === "specs" && <SpecsSection db={db} userId={user.id} data={data} readOnly={trashed} reload={reload} />}
          {tab === "files" && <FilesSection db={db} userId={user.id} data={data} readOnly={trashed} reload={reload} />}
          {tab === "results" && <ResultsSection db={db} data={data} freshness={freshness} readOnly={trashed} reload={reload} />}
          {tab === "trace" && <TraceSection data={data} trace={trace} />}
          {tab === "exports" && <ExportsSection data={data} trace={trace} owner={owner} files={files} />}
        </div>
      </Container>
    </>
  );
}
