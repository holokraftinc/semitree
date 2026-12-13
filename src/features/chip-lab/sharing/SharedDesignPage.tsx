"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { editorLanguage } from "@/components/chip-lab/editor/design-files";
import { ROUTES } from "@/lib/auth/routes";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { cn } from "@/lib/utils/cn";
import { copySharedDesign, getSharedDesign, type SharedDesign } from "../projects/DesignRepository";
import { designZip, downloadName, saveToDevice, zipBaseName } from "../projects/DesignStorage";
import { ReadOnlyCode } from "./ReadOnlyCode";
import { tokenFromHash } from "./share-token";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

const VERDICT_STYLE: Record<string, string> = {
  PASS: "border-success/40 bg-success/10 text-success",
  FAIL: "border-danger/40 bg-danger/10 text-danger",
  INCOMPLETE: "border-warning/40 bg-warning/10 text-warning",
};

/**
 * A design shared by link: /chip-lab/shared/#t=<token>. Works without signing in.
 *
 * - Read-only: the code is shown in a viewer that can't be typed into, and nothing on this page can write to the
 *   owner's design (the database offers visitors nothing but get_chip_lab_share).
 * - Shows only what the owner picked when making the link, from a frozen copy. No email, user id or profile.
 * - The token stays in the URL fragment, which browsers never send to a server; the page also asks for no Referer.
 * - noindex (Chip Lab layout + this page's metadata), never in the sitemap.
 */
