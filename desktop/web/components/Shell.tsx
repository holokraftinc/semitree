"use client";

import { isTauri } from "@tauri-apps/api/core";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CloneDialog } from "./CloneDialog";
import { ExportDialog } from "./ExportDialog";
import { FolderChooser, ImportPreview } from "./ImportPreview";
import { ProjectDrawer, type DrawerPart } from "./ProjectDrawer";
import { QuickOpen } from "./QuickOpen";
import { SupportDialog } from "./SupportDialog";
import { useUpdates } from "./UpdateSection";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { finishBeforeClose, sendWorkspaceCommand, setFileSaver, setTabsKeeper } from "@/features/chip-lab/platform/device";
import { setEngineStarter } from "@/features/chip-lab/platform/engines";
import { PlatformContext, type Platform } from "@/features/chip-lab/platform/platform";
import { designHref, simulationHref } from "@/features/chip-lab/projects/DesignList";
import { ROUTES } from "@/lib/auth/routes";
import { cn } from "@/lib/utils/cn";
import { STATE_LABEL, callAccount, failureMessage, type AccountStatus, type SyncState } from "../lib/account";
import { call, goTo, messageOf, onAppEvent, type AppEvent, type OfflineState, type Opened } from "../lib/bridge";
import { localStore, type LocalRow } from "../lib/local-store";
import { NativeEngine } from "../lib/native-engine";

type Notice = { variant: "success" | "warning" | "danger" | "info"; text: string } | null;

interface Desktop {
  /** Projects, last opened first. Null while they load. */
  projects: LocalRow[] | null;
  loadError: string | null;
  reload: () => void;
  run: (e: AppEvent) => void;
  exportProject: (id: string) => void;
  /** Null until the app has answered. */
  account: AccountStatus | null;
  refreshAccount: () => void;
  /** The projects that are kept in the account too, by id. */
  sync: Record<string, SyncState>;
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
const DRAWER = "semitree.desktop.drawer";

const openProjectId = () => (location.pathname.startsWith(ROUTES.chipLabDesign) ? new URLSearchParams(location.search).get("id") : null);

/** Things changed last come first, whether they were opened or edited. */
const lastUsed = (r: LocalRow) => (r.opened_at && r.opened_at > r.updated_at ? r.opened_at : r.updated_at);

const ICON = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  projects: "M3 6h7l2 2h9v11H3z",
  rtl: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14",
  sim: "M2 16h4V8h5v8h5V8h6",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.5 3.5-6 8-6s8 2.5 8 6",
  git: "M6 4v12M6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 8c0 5-4 6-12 8",
  sync: "M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5",
  runs: "M5 4v16M5 6h9l-2 3 2 3H5M15 20l5-3.5-5-3.5z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.8v.2",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M6 14.5v5",
};

