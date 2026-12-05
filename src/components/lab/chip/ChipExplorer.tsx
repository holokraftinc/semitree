"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createEngine, EngineViewport, useExplorer, type Engine, type ExplorationState } from "@/three";
import { cn } from "@/lib/utils/cn";
// import { LabButton } from "../engine/ui"; // used by the switched-off sr-only tour button below
import { ChipExplorerContext, type ChipExplorerContextValue, type ExplainMode } from "./explorerContext";
import { BottomToolbar, TopBar, ViewportOverlay } from "./ExplorerChrome";
import { HierarchyTree, LayerControls, LeftPanel, LevelsList } from "./ExplorerPanels";
import { GUIDE, type GuideContext } from "./guide";
import { GuidePanel } from "./GuidePanel";
import { Inspector } from "./Inspector";
import { ARCHITECTURES, JOURNEY, journeyLevel, modelForLevel, type Architecture } from "./journey";
import { LessonBanner, applyEngineTarget, readLaunch } from "@/components/learn/LabLaunch";
import { decodeShare, guestPersistence, isChipExploration, type ChipExploration, type ExplorationPersistence } from "./persistence";
import { useAuth, usePendingAction } from "@/components/auth/context";
import { peekPending, samePage } from "@/lib/auth/pending";
import { currentPath } from "@/lib/auth/routes";
import { chipTitle, saveChipToAccount } from "./accountPersistence";
import { createSaved, updateSaved, uploadThumbnail, removeThumbnail } from "./library";
import { NotesPanel } from "./NotesPanel";
import { SaveDialog, type SaveChoice } from "./SaveDialog";
import { useLabTheme } from "@/components/lab/useLabTheme";
import { browserLabRecorder, buildCompletion, type LabProgressRecorder, type RecordOutcome } from "@/lib/labs/completion";

/** The saved exploration that is open (from the library), so Save can update it. */
export interface OpenSaved {
  id: string;
  title: string;
  description: string | null;
  revision: number;
  thumbnail: string | null;
}

interface Initial {
  journey: number;
  architecture: Architecture;
  state?: ExplorationState;
  /** Part to select once loaded (from a lesson link). */
  component?: string;
}

