"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NewDialogImport } from "./NewDialogImport";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { finishBeforeClose, sendWorkspaceCommand, setFileSaver } from "@/features/chip-lab/platform/device";
import { PlatformContext, type Platform } from "@/features/chip-lab/platform/platform";
import { designHref, simulationHref } from "@/features/chip-lab/projects/DesignList";
import { ROUTES } from "@/lib/auth/routes";
import { cn } from "@/lib/utils/cn";
import { STATE_LABEL, callAccount, type AccountStatus } from "../lib/account";
import { call, goTo, messageOf, onAppEvent, type AppEvent, type Opened } from "../lib/bridge";
import { localStore, type LocalRow } from "../lib/local-store";

type Notice = { variant: "success" | "warning" | "danger" | "info"; text: string } | null;

interface Desktop {
  /** Projects, last opened first. Null while they load. */
  projects: LocalRow[] | null;
  loadError: string | null;
  reload: () => void;
  run: (e: AppEvent) => void;
  importArchive: () => void;
  /** Null until the app has answered. */
  account: AccountStatus | null;
  refreshAccount: () => void;
}
const DesktopContext = createContext<Desktop | null>(null);
export function useDesktop(): Desktop {
  const d = useContext(DesktopContext);
  if (!d) throw new Error("Used outside the app's frame");
  return d;
}

const NoHeader = () => null;
const SKIPPED = "semitree.desktop.skipped";
const RAIL = "semitree.desktop.rail";

const openProjectId = () => (location.pathname.startsWith(ROUTES.chipLabDesign) ? new URLSearchParams(location.search).get("id") : null);

/** Things changed last come first, whether they were opened or edited. */
const lastUsed = (r: LocalRow) => (r.opened_at && r.opened_at > r.updated_at ? r.opened_at : r.updated_at);

const ICON = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  projects: "M3 6h7l2 2h9v11H3z",
  rtl: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  sim: "M2 16h4V8h5v8h5V8h6",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.5 3.5-6 8-6s8 2.5 8 6",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M6 14.5v5",
};

function Item({ icon, label, href, onClick, active, disabled, narrow, title, testId }: { icon: keyof typeof ICON; label: string; href?: string; onClick?: () => void; active?: boolean; disabled?: boolean; narrow: boolean; title?: string; testId: string }) {
  const body = (
    <>
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={ICON[icon]} />
      </svg>
      <span className={cn("truncate", narrow && "sr-only")}>{label}</span>
    </>
  );
  const cls = cn(
    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-brand/10 font-medium text-brand" : "text-foreground hover:bg-muted",
    disabled && "pointer-events-none opacity-50",
    narrow && "justify-center",
  );
  const tip = title ?? (narrow ? label : undefined);
  return href ? (
    <a href={href} className={cls} aria-current={active ? "page" : undefined} title={tip} data-testid={testId}>
      {body}
    </a>
  ) : (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-current={active ? "page" : undefined} title={tip} data-testid={testId}>
      {body}
    </button>
  );
}

