"use client";

import { useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils/cn";
import { place } from "@/features/chip-lab/platform/words";
import { Dialog } from "../projects/Dialog";
import { DIFFICULTY_BADGE, TemplateDetail } from "./TemplateDetail";
import { filterTemplates } from "./template-registry";
import { DIFFICULTIES, DIFFICULTY_LABEL, type ChipLabTemplate, type TemplateDifficulty } from "./template-schema";

/**
 * Chip Lab Phase 8: the starter-template browser, with search and a difficulty filter. Opening a template shows its
 * guide, code, synthesis statistics and precomputed layout; "Open in editor" makes a new design from it (the page
 * passes `onOpen`, which saves the design to the account and goes to it).
 */
export function TemplateBrowser({ onOpen }: { onOpen: (t: ChipLabTemplate) => Promise<string | null> }) {
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState<TemplateDifficulty | "all">("all");
  const [open, setOpen] = useState<ChipLabTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useMemo(() => filterTemplates(query, difficulty), [query, difficulty]);

  const start = async (t: ChipLabTemplate) => {
    setBusy(true);
    setError(null);
    const err = await onOpen(t);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <section aria-labelledby="templates-title" data-testid="template-browser">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="templates-title" className="text-lg font-semibold">
            Starter templates
          </h2>
          <p className="text-sm text-muted-foreground">Ten ready-to-run Verilog examples. Open one, change it, then compile, simulate and synthesize.</p>
        </div>
      </div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-72">
          <Input label="Search templates" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. adder, clock, fsm" data-testid="template-search" />
        </div>
        <div role="group" aria-label="Difficulty" className="flex flex-wrap gap-1.5">
          {(["all", ...DIFFICULTIES] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={difficulty === d}
              onClick={() => setDifficulty(d)}
              className={cn(
                "rounded-full border px-3 py-1 text-sm transition-colors",
                difficulty === d ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:text-foreground",
              )}
              data-testid={`template-filter-${d}`}
            >
              {d === "all" ? "All" : DIFFICULTY_LABEL[d]}
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground" data-testid="template-none">
          No template matches. Try another word or difficulty.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" data-testid="template-list">
          {shown.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setOpen(t);
                }}
                className="flex h-full w-full flex-col rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-brand/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-testid={`template-card-${t.id}`}
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <span className="font-semibold">
                    <span className="mr-1 text-muted-foreground tabular-nums">{t.order}.</span>
                    {t.title}
                  </span>
                </div>
                <Badge variant={DIFFICULTY_BADGE[t.difficulty]} className="mt-1 w-fit">
                  {DIFFICULTY_LABEL[t.difficulty]}
                </Badge>
                <span className="mt-2 text-sm text-muted-foreground">{t.summary}</span>
                {t.synthesis && (
                  <span className="mt-auto pt-3 text-xs text-muted-foreground">
                    {t.synthesis.gates} gates · {t.synthesis.flipFlops} flip-flops
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!open} onClose={() => setOpen(null)} title={open?.title ?? ""} wide testId="template-dialog">
        {open && (
          <TemplateDetail
            template={open}
            actions={
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => void start(open)} data-testid="template-open">
                    {busy ? "Opening…" : "Open in editor"}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">Makes a new design {place.inHome} with the design and testbench in editable tabs. Reset to template brings the original back at any time.</p>
                {error && <Alert variant="danger">{error}</Alert>}
              </div>
            }
          />
        )}
      </Dialog>
    </section>
  );
}