export function SharedDesignPage() {
  const { db, status } = useAuth();
  const router = useRouter();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [design, setDesign] = useState<SharedDesign | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    const read = () => setToken(tokenFromHash(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    if (token === undefined) return;
    if (!token || !db) return setDesign(null);
    setDesign(undefined);
    let cancelled = false;
    void getSharedDesign(db, token).then(({ design, error }) => {
      if (cancelled) return;
      setLoadError(!!error);
      setDesign(design);
    });
    return () => {
      cancelled = true;
    };
  }, [db, token]);

  const files = useMemo(() => {
    if (!design) return [];
    const d = Object.keys(design.files)
      .sort()
      .map((p) => ({ path: p, text: design.files[p], kind: "Design" as const }));
    const t = Object.keys(design.testbench_files ?? {})
      .sort()
      .map((p) => ({ path: p, text: design.testbench_files![p], kind: "Testbench" as const }));
    return [...d, ...t];
  }, [design]);

  useEffect(() => {
    if (files.length && !files.some((f) => f.path === tab)) setTab(files[0].path);
  }, [files, tab]);

  if (design === undefined || token === undefined)
    return <Container className="py-16 text-sm text-muted-foreground">Opening the shared design…</Container>;

  if (!design)
    return (
      <Container className="max-w-2xl space-y-4 py-16" data-testid="shared-not-found">
        <h1 className="text-2xl font-bold tracking-tight">This link doesn&apos;t work</h1>
        {loadError ? (
          <Alert variant="warning">The shared design couldn&apos;t be loaded. Check your connection and reload the page.</Alert>
        ) : !db ? (
          <Alert variant="info">Shared designs aren&apos;t available on this version of the site.</Alert>
        ) : (
          <Alert variant="warning">The owner may have turned this link off, it may have expired, or it may be mistyped. Ask the person who sent it for a new link.</Alert>
        )}
        <ButtonLink href="/" variant="outline">
          Go to the home page
        </ButtonLink>
      </Container>
    );

  const lang = editorLanguage(design.language);
  const current = files.find((f) => f.path === tab) ?? files[0];
  const allFiles = Object.fromEntries(files.map((f) => [f.path, f.text]));
  const sim = design.simulation_summary;

  const keepCopy = async () => {
    if (!db || !token) return;
    setCopyBusy(true);
    setCopyError(null);
    const { data, error } = await copySharedDesign(db, token);
    setCopyBusy(false);
    if (error || !data) return setCopyError(error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "A copy couldn't be made. The link may have just been turned off.");
    router.push(`${ROUTES.chipLabDesign}?id=${data as string}`);
  };

  return (
    <Container className="space-y-5 py-8" data-testid="shared-design">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="info">Shared design</Badge>
          <Badge>Read-only</Badge>
          <span className="text-xs text-muted-foreground">{HDL_LABEL[design.language] ?? design.language}</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="shared-name">
          {design.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          {design.author_label ? (
            <>
              Shared by <span data-testid="shared-author">{design.author_label}</span> ·{" "}
            </>
          ) : null}
          Version {design.design_version}
          {design.top_module ? ` · top module ${design.top_module}` : ""} · shared {when(design.shared_at)}
          {design.expires_at ? ` · link works until ${when(design.expires_at)}` : ""}
        </p>
      </div>

      <Alert variant="info" data-testid="shared-notice">
        Anyone with this link can view this design. It is read-only: nothing you do here changes the original.
      </Alert>

      {design.description && (
        <p className="whitespace-pre-wrap rounded-lg border border-border bg-card p-4 text-sm" data-testid="shared-description">
          {design.description}
        </p>
      )}

      {sim && (
        <div className={cn("rounded-lg border px-3 py-2 text-sm", VERDICT_STYLE[sim.verdict])} data-testid="shared-simulation" data-verdict={sim.verdict}>
          <span className="font-bold">{sim.verdict}</span>
          <span className="text-foreground">
            {" "}
            · {sim.passed} check{sim.passed === 1 ? "" : "s"} passed, {sim.failed} failed
            {sim.sim_time ? ` · simulated to ${sim.sim_time}` : ""}
            {sim.ran_at ? ` · run by the owner ${when(sim.ran_at)}` : ""}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">This is the result the owner saved; it was not re-run here.</span>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3">
          <div role="tablist" aria-label="Files" className="flex gap-1 overflow-x-auto">
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                role="tab"
                aria-selected={current?.path === f.path}
                onClick={() => setTab(f.path)}
                data-testid="shared-tab"
                className={cn("-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium", current?.path === f.path ? "border-brand" : "border-transparent text-muted-foreground hover:text-foreground")}
              >
                {f.kind}
                <span className="ml-1 font-normal text-muted-foreground">{f.path}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="h-[55dvh] min-h-[16rem]">{current && <ReadOnlyCode key={current.path} text={current.text} language={lang} label={`${current.kind}: ${current.path} (read-only)`} />}</div>
      </div>

      <div className="flex flex-wrap gap-2">
        {files.map((f) => (
          <Button key={f.path} variant="outline" size="sm" onClick={() => saveToDevice(downloadName(f.path, "design.v"), f.text)} data-testid="shared-download-file">
            Download {downloadName(f.path, "design.v")}
          </Button>
        ))}
        <Button variant="outline" size="sm" onClick={() => saveToDevice(`${zipBaseName(design.name)}.zip`, designZip({ name: design.name, top: design.top_module, language: design.language, files: allFiles, note: "Shared from Chip Lab (read-only copy)." }), "application/zip")} data-testid="shared-download-zip">
          Download ZIP
        </Button>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 text-sm">
        {status === "signed-in" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Want to change it? Keep your own copy in Chip Lab. The original stays as it is.</span>
            <Button onClick={() => void keepCopy()} disabled={copyBusy} data-testid="shared-keep-copy">
              {copyBusy ? "Making your copy…" : "Keep a copy in my Chip Lab"}
            </Button>
          </div>
        ) : (
          <span data-testid="shared-sign-in-hint">
            To change this design, <Link href={ROUTES.chipLabSignIn} className="text-brand hover:underline">sign in to Chip Lab</Link>, then open this link again and keep your own copy. The original can&apos;t be changed from here.
          </span>
        )}
        {copyError && (
          <Alert variant="danger" className="mt-3">
            {copyError}
          </Alert>
        )}
      </div>
    </Container>
  );
}