/** The app's frame around every page: navigation, the platform the shared Chip Lab code runs on, and the menu's commands. */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const inDesign = path.startsWith(ROUTES.chipLabDesign);
  const [projects, setProjects] = useState<LocalRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [archive, setArchive] = useState<File[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [narrow, setNarrow] = useState(inDesign);
  const [studio, setStudio] = useState<"rtl" | "sim">("rtl");
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const busyRef = useRef(false);

  const refreshAccount = useCallback(() => {
    void callAccount<AccountStatus>("account_status").then(({ data }) => {
      if (!data) return;
      setAccount(data);
      if (data.note) setNotice({ variant: "warning", text: data.note });
    });
  }, []);

  const reload = useCallback(() => {
    void localStore.listDesigns().then(({ data, error }) => {
      setLoadError(error?.message ?? null);
      setProjects([...(data ?? [])].sort((a, b) => lastUsed(b).localeCompare(lastUsed(a))));
    });
  }, []);

  useEffect(() => {
    setFileSaver((name, blob) => {
      void blob
        .arrayBuffer()
        .then((b) => call<boolean>("save_file", new Uint8Array(b), { headers: { name: encodeURIComponent(name) } }))
        .then((saved) => saved && setNotice({ variant: "success", text: `Saved ${name}.` }))
        .catch((e) => setNotice({ variant: "danger", text: messageOf(e) }));
    });
    reload();
    refreshAccount();
    window.addEventListener("focus", reload);
    const choice = localStorage.getItem(RAIL);
    if (choice) setNarrow(choice === "narrow");
    const skipped = sessionStorage.getItem(SKIPPED);
    if (skipped) {
      sessionStorage.removeItem(SKIPPED);
      setNotice({ variant: "warning", text: skipped });
    }
    if (!openProjectId()) void call("project_open", { open: false }).catch(() => {});
    setReady(true);
    return () => window.removeEventListener("focus", reload);
  }, [reload, refreshAccount]);

  // The studio is kept in the address by the workspace, without a page load.
  useEffect(() => {
    if (!inDesign) return;
    const read = () => setStudio(new URLSearchParams(location.search).get("studio") === "sim" ? "sim" : "rtl");
    read();
    const every = setInterval(read, 500);
    return () => clearInterval(every);
  }, [inDesign]);

  const latest = useMemo(() => projects?.find((r) => r.language !== "vhdl") ?? null, [projects]);

  const open = useCallback(async (command: "open_files" | "open_folder" | "open_dropped") => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const o = await call<Opened>(command);
      if (o.archive) {
        const bytes = await call<ArrayBuffer>("take_archive");
        setArchive([new File([bytes], "project.zip", { type: "application/zip" })]);
        setImporting(true);
      } else if (o.project) {
        if (o.skipped.length) sessionStorage.setItem(SKIPPED, `Left out: ${o.skipped.slice(0, 5).join("; ")}${o.skipped.length > 5 ? `; and ${o.skipped.length - 5} more` : ""}. The files themselves are unchanged.`);
        goTo(designHref(o.project));
      }
    } catch (e) {
      setNotice({ variant: "danger", text: messageOf(e) });
    } finally {
      busyRef.current = false;
    }
  }, []);

  const run = useCallback(
    (e: AppEvent) => {
      switch (e) {
        case "open-files":
          return void open("open_files");
        case "open-folder":
          return void open("open_folder");
        case "dropped":
          return void open("open_dropped");
        case "home":
          return goTo("/");
        case "projects":
          return goTo("/projects/");
        case "new-project":
          return goTo("/projects/?new=1");
        case "settings":
          return goTo("/settings/");
        case "sign-in":
          return goTo(account?.account && account.state !== "expired" ? "/settings/" : "/sign-in/");
        case "account":
          return refreshAccount();
        case "licences":
          return goTo(ROUTES.chipLabLicences);
        case "show-in-finder": {
          const id = openProjectId();
          return void (id && call("show_project", { id }).catch((err) => setNotice({ variant: "danger", text: messageOf(err) })));
        }
        case "closing":
          return void finishBeforeClose().then(() => call("close_ready"));
        case "rtl-studio":
        case "simulation-studio":
          if (sendWorkspaceCommand(e)) return setStudio(e === "rtl-studio" ? "rtl" : "sim");
          {
            const id = openProjectId() ?? latest?.id;
            if (!id) return setNotice({ variant: "info", text: "Create or open a project first. The studios open with it." });
            return goTo(e === "rtl-studio" ? `${designHref(id)}&studio=rtl` : simulationHref(id));
          }
        default:
          if (!sendWorkspaceCommand(e)) setNotice({ variant: "info", text: openProjectId() ? "That command works in the workspace view. Choose Workspace view above the editor." : "Open a project first." });
      }
    },
    [open, latest, account, refreshAccount],
  );
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => onAppEvent((e) => runRef.current(e)), []);

  const platform = useMemo<Platform>(
    () => ({
      store: localStore,
      userId: "local",
      owner: account?.account ? account.account.name || account.account.email : "You, on this Mac",
      cloud: false,
      Header: NoHeader,
      onProject: ({ name }) => {
        document.title = name;
        void call("project_open", { open: true }).catch(() => {});
      },
    }),
    [account],
  );
  const desktop = useMemo<Desktop>(() => ({ projects, loadError, reload, run, importArchive: () => (setArchive(null), setImporting(true)), account, refreshAccount }), [projects, loadError, reload, run, account, refreshAccount]);

  const toggle = () => {
    setNarrow(!narrow);
    localStorage.setItem(RAIL, narrow ? "wide" : "narrow");
  };
  const noStudio = !latest && !inDesign;

  return (
    <PlatformContext.Provider value={platform}>
      <DesktopContext.Provider value={desktop}>
        <div className="flex h-screen overflow-hidden" data-testid="app-frame" data-ready={ready}>
          <nav aria-label="Semitree Chip Lab" className={cn("flex shrink-0 flex-col gap-1 border-r border-border bg-muted/40 p-2", narrow ? "w-14" : "w-52")} data-testid="app-nav">
            <button type="button" onClick={toggle} aria-expanded={!narrow} title={narrow ? "Show the names" : "Show only the icons"} className={cn("mb-2 flex items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", narrow && "justify-center")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a bundled icon */}
              <img src="/icon.svg" alt="" className="h-6 w-6" />
              <span className={cn("font-semibold tracking-tight", narrow && "sr-only")}>Chip Lab</span>
            </button>
            <Item icon="home" label="Home" href="/" active={path === "/" || path === ROUTES.chipLab} narrow={narrow} testId="nav-home" />
            <Item icon="projects" label="Projects" href="/projects/" active={path.startsWith("/projects")} narrow={narrow} testId="nav-projects" />
            <p className={cn("mt-3 px-2.5 text-xs font-medium text-muted-foreground", narrow && "sr-only")}>Studios</p>
            <Item icon="rtl" label="RTL Studio" onClick={() => run("rtl-studio")} active={inDesign && studio === "rtl"} disabled={noStudio} narrow={narrow} title={noStudio ? "Create or open a project first" : latest && !inDesign ? `Open ${latest.name}` : undefined} testId="nav-rtl" />
            <Item icon="sim" label="Simulation Studio" onClick={() => run("simulation-studio")} active={inDesign && studio === "sim"} disabled={noStudio} narrow={narrow} title={noStudio ? "Create or open a project first" : latest && !inDesign ? `Open ${latest.name}` : undefined} testId="nav-sim" />
            <div className="mt-auto space-y-1">
              {account && (
                <Item
                  icon="account"
                  label={account.account ? account.account.name || account.account.email : "Sign in"}
                  href={account.account && account.state !== "expired" ? "/settings/" : "/sign-in/"}
                  active={path.startsWith("/sign-in")}
                  narrow={narrow}
                  title={`${account.account?.email ?? "Semitree account"}: ${STATE_LABEL[account.state]}`}
                  testId="nav-account"
                />
              )}
              <Item icon="settings" label="Settings" href="/settings/" active={path.startsWith("/settings")} narrow={narrow} testId="nav-settings" />
              <p className={cn("px-2.5 pb-1 text-xs text-muted-foreground", narrow && "sr-only")} data-testid="storage-state">
                {account?.account && account.state !== "online" ? `${STATE_LABEL[account.state]}. ` : ""}
                Projects are kept on this Mac. They are not synced to your Semitree account.
              </p>
            </div>
          </nav>
          <main className="min-w-0 flex-1 overflow-y-auto" id="main-content">
            {notice && (
              <div className="sticky top-0 z-40 p-2">
                <Alert variant={notice.variant} className="shadow-card" data-testid="app-notice">
                  <div className="flex items-start justify-between gap-3">
                    <span>{notice.text}</span>
                    <Button size="sm" variant="ghost" onClick={() => setNotice(null)}>
                      Dismiss
                    </Button>
                  </div>
                </Alert>
              </div>
            )}
            {children}
          </main>
        </div>
        {importing && <NewDialogImport initial={archive ?? undefined} onClose={() => setImporting(false)} />}
      </DesktopContext.Provider>
    </PlatformContext.Provider>
  );
}
