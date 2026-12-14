"use client";

import { useState } from "react";
import { cn } from "@/lib/utils/cn";
import type { TemplateLayout } from "./template-schema";

/** A library cell's name without the library prefix ("sky130_fd_sc_hd__and2_1" -> "and2_1"), as the pictures label them. */
export const cellLabel = (name: string) => name.split("__").pop() ?? name;

/**
 * The precomputed layout picture for a starter template, with a beginner's explanation of floorplan, cells and
 * routing. Always labelled as a precomputed educational example: it is never the layout of the learner's design.
 * If the image can't load, the panel says so and everything else keeps working.
 */
export function LayoutPanel({ layout, title }: { layout: TemplateLayout | null; title: string }) {
  const [view, setView] = useState<"simple" | "detail">("simple");
  const [failed, setFailed] = useState<Record<string, boolean>>({});

  if (!layout)
    return (
      <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground" data-testid="layout-missing">
        No precomputed layout for this template yet. Everything else (editing, compiling, simulating, synthesizing) works without it.
      </p>
    );

  const src = view === "detail" && layout.detailImage ? layout.detailImage : layout.image;
  const broken = failed[src];
  const pct = Math.round(layout.utilization * 100);
  const wire = layout.wirelengthUm;

  return (
    <div className="space-y-3" data-testid="layout-panel">
      <p className="rounded-md bg-warning/10 px-3 py-2 text-xs font-medium text-warning" data-testid="layout-label">
        Precomputed educational example. This picture was made once, offline, from the template&apos;s original code. It is not a live layout of your current design, and it is not a sign-off or fabrication-ready layout.
      </p>

      {layout.detailImage && (
        <div role="tablist" aria-label="Layout view" className="flex gap-1 text-sm">
          {(["simple", "detail"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn("rounded-md px-3 py-1", view === v ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:text-foreground")}
              data-testid={`layout-view-${v}`}
            >
              {v === "simple" ? "Simplified" : "All layers"}
            </button>
          ))}
        </div>
      )}

      {/* st-protect: no text selection or image dragging on the picture (a light deterrent only; see docs/SECURITY_REPORT.md). */}
      <figure className="st-protect overflow-hidden rounded-lg border border-border bg-[#f8f9fa]">
        {broken ? (
          <div className="flex aspect-square max-h-[420px] w-full items-center justify-center p-6 text-center text-sm text-muted-foreground" data-testid="layout-image-error">
            The layout picture couldn&apos;t be loaded. Check your connection and reopen this template; the rest of the template works without it.
          </div>
        ) : (
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- static export, no image server */}
            <img
              key={src}
              draggable={false}
              src={src}
              alt={`Precomputed 130 nm layout of the ${title} template${view === "simple" ? ": standard cells, power grid, wires and pins" : ", all layers"}`}
              width={view === "simple" ? layout.width : 1000}
              height={view === "simple" ? layout.height : 1000}
              loading="lazy"
              decoding="async"
              className="mx-auto h-auto max-h-[70vh] w-full object-contain"
              onError={() => setFailed((f) => ({ ...f, [src]: true }))}
              data-testid="layout-image"
            />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500/70" data-testid="layout-watermark">
              © Semitree · semitree.in
            </span>
          </div>
        )}
        <figcaption className="border-t border-border bg-card px-3 py-2 text-xs text-muted-foreground">
          Precomputed offline · 130 nm standard-cell library · die {layout.dieWidthUm} × {layout.dieHeightUm} µm · generated {layout.generatedAt}
        </figcaption>
      </figure>

      {view === "simple" && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
          <Key colour="#4263eb">Logic gate</Key>
          <Key colour="#f08c00">Flip-flop</Key>
          <Key colour="#9c36b5">Buffer</Key>
          <Key colour="#dee2e6">Filler / decap</Key>
          <Key colour="#868e96">Tap cell</Key>
          <Key colour="#adb5bd">Power grid</Key>
          <Key colour="#7c8b99">li1 wire</Key>
          <Key colour="#2f9e44">met1 wire</Key>
          <Key colour="#d9480f">met2 wire</Key>
          <Key colour="#1c7ed6">met3 wire</Key>
          <Key colour="#e03131" round>
            Pin
          </Key>
        </ul>
      )}

      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid="layout-numbers">
        <Num label="Logic cells">{layout.logicCells}</Num>
        <Num label="Flip-flops">{layout.flipFlops}</Num>
        <Num label="Wire length">{wire.toLocaleString("en-IN")} µm</Num>
        <Num label="Cell area used">{pct}% of the core</Num>
        <Num label="Filler / decap cells">{layout.fillCells}</Num>
        <Num label="Tap cells">{layout.tapCells}</Num>
        <Num label="DRC / LVS errors">
          {layout.drcErrors} / {layout.lvsErrors}
        </Num>
        <Num label={layout.clockPeriodNs ? `Slack at ${layout.clockPeriodNs} ns clock` : "Clock"}>{layout.clockPeriodNs ? `${layout.setupSlackNs} ns` : "none (no clock)"}</Num>
      </dl>

      <details className="rounded-lg border border-border p-3 text-sm" data-testid="layout-info">
        <summary className="cursor-pointer font-medium">How to read a chip layout</summary>
        <div className="mt-2 space-y-2 text-muted-foreground">
          <p>
            <strong className="text-foreground">Floorplan.</strong> The black outline is the die: the piece of silicon, here {layout.dieWidthUm} × {layout.dieHeightUm} µm (a human hair is about 70 µm wide). Inside it, the core holds rows of
            standard cells; the space around the core leaves room for the pins and the power ring.
          </p>
          <p>
            <strong className="text-foreground">Cells.</strong> Synthesis turned the Verilog into gates; the layout flow then picked real 130 nm standard cells for them (such as{" "}
            {layout.cells.slice(0, 3).map((c, i) => (
              <span key={c.name}>
                {i > 0 && ", "}
                <code className="text-xs">{cellLabel(c.name)}</code>
              </span>
            ))}
            ) and placed them in the rows. All cells in a row share the same height so their power rails line up. Tap cells tie the silicon to power; filler and decap cells fill the gaps so every row is continuous. That is
            why a tiny design has many more filler cells than logic cells.
          </p>
          <p>
            <strong className="text-foreground">Routing.</strong> Wires on stacked metal layers (li1, met1, met2, met3 …) connect the cells to each other and to the pins on the edge. Neighbouring layers run at right angles and meet
            through vias. The wide grey stripes are the power grid that brings VPWR (power) and VGND (ground) to every row.
          </p>
          <p>
            <strong className="text-foreground">Checks.</strong> DRC (design rule check) asks whether every shape can be manufactured; LVS (layout versus schematic) asks whether the drawn wires match the netlist. Both found no
            errors for this example, but a real tapeout needs much more (sign-off timing, power, packaging and the foundry&apos;s own checks).
          </p>
          <p>
            The flow also adds cells the Verilog never mentions: buffers to drive the pins and the clock, and delay cells so that flip-flops capture their inputs safely (hold fixing). So the cell counts here differ from the Synthesize panel, which counts generic gates rather than library cells.
          </p>
        </div>
      </details>
    </div>
  );
}

function Key({ colour, round = false, children }: { colour: string; round?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className={cn("inline-block h-3 w-3 border border-black/10", round ? "rounded-full" : "rounded-sm")} style={{ background: colour }} />
      {children}
    </li>
  );
}

function Num({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{children}</dd>
    </div>
  );
}