function Item({ icon, label, href, onClick, active, disabled, narrow, title, badge, testId }: { icon: keyof typeof ICON; label: string; href?: string; onClick?: () => void; active?: boolean; disabled?: boolean; narrow: boolean; title?: string; badge?: number; testId: string }) {
  const body = (
    <>
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={ICON[icon]} />
      </svg>
      <span className={cn("truncate", narrow && "sr-only")}>{label}</span>
      {!!badge && (
        <span className={cn("rounded-full bg-warning/20 px-1.5 text-xs font-medium text-warning", !narrow && "ml-auto")} data-testid={`${testId}-badge`}>
          {badge}
          <span className="sr-only"> need your attention</span>
        </span>
      )}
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

// Before any page does something: no engine may start inside a page of the app.
if (typeof window !== "undefined" && isTauri()) setEngineStarter((kind) => new NativeEngine(kind));

/** The app's frame around every page but the engines' own, which has nothing to show. */
export function Shell({ children }: { children: ReactNode }) {
  return usePathname().startsWith("/engine") ? children : <Frame>{children}</Frame>;
}

/** Navigation, the platform the shared Chip Lab code runs on, and the menu's commands. */
function Frame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const inDesign = path.startsWith(ROUTES.chipLabDesign);
  const [projects, setProjects] = useState<LocalRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [importing, setImporting] = useState(false);
  const [dropped, setDropped] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerPart | null>(null);
  /** Why the open project's folder can't be reached. */
  const [trouble, setTrouble] = useState<string | null>(null);
  /** What the app itself lacks to work without the internet. */
  const [broken, setBroken] = useState<{ parts: boolean; text: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [quick, setQuick] = useState(false);
  const [reporting, setReporting] = useState(false);
  const { s: update } = useUpdates();
  const [narrow, setNarrow] = useState(inDesign);
  const [studio, setStudio] = useState<"rtl" | "sim">("rtl");
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [sync, setSync] = useState<Record<string, SyncState>>({});
  const busyRef = useRef(false);

  const refreshAccount = useCallback(() => {
    void callAccount<AccountStatus>("account_status").then(({ data }) => {
      if (!data) return;
      setAccount(data);
      if (data.note) setNotice({ variant: "warning", text: data.note });
    });
  }, []);

  const reload = useCallback(() => {
    void call<SyncState[]>("sync_status").then((l) => setSync(Object.fromEntries(l.map((s) => [s.project, s]))), () => {});
    void localStore.listDesigns().then(({ data, error }) => {
      setLoadError(error?.message ?? null);
      setProjects([...(data ?? [])].sort((a, b) => lastUsed(b).localeCompare(lastUsed(a))));
    });
  }, []);

  useEffect(() => {
    setTabsKeeper(({ id, open, active }) => void call("save_tabs", { id, open, active }).catch(() => {}));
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
    // Every page is loaded anew, so it asks for what the start of the app found.
    runRef.current("offline-checked");
    void call<{ note: string | null }>("records_status").then((r) => r.note && setNotice({ variant: "warning", text: r.note }), () => {});
    setReady(true);
    return () => window.removeEventListener("focus", reload);
  }, [reload, refreshAccount]);

  // The drawer's choice stays while pages change.
  useEffect(() => {
    const kept = sessionStorage.getItem(DRAWER) as DrawerPart | null;
    if (kept) setDrawer(kept);
  }, []);
  const showDrawer = (p: DrawerPart | null) => {
    setDrawer(p);
    if (p) sessionStorage.setItem(DRAWER, p);
    else sessionStorage.removeItem(DRAWER);
  };

  const checkFolder = useCallback(() => {
    const id = openProjectId();
    if (id) void call<string | null>("project_trouble", { id }).then(setTrouble, () => {});
    else setTrouble(null);
  }, []);
  // Also for a project whose folder is gone, which the page can't open: its folder may come back.
  useEffect(() => {
    const id = inDesign ? openProjectId() : null;
    setOpenId(id);
    void call("project_open", { id }).then(checkFolder, () => {});
  }, [inDesign, checkFolder]);
  const folderBack = useCallback(() => {
    // The page either has the project and asks for what changed, or it never could read it.
    if (!sendWorkspaceCommand("changed-outside")) location.reload();
    checkFolder();
  }, [checkFolder]);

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

  const importFrom = useCallback(async (from: "folder" | "zip" | "dropped") => {
    try {
      if (await call<boolean>("choose_import", { from })) setImporting(true);
    } catch (e) {
      setNotice({ variant: "danger", text: messageOf(e) });
    }
  }, []);
  /** A folder can come in two ways, so the person is asked. Files open where they are. */
  const takeDropped = useCallback(async () => {
    const d = await call<{ kind: "folder" | "zip" | "files"; name: string } | null>("peek_dropped").catch(() => null);
    if (d?.kind === "folder") setDropped(d.name);
    else if (d?.kind === "zip") void importFrom("dropped");
    else if (d) void open("open_dropped");
  }, [importFrom, open]);

  const checkParts = useCallback((again: boolean) => {
    void call<OfflineState>("offline_check", { again }).then((s) => {
      const wrong = s.rows.filter((r) => !r.ok);
      // A full or locked disk is this Mac's trouble, not the app's, and it can pass.
      setBroken(wrong.length ? { parts: wrong.some((r) => r.id !== "folder" && r.id !== "space"), text: wrong.map((r) => `${r.label}: ${r.detail}.`).join(" ") } : null);
    }, () => {});
  }, []);

  const run = useCallback(
    (e: AppEvent) => {
      switch (e) {
        case "open-files":
          return void open("open_files");
        case "open-folder":
          return void open("open_folder");
        case "dropped":
          return void takeDropped();
        case "import-folder":
          return void importFrom("folder");
        case "import-zip":
          return void importFrom("zip");
        case "clone":
          return setCloning(true);
        case "quick-open":
          // Pressed again, it goes. It never opens over another dialog.
          return setQuick((q) => !q && !document.querySelector("dialog[open]"));
        case "check-updates":
          void call("update_check").catch(() => {});
          return goTo("/settings/#updates");
        case "updates":
          return;
        case "help":
          return goTo("/help/");
        case "report-problem":
          return setReporting(true);
        case "close-tab":
          // As Mac editors do: the file in front, and the window once there is none.
          return void (sendWorkspaceCommand(e) || call("close_window").catch(() => {}));
        case "runs":
        case "git":
        case "activity":
          return openProjectId() ? showDrawer(e) : setNotice({ variant: "info", text: "Open a project first." });
        case "sync":
          // A name, the trash or a project itself may have come from the account.
          return reload();
        case "sync-centre":
          return goTo("/sync/");
        case "sync-all":
          if (!account?.account) return setNotice({ variant: "info", text: "Sign in to sync projects with your Semitree account." });
          return void callAccount("sync_all").then((r) => (r.failure ? setNotice({ variant: "warning", text: failureMessage(r.failure) }) : reload()));
        case "files-changed":
          checkFolder();
          return void sendWorkspaceCommand("changed-outside");
        case "folder-changed": {
          const id = openProjectId();
          return void (id && call<string | null>("project_trouble", { id }).then((t) => (setTrouble(t), !t && folderBack()), () => {}));
        }
        case "git-changed":
          return;
        case "offline-checked":
          return void checkParts(false);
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
    [open, latest, account, refreshAccount, takeDropped, importFrom, checkFolder, checkParts, folderBack, reload],
  );
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => onAppEvent((e) => runRef.current(e)), []);

  // What an update did is said once, on whatever page is in front.
  useEffect(() => {
    if (!update?.note) return;
    setNotice({ variant: "info", text: update.note });
    void call("update_note_read").catch(() => {});
  }, [update?.note]);

  const platform = useMemo<Platform>(
    () => ({
      store: localStore,
      userId: "local",
      owner: account?.account ? account.account.name || account.account.email : "You, on this Mac",
      cloud: false,
      Header: NoHeader,
      exportProject: setExporting,
      onProject: ({ name }) => {
        document.title = name;
        void call("project_open", { id: openProjectId() }).catch(() => {});
      },
    }),
    [account],
  );
  const desktop = useMemo<Desktop>(() => ({ projects, loadError, reload, run, exportProject: setExporting, account, refreshAccount, sync }), [projects, loadError, reload, run, account, refreshAccount, sync]);

  const toggle = () => {
    setNarrow(!narrow);
    localStorage.setItem(RAIL, narrow ? "wide" : "narrow");
  };
  const undecided = Object.values(sync).filter((s) => !s.paused && (s.held > 0 || ["conflict", "deleted", "error"].includes(s.status))).length;
  const openSync = openId ? sync[openId] : undefined;
  /** A choice that was made waits for the connection, not for the person. */
  const undecidedHere = openSync?.status === "conflict" && openSync.conflicts.some((c) => !c.chosen);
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
            <Item icon="sync" label="Sync Centre" href="/sync/" active={path.startsWith("/sync")} narrow={narrow} badge={undecided} testId="nav-sync" />
            <p className={cn("mt-3 px-2.5 text-xs font-medium text-muted-foreground", narrow && "sr-only")}>Studios</p>
            <Item icon="rtl" label="RTL Studio" onClick={() => run("rtl-studio")} active={inDesign && studio === "rtl"} disabled={noStudio} narrow={narrow} title={noStudio ? "Create or open a project first" : latest && !inDesign ? `Open ${latest.name}` : undefined} testId="nav-rtl" />
            <Item icon="sim" label="Simulation Studio" onClick={() => run("simulation-studio")} active={inDesign && studio === "sim"} disabled={noStudio} narrow={narrow} title={noStudio ? "Create or open a project first" : latest && !inDesign ? `Open ${latest.name}` : undefined} testId="nav-sim" />
            {inDesign && openId && <Item icon="runs" label="Runs" onClick={() => showDrawer(drawer === "runs" ? null : "runs")} active={drawer === "runs"} narrow={narrow} testId="nav-runs" />}
            {inDesign && openId && <Item icon="git" label="Sync, Git and files" onClick={() => showDrawer(drawer ? null : "git")} active={!!drawer && drawer !== "runs"} narrow={narrow} testId="nav-git" />}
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
              {update && (update.stage === "available" || update.stage === "ready") && (
                <a href="/settings/#updates" className={cn("block rounded-md bg-brand/10 px-2.5 py-1.5 text-xs font-medium text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", narrow && "text-center")} title={`Version ${update.latest?.version} is available`} data-testid="nav-update">
                  {narrow ? "New" : `Version ${update.latest?.version} is available`}
                </a>
              )}
              <Item icon="help" label="Help" href="/help/" active={path.startsWith("/help")} narrow={narrow} testId="nav-help" />
              <Item icon="settings" label="Settings" href="/settings/" active={path.startsWith("/settings")} narrow={narrow} testId="nav-settings" />
              <p className={cn("px-2.5 pb-1 text-xs text-muted-foreground", narrow && "sr-only")} data-testid="storage-state">
                {account?.account && account.state !== "online" ? `${STATE_LABEL[account.state]}. ` : ""}
                {undecided ? `${undecided === 1 ? "1 project needs" : `${undecided} projects need`} your attention to sync.` : "Projects are kept on this Mac. Those you turned Sync on for are kept in your Semitree account too."}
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
            {broken && (
              <div className="sticky top-0 z-40 p-2">
                <Alert variant="danger" className="shadow-card" data-testid="app-broken">
                  {broken.parts ? "Parts of Chip Lab are missing or damaged, so some of it may not work. Nothing is downloaded to replace them." : "Chip Lab can't keep your work properly at the moment."} {broken.text}{" "}
                  <a href="/settings/" className="underline underline-offset-2">
                    See Settings
                  </a>{" "}
                  <button type="button" onClick={() => checkParts(true)} className="underline underline-offset-2" data-testid="app-broken-again">
                    Check again
                  </button>
                </Alert>
              </div>
            )}
            {openSync && !openSync.paused && (undecidedHere || openSync.held > 0 || openSync.status === "deleted") && drawer !== "account" && (
              <div className="sticky top-0 z-40 p-2">
                <Alert variant="warning" className="shadow-card" data-testid="sync-choice">
                  <div className="flex items-start justify-between gap-3">
                    <span>{undecidedHere ? "This project was changed both here and on another device. Nothing was overwritten." : openSync.held > 0 ? "Many files of this project disappeared from this Mac at once. They are not deleted in your account." : "This project was moved to the trash on another device, and it has changes here. It is kept on this Mac."}</span>
                    <Button size="sm" onClick={() => showDrawer("account")} data-testid="sync-choose">
                      Choose what to keep
                    </Button>
                  </div>
                </Alert>
              </div>
            )}
            {trouble && openId && (
              <div className="sticky top-0 z-40 p-2">
                <Alert variant="warning" className="shadow-card" data-testid="folder-trouble">
                  <p>{trouble} Your project&apos;s records, versions and results are safe, and nothing you type is lost.</p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => void call<boolean>("locate_folder", { id: openId }).then((found) => found && folderBack(), (e) => setNotice({ variant: "danger", text: messageOf(e) }))} data-testid="folder-locate">
                      Locate Folder…
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void call<string | null>("project_trouble", { id: openId }).then((t) => (setTrouble(t), !t && folderBack()), () => {})} data-testid="folder-again">
                      Try again
                    </Button>
                  </div>
                </Alert>
              </div>
            )}
            {children}
          </main>
          {inDesign && openId && drawer && <ProjectDrawer id={openId} part={drawer} onPart={showDrawer} onClose={() => showDrawer(null)} />}
        </div>
        {importing && <ImportPreview onClose={() => setImporting(false)} />}
        {quick && <QuickOpen openId={openId} onClose={() => setQuick(false)} />}
        {reporting && <SupportDialog onClose={() => setReporting(false)} onSaved={(text) => setNotice({ variant: "success", text })} />}
        {cloning && <CloneDialog onClose={() => setCloning(false)} />}
        {exporting && <ExportDialog id={exporting} onClose={() => setExporting(null)} onDone={(text) => setNotice({ variant: "success", text })} />}
        {dropped !== null && (
          <FolderChooser
            name={dropped}
            onClose={() => {
              setDropped(null);
              void call("forget_dropped").catch(() => {});
            }}
            onCopy={() => (setDropped(null), void importFrom("dropped"))}
            onOpen={() => (setDropped(null), void open("open_dropped"))}
          />
        )}
      </DesktopContext.Provider>
    </PlatformContext.Provider>
  );
}
