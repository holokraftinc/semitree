"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { ROUTES } from "@/lib/auth/routes";
import { createDesign, deleteDesign, HDL_LABEL, listDesigns, nameError, type DesignRow, type Hdl } from "@/lib/chip-lab/designs";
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

const TOOLS = [
  { id: "editor", name: "Editor", text: "Write Verilog, SystemVerilog or VHDL with syntax help and checks." },
  { id: "compiler", name: "Compiler", text: "Check and elaborate a design, with readable error messages." },
  { id: "simulator", name: "Simulator", text: "Run testbenches and look at waveforms." },
  { id: "synthesis", name: "Synthesis", text: "Turn a design into gates and see area and timing estimates." },
];

const HDL_OPTIONS = [
  { value: "verilog", label: "Verilog" },
  { value: "systemverilog", label: "SystemVerilog" },
  { value: "vhdl", label: "VHDL" },
];

type ListRow = Pick<DesignRow, "id" | "client_id" | "name" | "kind" | "language" | "origin" | "top_module" | "revision" | "updated_at">;

/** Chip Lab home: the tools (arriving in later phases) and the user's saved designs. */
export function ChipLabHome() {
  const { db } = useAuth();
  const chipProfile = useChipLabProfile();
  const router = useRouter();
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [name, setName] = useState("");
  const [hdl, setHdl] = useState<Hdl>((chipProfile?.preferred_hdl as Hdl) ?? "verilog");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!db) return;
    const { data, error } = await listDesigns(db);
    setLoadError(!!error);
    setRows((data as ListRow[] | null) ?? []);
  }, [db]);
  useEffect(() => void load(), [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const bad = nameError(name);
    if (bad || !db) return setFormError(bad);
    setBusy(true);
    setFormError(null);
    const { data, error } = await createDesign(db, name, hdl);
    setBusy(false);
    if (error || !data) return setFormError(error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The design couldn't be created. Please try again.");
    router.push(`${ROUTES.chipLabDesign}?id=${data.id}`);
  };

  const remove = async (row: ListRow) => {
    if (!db || !window.confirm(`Delete "${row.name}"? This can't be undone.`)) return;
    await deleteDesign(db, row.id);
    void load();
  };

  return (
    <>
      <ChipLabHeader />
      <Container className="space-y-8 py-8">
        <section aria-labelledby="tools-title">
          <h1 id="tools-title" className="text-2xl font-bold tracking-tight">
            Your chip design workspace
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Chip Lab is being built in phases. This first phase sets up your private workspace and saved designs. The tools below arrive in the next phases; none of them runs yet.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {TOOLS.map((t) => (
              <li key={t.id} className="rounded-xl border border-border bg-card p-4" data-testid={`tool-${t.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold">{t.name}</h2>
                  <Badge>Coming next</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="designs-title" className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="designs-title" className="text-lg font-semibold">
                Saved designs
              </h2>
              <Link href={ROUTES.importWork} className="text-sm text-brand hover:underline">
                Import work from this browser
              </Link>
            </div>
            {loadError && (
              <Alert variant="warning" className="mt-3">
                Your designs couldn&apos;t be loaded. Check your connection and reload the page.
              </Alert>
            )}
            {rows === null ? (
              <p className="mt-3 text-sm text-muted-foreground">Loading your designs…</p>
            ) : rows.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground" data-testid="designs-empty">
                No designs yet. Start one on the right.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card" data-testid="designs-list">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="design-row">
                    <div>
                      <Link href={`${ROUTES.chipLabDesign}?id=${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {HDL_LABEL[r.language] ?? r.language}
                        {r.origin === "browser-import" ? " · imported from this browser" : ""} · changed {new Date(r.updated_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <ButtonLink href={`${ROUTES.chipLabDesign}?id=${r.id}`} variant="outline" size="sm">
                        Open
                      </ButtonLink>
                      <Button variant="ghost" size="sm" onClick={() => void remove(r)} data-testid="design-delete">
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form onSubmit={create} noValidate className="h-fit space-y-3 rounded-xl border border-border bg-card p-4" data-testid="new-design-form">
            <h2 className="font-semibold">New design</h2>
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="new-design-name" />
            <Select label="Language" value={hdl} onChange={(e) => setHdl(e.target.value as Hdl)} options={HDL_OPTIONS} />
            {formError && <Alert variant="danger">{formError}</Alert>}
            <Button type="submit" className="w-full" disabled={busy} data-testid="new-design-create">
              {busy ? "Creating…" : "Create design"}
            </Button>
            <p className="text-xs text-muted-foreground">Designs are private to your account.</p>
          </form>
        </section>
      </Container>
    </>
  );
}