function readInitial(start?: ChipExploration): Initial {
  if (start) return { journey: start.journeyLevel, architecture: start.architecture, state: start.engine };
  if (typeof window !== "undefined") {
    // Back from signing in to save: reopen the view that was being saved.
    const pending = peekPending();
    if ((pending?.action === "chip:save" || pending?.action === "chip:notes") && samePage(pending.returnTo, currentPath()) && isChipExploration(pending.payload)) {
      const p = pending.payload;
      return { journey: p.journeyLevel, architecture: p.architecture, state: p.engine };
    }
    const m = window.location.hash.match(/[#&]s=([^&]+)/);
    const shared = m ? decodeShare(m[1]) : null;
    if (shared) return { journey: shared.journeyLevel, architecture: shared.architecture, state: shared.engine };
    // A lesson link: ?level=<journey id>&model=<architecture>&component=<part> (see labHref).
    const l = readLaunch();
    const lvl = JOURNEY.find((j) => j.id === l.level);
    const arch = ARCHITECTURES.find((a) => a.id === l.model)?.id;
    if (lvl || arch || l.component) return { journey: lvl?.n ?? 1, architecture: arch ?? "finfet", component: l.component };
  }
  return { journey: 1, architecture: "finfet" };
}

type MobileTab = "levels" | "parts" | "layers" | "info";

/**
 * The chip depth explorer: six levels from the processor package to the
 * nanoscale channel, on the Semitree 3D engine. Works fully as a guest; Save
 * and Share go through an `ExplorationPersistence` (guest by default).
 */
export function ChipExplorer({
  persistence = guestPersistence,
  start,
  startNote,
  startSaved,
  guideOnStart = false,
  recorder = browserLabRecorder,
  labId = "inside-a-chip",
}: {
  /** Open the guided tour when the page opens (the Inside a Chip route does). */
  guideOnStart?: boolean;
  /** Where the completion event goes (this browser by default; Supabase later). */
  recorder?: LabProgressRecorder;
  labId?: string;
  persistence?: ExplorationPersistence;
  /** A saved or shared exploration to open (from ?saved= or ?share=). */
  start?: ChipExploration;
  /** Shown once on load, e.g. whose shared exploration this is, or why it couldn't open. */
  startNote?: string;
  /** Set when `start` is one of the user's own saved explorations. */
  startSaved?: OpenSaved;
}) {
  const [engine] = useState<Engine>(() => createEngine());
  const [initial] = useState<Initial>(() => readInitial(start));
  const auth = useAuth();
  const [journey, setJourney] = useState(initial.journey);
  const [architecture, setArch] = useState<Architecture>(initial.architecture);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ExplainMode>("beginner");
  // The tour opens by itself only on a fresh visit, not when a lesson, save or share link opens a specific view.
  const [guideOpen, setGuideOpen] = useState(() => guideOnStart && !start && !initial.state && !initial.component && initial.journey === 1);
  const [guideStep, setGuideStep] = useState(0);
  const [toast, setToast] = useState<{ text: string; link?: string; href?: { label: string; to: string } } | null>(null);
  const [saved, setSaved] = useState<OpenSaved | null>(startSaved ?? null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [lesson] = useState(() => {
    const from = readLaunch().context;
    return from.from ? { ref: `learn:${from.from}`, title: from.title } : null;
  });
  const [mobileTab, setMobileTab] = useState<MobileTab | null>(null);
  const [desktop, setDesktop] = useState(true);
  const journeyRef = useRef(journey);
  journeyRef.current = journey;
  const archRef = useRef(architecture);
  archRef.current = architecture;

  // Completion tracking: steps done, levels visited, and the completion event.
  const [doneSteps, setDoneSteps] = useState<Set<string>>(() => new Set());
  const [levelsVisited, setLevelsVisited] = useState<Set<number>>(() => new Set([initial.journey]));
  const [startedAt] = useState(() => Date.now());
  const [completion, setCompletion] = useState<{ done: number; total: number; levels: number; outcome: RecordOutcome } | null>(null);
  useEffect(() => setLevelsVisited((v) => (v.has(journey) ? v : new Set(v).add(journey))), [journey]);

  // Per-step guide memory.
  const [cameraMoved, setCameraMoved] = useState(false);
  const [archSeen, setArchSeen] = useState<Set<string>>(() => new Set([initial.architecture]));
  const [gateSeen, setGateSeen] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const initialModel = modelForLevel(journeyLevel(initial.journey), initial.architecture);

  // On first load (no shared state), open the right engine level and switch the flow on where useful.
  const firstLoad = useRef(true);
  const onLoaded = useCallback(() => {
    if (!firstLoad.current) return;
    firstLoad.current = false;
    if (initial.state) return;
    const l = journeyLevel(journeyRef.current);
    if (engine.store.getState().model.levelId !== l.engineLevel) engine.api.setLevel(l.engineLevel);
    engine.store.getState().setElectronFlow(l.flow);
    if (initial.component) applyEngineTarget(engine, { component: initial.component });
  }, [engine, initial.state, initial.component]);

  const goTo = useCallback(
    async (target: number) => {
      const from = journeyLevel(journeyRef.current);
      const to = journeyLevel(target);
      if (to.n === from.n || engine.runtime.getState().transitioning) return;
      setBusy(true);
      setJourney(to.n);
      setCameraMoved(false);
      try {
        const modelId = modelForLevel(to, archRef.current);
        const descending = to.n > from.n;
        await engine.api.transitionTo(modelId, {
          levelId: to.engineLevel,
          direction: descending ? "in" : "out",
          focusId: descending && to.n === from.n + 1 ? from.descendInto : undefined,
        });
        engine.store.getState().select(null);
        engine.store.getState().setElectronFlow(to.flow);
        if (to.n === 6) setGateSeen((s) => new Set(s).add(engine.store.getState().model.levelId ?? "on"));
      } finally {
        setBusy(false);
      }
    },
    [engine],
  );

  const setArchitecture = useCallback(
    async (a: Architecture) => {
      if (a === archRef.current) return;
      setArch(a);
      setArchSeen((s) => new Set(s).add(a));
      if (journeyRef.current !== 5) return;
      setBusy(true);
      try {
        const levelId = engine.store.getState().model.levelId ?? "device";
        await engine.api.transitionTo(a, { levelId, direction: "in", enterScale: 1.35 });
        engine.store.getState().setElectronFlow(true);
      } finally {
        setBusy(false);
      }
    },
    [engine],
  );

  const setGate = useCallback(
    (on: boolean) => {
      engine.api.setLevel(on ? "on" : "off");
      engine.store.getState().setElectronFlow(true);
      setGateSeen((s) => new Set(s).add(on ? "on" : "off"));
    },
    [engine],
  );

  // Guide progress.
  const data = useExplorerSnapshot(engine);
  const guideCtx: GuideContext = { journey, data, cameraMoved, architecturesSeen: archSeen, gateStatesSeen: gateSeen };
  const step = GUIDE[Math.min(guideStep, GUIDE.length - 1)];
  const stepDone = guideStep < GUIDE.length && step.done(guideCtx);
  const target = guideOpen && guideStep < GUIDE.length ? step.target(guideCtx) : null;
  const hintPart = guideOpen && guideStep < GUIDE.length && !stepDone ? step.part?.(guideCtx) ?? null : null;

  // Remember finished steps (a skipped step stays "not done" in the completion event).
  useEffect(() => {
    if (stepDone) setDoneSteps((d) => (d.has(step.id) ? d : new Set(d).add(step.id)));
  }, [stepDone, step.id]);
  // Point at the next part in 3D (cleared when the step is done or the tour closes).
  useEffect(() => {
    const current = engine.store.getState().selection.hintId ?? null;
    const want = hintPart && engine.scene.components.has(hintPart) ? hintPart : null;
    if (current !== want) engine.store.getState().hint(want);
  });
  // The tour step travels with saved and exported views (exploration format v2).
  useEffect(() => {
    engine.api.setLesson(guideOpen || guideStep > 0 ? `lab:${labId}` : null, guideOpen || guideStep > 0 ? Math.min(guideStep, GUIDE.length) : null);
  }, [engine, guideOpen, guideStep, labId]);
  // Completion event when the last step is passed.
  const finishTour = useCallback(async (doneIds: Set<string>) => {
    const c = buildCompletion({ labId, stepIds: GUIDE.map((g) => g.id), doneIds, levelsVisited, startedAt });
    const outcome = await recorder.record(c);
    setCompletion({ done: c.steps.filter((x) => x.done).length, total: c.steps.length, levels: c.levelsVisited.length, outcome });
  }, [labId, levelsVisited, startedAt, recorder]);

  const current = (): ChipExploration => ({
    format: "semitree.chip-explorer",
    version: 1,
    journeyLevel: journeyRef.current,
    architecture: archRef.current,
    engine: engine.api.exportState(),
    savedAt: new Date().toISOString(),
  });
  const flash = (text: string, link?: string, href?: { label: string; to: string }) => {
    setToast({ text, link, href });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), link || href ? 12000 : Math.min(15000, Math.max(4000, text.length * 60)));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load
  useEffect(() => void (startNote && flash(startNote)), []);
  const library = { label: "Open my library", to: "/dashboard/library/" };
  const saveToAccount = async (e: ChipExploration) => {
    if (!auth.db) return;
    const { data, error } = await saveChipToAccount(auth.db, e);
    if (data) setSaved({ id: data.id, title: data.title, description: null, revision: 1, thumbnail: null });
    flash(error || !data ? "Couldn't save to your account. Please try again." : `Saved to your account as "${data.title}". Find it in your library.`, undefined, data ? library : undefined);
  };
  // A save started before signing in finishes here once the user is back.
  usePendingAction("chip:save", async (payload) => {
    if (isChipExploration(payload)) await saveToAccount(payload);
  });
  usePendingAction("chip:notes", () => setNotesOpen(true));

  /** Save from the dialog: a new exploration, or the open one updated (only if unchanged elsewhere). */
  const saveFromDialog = async (c: SaveChoice) => {
    const db = auth.db;
    const userId = auth.user?.id;
    if (!db || !userId) return;
    setSaveBusy(true);
    setSaveError(null);
    const e = current();
    const picture = c.thumbnail ? engine.api.captureImage({ width: 480, aspect: 16 / 10 }) : null;
    const thumb = picture ? await uploadThumbnail(db, userId, picture) : null;
    try {
      if (c.mode === "update" && saved) {
        const r = await updateSaved(db, saved.id, saved.revision, e, { title: c.title, description: c.description, thumbnailPath: c.thumbnail ? thumb ?? saved.thumbnail : null });
        if (!r.ok) {
          await removeThumbnail(db, thumb);
          setSaveError(r.conflict ? "This exploration was changed in another tab or device since you opened it, so it wasn't overwritten. Choose “Save as a new exploration” to keep this view." : r.error);
          return;
        }
        if (saved.thumbnail && saved.thumbnail !== r.row.thumbnail_url) await removeThumbnail(db, saved.thumbnail);
        setSaved({ id: r.row.id, title: r.row.title, description: r.row.description, revision: r.row.revision, thumbnail: r.row.thumbnail_url });
        setSaveOpen(false);
        flash(`Saved changes to "${r.row.title}".`, undefined, library);
        return;
      }
      const { data, error } = await createSaved(db, e, { title: c.title, description: c.description, thumbnailPath: thumb });
      if (error || !data) {
        await removeThumbnail(db, thumb);
        setSaveError("Couldn't save to your account. Please check your connection and try again.");
        return;
      }
      setSaved({ id: data.id, title: data.title, description: data.description, revision: data.revision, thumbnail: data.thumbnail_url });
      setSaveOpen(false);
      flash(`Saved to your account as "${data.title}". Find it in your library.`, undefined, library);
    } finally {
      setSaveBusy(false);
    }
  };
  const saveInBrowser = async (e: ChipExploration, accounts: boolean) => {
    try {
      const r = await persistence.save(e);
      flash(r.ok ? `Saved in ${r.where}.${accounts ? " Sign in to keep saves on every device." : " Signing in to keep saves across devices comes in a later phase."}` : r.error ?? "Couldn't save.");
    } catch (err) {
      flash(err instanceof Error ? err.message : "Couldn't save.");
    }
  };
  const onSave = async () => {
    if (auth.status !== "disabled") {
      // With accounts on, saving goes to the user's account and needs sign-in. A guest can still keep it in this browser.
      const e = current();
      if (
        auth.requireAuth("chip:save", {
          payload: e,
          reason: "Sign in to save this view to your account and open it on any device.",
          alternative: { label: "Or save it in this browser only", run: () => void saveInBrowser(e, true) },
        })
      ) {
        setSaveError(null);
        setSaveOpen(true);
      }
      return;
    }
    try {
      const r = await persistence.save(current());
      flash(r.ok ? `Saved in ${r.where}. Signing in to keep saves across devices comes in a later phase.` : r.error ?? "Couldn't save.");
    } catch (err) {
      flash(err instanceof Error ? err.message : "Couldn't save.");
    }
  };
  const onShare = async () => {
    try {
      const url = await persistence.shareUrl(current(), `${window.location.origin}${window.location.pathname}`);
      try {
        await navigator.clipboard.writeText(url);
        flash("Link copied. Anyone with it opens this exact view; nothing is uploaded.", url);
      } catch {
        flash("Copy this link to share the view:", url);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : "Couldn't create a link.");
    }
  };

  const ctx: ChipExplorerContextValue = useMemo(
    () => ({ journey, architecture, busy, goTo, setArchitecture, setGate, mode, setMode, guideOpen, setGuideOpen }),
    [journey, architecture, busy, goTo, setArchitecture, setGate, mode, guideOpen],
  );

  // Track the visitor moving the camera (for the first guide step).
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const viewportHandlers = {
    onPointerDown: (e: React.PointerEvent) => (pointer.current = { x: e.clientX, y: e.clientY }),
    onPointerMove: (e: React.PointerEvent) => {
      const p = pointer.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) setCameraMoved(true);
    },
    onPointerUp: () => (pointer.current = null),
    onWheel: () => setCameraMoved(true),
  };

  const selectedId = useStoreSelected(engine);
  useEffect(() => {
    if (!desktop && selectedId) setMobileTab("info");
  }, [desktop, selectedId]);

  const labTheme = useLabTheme();
  return (
    <ChipExplorerContext.Provider value={ctx}>
      <EngineViewport
        engine={engine}
        theme={labTheme}
        modelId={initialModel}
        initialState={initial.state}
        debug
        onModelLoaded={onLoaded}
        className="flex h-[calc(100dvh-4rem)] min-h-[560px] w-full flex-col"
        frame={(stage) => (
      <>
        <TopBar
          onSave={onSave}
          onShare={onShare}
          saveTitle={auth.status === "disabled" ? "Save this view in this browser" : "Save this view to your library"}
          notesOpen={notesOpen}
          onNotes={auth.status === "disabled" ? undefined : () => setNotesOpen((o) => !o)}
        />
        <LessonBanner />
        <div className="relative flex min-h-0 flex-1">
          {desktop && (
            <aside className="w-[15rem] shrink-0 border-r border-border bg-background/95 text-foreground" aria-label="Levels, components and layers">
              <LeftPanel />
            </aside>
          )}
          {/* The viewport region: the 3D stage fills it, and overlays sit on top. */}
          <div className="relative min-w-0 flex-1" data-guide="viewport" {...viewportHandlers}>
            {stage}
            <div className="pointer-events-none absolute inset-0">
              <ViewportOverlay />
              <BottomToolbar />
              {guideOpen && (
                <div className="pointer-events-none absolute inset-x-2 bottom-28 flex justify-center sm:bottom-16">
                  <GuidePanel
                    step={guideStep}
                    done={stepDone}
                    target={target}
                    completion={completion}
                    onRestart={() => {
                      setGuideStep(0);
                      setDoneSteps(new Set());
                      setCompletion(null);
                    }}
                    onNext={() => {
                      const next = Math.min(GUIDE.length, guideStep + 1);
                      const done = stepDone ? new Set(doneSteps).add(step.id) : doneSteps;
                      setDoneSteps(done);
                      setGuideStep(next);
                      if (next === GUIDE.length && guideStep < GUIDE.length) void finishTour(done);
                    }}
                    onBack={() => setGuideStep((s) => Math.max(0, s - 1))}
                    onClose={() => setGuideOpen(false)}
                  />
                </div>
              )}
              {notesOpen && auth.status !== "disabled" && (
                <NotesPanel
                  db={auth.db}
                  signedIn={auth.status === "signed-in"}
                  onSignIn={() => {
                    if (auth.requireAuth("chip:notes", { payload: current(), reason: "Sign in to keep private notes on this chip and its parts." })) setNotesOpen(true);
                  }}
                  explorationId={saved?.id ?? null}
                  lesson={lesson}
                  onClose={() => setNotesOpen(false)}
                />
              )}
              {saveOpen && (
                <SaveDialog
                  initialTitle={saved?.title ?? chipTitle({ journeyLevel: journeyRef.current, architecture: archRef.current })}
                  initialDescription={saved?.description ?? ""}
                  existingTitle={saved?.title}
                  busy={saveBusy}
                  error={saveError}
                  onSubmit={(c) => void saveFromDialog(c)}
                  onClose={() => setSaveOpen(false)}
                />
              )}
              {toast && (
                <div className="pointer-events-auto absolute left-1/2 top-14 w-[min(92%,30rem)] -translate-x-1/2 rounded-lg border border-border bg-card/95 p-3 text-xs text-foreground shadow-2xl" role="status" data-testid="toast">
                  <p>{toast.text}</p>
                  {toast.href && (
                    <a href={toast.href.to} className="mt-2 block w-fit text-brand underline" data-testid="toast-link">
                      {toast.href.label}
                    </a>
                  )}
                  {toast.link && <input readOnly value={toast.link} onFocus={(e) => e.target.select()} className="mt-2 w-full rounded border border-border bg-background px-2 py-1 font-mono text-[11px]" aria-label="Share link" />}
                  <button type="button" className="mt-2 block text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setToast(null)}>
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          </div>
          {desktop && (
            <aside className="w-[17rem] shrink-0 overflow-y-auto overscroll-contain border-l border-border bg-background/95 text-foreground" aria-label="Component information">
              <Inspector />
            </aside>
          )}
        </div>
        {!desktop && (
          <div className="border-t border-border bg-background text-foreground">
            <div role="tablist" aria-label="Explorer panels" className="flex gap-1 p-1">
              {(["levels", "parts", "layers", "info"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === t}
                  onClick={() => setMobileTab(mobileTab === t ? null : t)}
                  className={cn("flex-1 rounded-md px-2 py-1.5 text-xs capitalize", mobileTab === t ? "bg-brand/10 text-brand" : "text-muted-foreground")}
                >
                  {t}
                </button>
              ))}
            </div>
            {mobileTab && (
              <div role="tabpanel" className="max-h-[34dvh] overflow-y-auto overscroll-contain px-3 pb-3">
                {mobileTab === "levels" && <LevelsList />}
                {mobileTab === "parts" && <HierarchyTree />}
                {mobileTab === "layers" && <LayerControls />}
                {mobileTab === "info" && <Inspector />}
              </div>
            )}
          </div>
        )}
        <MobileLoading />
      </>
        )}
      />
      {/* Switched off: an invisible focusable button duplicated the top bar's "Guided tour" control.
      {!guideOpen && guideStep === 0 && (
        <span className="sr-only">
          <LabButton onClick={() => setGuideOpen(true)}>Start the guided tour</LabButton>
        </span>
      )} */}
    </ChipExplorerContext.Provider>
  );
}

/** Re-render on store changes and return the data part (for guide checks). */
function useExplorerSnapshot(engine: Engine) {
  const [, force] = useState(0);
  useEffect(() => engine.store.subscribe(() => force((n) => n + 1)), [engine]);
  const s = engine.store.getState();
  return { model: s.model, camera: s.camera, selection: s.selection, layers: s.layers, animation: s.animation, visualization: s.visualization, lesson: s.lesson };
}

function useStoreSelected(engine: Engine) {
  const [id, setId] = useState<string | null>(engine.store.getState().selection.selectedId);
  useEffect(() => engine.store.subscribe((s) => setId(s.selection.selectedId)), [engine]);
  return id;
}

function MobileLoading() {
  const status = useExplorer((s) => s.model.status);
  const error = useExplorer((s) => s.model.error);
  if (status !== "error") return null;
  return (
    <div className="absolute inset-0 grid place-items-center bg-background/80 p-6 text-center text-sm text-danger" role="alert">
      The model couldn&apos;t load: {error}
    </div>
  );
}
