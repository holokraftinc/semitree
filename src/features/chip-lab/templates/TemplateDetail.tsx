"use client";

import { Fragment, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils/cn";
import { ReadOnlyCode } from "../sharing/ReadOnlyCode";
import { PRODUCT } from "../branding";
import { LayoutPanel } from "./LayoutPanel";
import { DIFFICULTY_LABEL, type ChipLabTemplate, type TemplateDifficulty } from "./template-schema";

export const DIFFICULTY_BADGE: Record<TemplateDifficulty, "success" | "info" | "warning"> = { beginner: "success", intermediate: "info", advanced: "warning" };

/** Turns `code` in template text into <code> elements; everything else stays plain text. */
export function withCode(text: string): ReactNode {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">
        {part.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

type Section = "guide" | "code" | "synthesis" | "layout";

/**
 * Everything about one starter template: what it teaches, what to expect, the code, the recorded synthesis
 * statistics and the precomputed layout. Used in the template browser (with an "Open in editor" action) and on a
 * design made from the template ("Template guide").
 */
export function TemplateDetail({ template: t, actions }: { template: ChipLabTemplate; actions?: ReactNode }) {
  const [section, setSection] = useState<Section>("guide");
  const [file, setFile] = useState<"design" | "testbench">("design");
  const s = t.synthesis;
  const tabs: { id: Section; label: string }[] = [
    { id: "guide", label: "Guide" },
    { id: "code", label: "Code" },
    { id: "synthesis", label: "Synthesis" },
    { id: "layout", label: "Layout" },
  ];

  return (
    <div className="space-y-4" data-testid={`template-detail-${t.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={DIFFICULTY_BADGE[t.difficulty]} data-testid="template-difficulty">
          {DIFFICULTY_LABEL[t.difficulty]}
        </Badge>
        <span className="text-xs text-muted-foreground">
          Template {t.order} of 10 · top module <code>{t.top}</code>
        </span>
      </div>
      <p className="text-sm">{t.summary}</p>
      {actions}

      <div role="tablist" aria-label="Template" className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={section === x.id}
            onClick={() => setSection(x.id)}
            className={cn("-mb-px shrink-0 border-b-2 px-3 py-2 text-sm", section === x.id ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
            data-testid={`template-tab-${x.id}`}
          >
            {x.label}
          </button>
        ))}
      </div>

      {section === "guide" && (
        <div className="space-y-4 text-sm" data-testid="template-guide">
          <section>
            <h3 className="font-semibold">Learning objective</h3>
            <p className="mt-1 text-muted-foreground">{t.objective}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Concepts">
              {t.concepts.map((c) => (
                <li key={c}>
                  <Badge>{c}</Badge>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="font-semibold">How it works</h3>
            <div className="mt-1 space-y-2 text-muted-foreground">
              {t.explanation.map((p, i) => (
                <p key={i}>{withCode(p)}</p>
              ))}
            </div>
          </section>
          <section className="rounded-lg border border-success/30 bg-success/5 p-3">
            <h3 className="font-semibold">Expected result</h3>
            <p className="mt-1 text-muted-foreground" data-testid="template-expected">
              {t.expectedResult}
            </p>
          </section>
          {t.tryThis.length > 0 && (
            <section>
              <h3 className="font-semibold">Try this next</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                {t.tryThis.map((x, i) => (
                  <li key={i}>{withCode(x)}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {section === "code" && (
        <div className="space-y-2" data-testid="template-code">
          <div className="flex gap-1 text-sm">
            {(["design", "testbench"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={file === f}
                onClick={() => setFile(f)}
                className={cn("rounded-md px-3 py-1", file === f ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:text-foreground")}
                data-testid={`template-file-${f}`}
              >
                {f === "design" ? `Design (${t.top}.v)` : `Testbench (${t.top}_tb.v)`}
              </button>
            ))}
          </div>
          <div className="h-[45dvh] min-h-[14rem] overflow-hidden rounded-lg border border-border">
            <ReadOnlyCode key={file} text={file === "design" ? t.design : t.testbench} language="verilog" label={`${t.title} ${file} (read-only preview)`} />
          </div>
        </div>
      )}

      {section === "synthesis" && (
        <div className="space-y-3 text-sm" data-testid="template-synthesis">
          {s ? (
            <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Logic gates" value={s.gates} />
                <Stat label="Flip-flops" value={s.flipFlops} />
                <Stat label="Latches" value={s.latches} />
                <Stat label="All cells" value={s.totalCells} />
                <Stat label="Input bits" value={s.inputBits} />
                <Stat label="Output bits" value={s.outputBits} />
                <Stat label="Wires" value={s.wires} />
                <Stat label="Testbench" value={`${s.simulation.verdict} (${s.simulation.passed} checks)`} />
              </dl>
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Cell type</th>
                    <th className="py-1 text-right font-medium">Count</th>
                  </tr>
                </thead>
                <tbody>
                  {s.byType.map((c) => (
                    <tr key={c.label} className="border-t border-border">
                      <td className="py-1">{c.label}</td>
                      <td className="py-1 text-right tabular-nums">{c.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-muted-foreground">
                Recorded from a real run of the {PRODUCT.synthesis} with the same script as the Synthesize button, on the template&apos;s original code. These are generic gates, not foundry standard cells. Synthesize after editing to see your own numbers.
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">No recorded statistics. Open the template and press Synthesize.</p>
          )}
        </div>
      )}

      {section === "layout" && <LayoutPanel layout={t.layout} title={t.title} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
