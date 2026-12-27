"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import type { DesignListRow } from "@/features/chip-lab/projects/DesignRepository";
import { usePlatform } from "@/features/chip-lab/platform/platform";
import { DesignList, designHref } from "@/features/chip-lab/projects/DesignList";
import { TrashSection } from "@/features/chip-lab/project-workspace/TrashSection";
import { TemplateBrowser } from "@/features/chip-lab/templates/TemplateBrowser";
import { removeUnusedFiles } from "@/features/chip-lab/workspace/run-history";
import { ImportDialog } from "@/features/chip-lab/workspace/ImportDialog";
import { NewDesignForm, useNewProject } from "./NewProject";
import { leaveChipLab, useChipLabProfile } from "./auth/ChipLabAuthGuard";

/** The Chip Lab bar: who is signed in, account links and sign-out. */
export function ChipLabHeader() {
  const { user, profile, signOut } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const who = profile?.username ? `@${profile.username}` : user?.email ?? user?.phone ?? "your account";
  return (
    <div className="border-b border-border bg-card">
      <Container className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex items-center gap-3">
          <Link href={ROUTES.chipLab} className="text-lg font-semibold tracking-tight">
            Chip Lab
          </Link>
          <Badge variant="warning">In development</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground" data-testid="chip-lab-user">
            Signed in as {who}
          </span>
          <ButtonLink href={ROUTES.settings} variant="ghost" size="sm">
            Account
          </ButtonLink>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="chip-lab-sign-out"
            onClick={async () => {
              setBusy(true);
              leaveChipLab();
              await signOut("local");
              router.replace("/");
            }}
          >
            Sign out
          </Button>
        </div>
      </Container>
    </div>
  );
}

// What each tool does today, and where it is in a design ("open" is added to the design's link; null when it has no link of
// its own). Every one runs in the browser, inside a design (Open a saved design or create one).
// Keep these honest: the compiler, simulator and synthesis take Verilog (SystemVerilog only as far as Icarus
// Verilog and Yosys read it); VHDL designs can be written and saved but not compiled. Synthesis counts generic
// Yosys gates; it gives no area or timing figures.
const TOOLS = [
  { id: "editor", name: "RTL Studio", open: "", text: "Write Verilog and SystemVerilog across several files in the Semitree Code Editor. Errors show on their line, and saves keep a version history." },
  { id: "files", name: "Project files", open: "&show=files", text: "Keep sources, include files and testbenches in folders. Set the top module, include directories and defines for the whole project." },
  { id: "compiler", name: "Compilation results", open: "&show=compile", text: "Check the whole project with the Semitree RTL Compiler and read each error explained in plain words, next to the line it is about." },
  { id: "simulator", name: "Simulation Studio", open: "&studio=sim", text: "Run your testbench on the Semitree Simulation Engine, see whether its checks pass, and read the waveforms." },
  { id: "history", name: "Simulation history", open: "&studio=sim&show=history", text: "Every run is kept with its settings, log and files, and says so when your code has changed since." },
  { id: "synthesis", name: "Synthesis", open: null, text: "Turn a design into logic gates with the Semitree Synthesis Engine, count them, and see them in the Semitree Circuit Visualizer, linked to your code. It is in a design's simple view." },
];

const NO_FILES: Record<string, string> = {};
const NO_FOLDERS: string[] = [];

/** Chip Lab home: the user's saved designs and the new-design form first, then what the tools do and the starter templates. */
export function ChipLabHome() {
  const { db } = useAuth();
  const { store } = usePlatform();
  const chipProfile = useChipLabProfile();
  const { importProject, openTemplate } = useNewProject();
  const [rows, setRows] = useState<DesignListRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [importing, setImporting] = useState(false);
  const [loads, setLoads] = useState(0);

  const load = useCallback(async () => {
    if (!store) return;
    setLoads((n) => n + 1);
    const { data, error } = await store.listDesigns();
    setLoadError(!!error);
    setRows(data ?? []);
  }, [store]);
  useEffect(() => void load(), [load]);
  // A design made or changed on another device shows up by itself. The connection's own first notice says nothing new.
  useEffect(() => store?.watch?.((project) => project && void load()), [store, load]);
  useEffect(() => {
    if (db) void removeUnusedFiles(db);
  }, [db]);

  /** The design changed last that the studios can open. */
  const latest = rows?.find((r) => r.kind !== "logic-circuit" && r.language !== "vhdl");

  return (
    <>
      <ChipLabHeader />
      {/* Outside the spaced container so it adds no gap above the first section. */}
      <h1 className="sr-only">Chip Lab</h1>
      <Container className="space-y-8 py-8">
        {/* Saved designs come first: they are what a returning student opens Chip Lab for. The workspace
            (tools and the ten starter templates) follows. Only the order changed; data loading is the same. */}
        <section aria-labelledby="designs-title" className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          {/* A column, so the empty state can fill the height of the New design form beside it on wide screens. */}
          <div className="flex flex-col">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="designs-title" className="text-2xl font-bold tracking-tight">
                Saved designs
              </h2>
              <Link href={ROUTES.importWork} className="text-sm text-brand hover:underline">
                Import work from this browser
              </Link>
            </div>
            {loadError && (
              <Alert variant="warning" className="mb-3">
                Your designs couldn&apos;t be loaded. Check your connection and reload the page.
              </Alert>
            )}
            {rows === null ? (
              <p className="text-sm text-muted-foreground">Loading your designs…</p>
            ) : rows.length === 0 ? (
              <p className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="designs-empty">
                No designs yet. Create your first one with New design.
              </p>
            ) : (
              <DesignList rows={rows} onChanged={() => void load()} />
            )}
          </div>
          <NewDesignForm preferredHdl={chipProfile?.preferred_hdl} onImport={() => setImporting(true)} note="Designs are private to your account until you make a share link." />
        </section>

        <section aria-labelledby="tools-title">
          <h2 id="tools-title" className="text-2xl font-bold tracking-tight">
            Your chip design workspace
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Open a saved design above, or{" "}
            <a href="#new-design" className="text-brand underline underline-offset-2" data-testid="tools-new-design">
              start a new one
            </a>
            , and these tools run right in your browser. Your designs are saved privately to your account, with a version history; you choose what to share, if anything.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.map((t) => (
              <li key={t.id} className="rounded-xl border border-border bg-card p-4" data-testid={`tool-${t.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{t.name}</h3>
                  <Badge variant="success">Ready</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t.text}</p>
                {latest && t.open !== null && (
                  <Link href={`${designHref(latest.id)}${t.open}`} className="mt-2 inline-block max-w-full truncate text-sm text-brand underline underline-offset-2" data-testid={`tool-${t.id}-open`}>
                    Open in {latest.name}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        <ImportDialog open={importing} onClose={() => setImporting(false)} mode="new" existing={NO_FILES} folders={NO_FOLDERS} onImport={importProject} />

        <TemplateBrowser onOpen={openTemplate} />

        <TrashSection refreshKey={loads} onChanged={() => void load()} />
      </Container>
    </>
  );
}
