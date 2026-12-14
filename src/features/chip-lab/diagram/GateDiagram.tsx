"use client";

/**
 * Interactive gate diagram of the synthesized netlist, with source cross-probing.
 *
 * Load it lazily (next/dynamic) from the synthesis panel: it creates the diagram worker, which bundles ELK.
 *
 * - Drawn from Yosys's JSON netlist in a Web Worker (layout + SVG), inserted over several frames.
 * - Pan, zoom and fit with mouse, trackpad, touch or keyboard; full screen on small screens.
 * - Tap a gate: details, wires highlighted, its source lines highlighted in the editor (dashed when the link is
 *   approximate). Click a line in the editor: the gates linked to it light up.
 * - Large designs: overview first (gates grouped by register and source line); every gate on request up to a cap.
 * - The diagram is never the only view: the synthesis panel keeps the cell table, counts and JSON download.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import type { SynthesisStatistics } from "../synthesis/synthesis-types";
import { DIAGRAM_LIMITS } from "./diagram-limits";
import { DiagramService, type BuildOutcome } from "./diagram-service";
import type { CellMapping, DiagramMode, DiagramResult, DiagramStage, NodeInfo, SrcRange } from "./diagram-types";
import type { EditorProbe } from "./editor-crossprobe";
import { GateInspector, rangesText } from "./GateInspector";
import { svgDocument } from "./netlist-to-svg";
import { cellsForLine, linesForCell, mappedLines } from "./source-map";
import { usePanZoom, type Box } from "./usePanZoom";
import { LICENCES_PATH, PRODUCT } from "../branding";

export interface GateDiagramProps {
  netlistJson: string;
  preAbcNetlistJson: string | null;
  preOptNetlistJson: string | null;
  top: string;
  /** The design file name Yosys saw (source locations refer to it). */
  designFile: string;
  /** Design text as synthesized, to notice later edits. */
  synthesizedText: string;
  statistics: SynthesisStatistics;
  probe?: EditorProbe;
  /** For tests: a service instead of the lazily created worker. */
  service?: DiagramService;
}

type Ok = Extract<DiagramResult, { ok: true }>;
type Selection = { kind: "node"; index: number } | { kind: "line"; line: number } | { kind: "type"; type: string } | null;

const STAGE_TEXT: Record<DiagramStage, string> = { mapping: "Linking gates to source lines…", layout: "Laying out the diagram…", drawing: "Drawing…" };

let shared: DiagramService | null = null;
const getService = () => (shared ??= new DiagramService());

function mergeMapping(ms: CellMapping[]): CellMapping | null {
  if (!ms.length) return null;
  const ranges = new Map<string, SrcRange>();
  for (const m of ms) for (const r of m.ranges) ranges.set(`${r.file}:${r.startLine}-${r.endLine}`, r);
  const list = [...ranges.values()].sort((a, b) => a.startLine - b.startLine);
  const confidence = !list.length ? "none" : ms.every((m) => m.confidence === "exact" || m.confidence === "none") ? "exact" : "traced";
  return { confidence, ranges: list };
}

export default function GateDiagram(props: GateDiagramProps) {
  const { netlistJson, preAbcNetlistJson, preOptNetlistJson, top, designFile, synthesizedText, statistics, probe } = props;
  const service = props.service ?? getService();
  const [stage, setStage] = useState<DiagramStage | null>(null);
  const [outcome, setOutcome] = useState<BuildOutcome | null>(null);
  const [inserted, setInserted] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "info" | "approx" | "warn" } | null>(null);
  const result: Ok | null = outcome?.status === "done" && outcome.result.ok ? outcome.result : null;
  const resultRef = useRef<Ok | null>(null);
  resultRef.current = result;
  const nodeEls = useRef<Map<number, SVGGElement>>(new Map());
  const marked = useRef<Element[]>([]);

  const onTap = useCallback((target: Element) => {
    const el = target.closest("[data-node]");
    if (!el) {
      setSelection(null);
      return;
    }
    setSelection({ kind: "node", index: Number(el.getAttribute("data-node")) });
  }, []);
  const pz = usePanZoom({ onTap });

  // ---- build ------------------------------------------------------------------------------------------------
  const build = useCallback(
    (m: "auto" | DiagramMode) => {
      setStage("mapping");
      setInserted(false);
      setSelection(null);
      void service
        .build({ netlistJson, preAbcNetlistJson, preOptNetlistJson, top, userFiles: [designFile], mode: m }, setStage)
        .then((o) => {
          if (o.status === "superseded") return;
          setStage(null);
          setOutcome(o);
        });
    },
    [service, netlistJson, preAbcNetlistJson, preOptNetlistJson, top, designFile],
  );
  useEffect(() => {
    // A new netlist starts again from "auto".
    build("auto");
  }, [build]);
  useEffect(() => () => service.cancel(), [service]);

  // ---- progressive insertion ----------------------------------------------------------------------------------
  useEffect(() => {
    const g = pz.gRef.current;
    if (!g) return;
    g.innerHTML = "";
    nodeEls.current = new Map();
    marked.current = [];
    if (!result) return;
    let cancelled = false;
    g.innerHTML = result.svg.head;
    pz.setContent(result.svg.width, result.svg.height);
    pz.fitBox();
    let i = 0;
    const step = () => {
      if (cancelled) return;
      const end = Math.min(result.svg.chunks.length, i + 2);
      for (; i < end; i++) g.insertAdjacentHTML("beforeend", result.svg.chunks[i]);
      if (i < result.svg.chunks.length) requestAnimationFrame(step);
      else {
        g.querySelectorAll<SVGGElement>("[data-node]").forEach((el) => nodeEls.current.set(Number(el.dataset.node), el));
        setInserted(true);
      }
    };
    requestAnimationFrame(step);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // Faint marks on the lines that have gates, while the diagram is shown.
  useEffect(() => {
    if (!probe || !result) return;
    probe.mark(mappedLines(result.sourceMap, designFile));
    return () => {
      probe.mark(null);
      probe.show(null, false);
    };
  }, [probe, result, designFile]);

  const stale = useCallback(() => {
    const now = probe?.designText();
    return now !== null && now !== undefined && now !== synthesizedText;
  }, [probe, synthesizedText]);

  // ---- editor -> diagram ------------------------------------------------------------------------------------------
  useEffect(() => {
    if (!probe) return;
    probe.listen((line) => {
      if (resultRef.current) setSelection({ kind: "line", line });
    });
    return () => probe.listen(null);
  }, [probe]);

  // ---- highlight -------------------------------------------------------------------------------------------------
  const nodeBox = useCallback((indices: number[]): Box | null => {
    const r = resultRef.current;
    if (!r || !indices.length) return null;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const i of indices) {
      const el = nodeEls.current.get(i);
      if (!el) continue;
      const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute("transform") ?? "");
      const b = el.getBBox();
      const x = Number(m?.[1] ?? 0) + b.x;
      const y = Number(m?.[2] ?? 0) + b.y;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + b.width);
      y1 = Math.max(y1, y + b.height);
    }
    return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }, []);

  useEffect(() => {
    const g = pz.gRef.current;
    const svg = pz.svgRef.current;
    if (!g || !svg) return;
    for (const el of marked.current) el.classList.remove("gd-sel", "gd-hl", "gd-hl-approx");
    marked.current = [];
    svg.classList.remove("gd-dimming");
    setMessage(null);
    const r = result;
    if (!r || !inserted || !selection) {
      if (!selection) probe?.show(null, false);
      return;
    }
    const mark = (el: Element | undefined | null, cls: string) => {
      if (!el) return;
      el.classList.add(cls);
      marked.current.push(el);
    };
    const changed = stale();
    const staleNote = changed ? " The code has changed since you synthesized, so line numbers refer to the synthesized version. Synthesize again to refresh." : "";

    if (selection.kind === "node") {
      const node = r.nodes[selection.index];
      if (!node) return;
      mark(nodeEls.current.get(selection.index), "gd-sel");
      g.querySelectorAll(`[data-from="${selection.index}"],[data-to="${selection.index}"]`).forEach((el) => mark(el, "gd-hl"));
      svg.classList.add("gd-dimming");
      const members = node.kind === "cell" && node.cell ? [node.cell] : node.members ?? [];
      const mapping = mergeMapping(members.map((c) => r.sourceMap.cells[c]).filter(Boolean));
      if (mapping && mapping.ranges.length) {
        const lines = [...new Set(members.flatMap((c) => linesForCell(r.sourceMap, c, designFile)))];
        probe?.show({ lines, approximate: mapping.confidence !== "exact" }, false);
        if (mapping.confidence !== "exact") setMessage({ tone: "approx", text: `Linked to ${rangesText(mapping.ranges)}, approximately: optimisation rebuilt this logic, so the link was traced, not recorded.${staleNote}` });
        else if (changed) setMessage({ tone: "warn", text: staleNote.trim() });
      } else {
        probe?.show(null, false);
        if (node.kind === "cell" || node.kind === "group") setMessage({ tone: "info", text: "No source line is linked to this logic." });
      }
      return;
    }
    if (selection.kind === "line") {
      const hits = cellsForLine(r.sourceMap, designFile, selection.line);
      const exactNodes = new Set(hits.exact.map((c) => r.cellNode[c]).filter((x) => x !== undefined));
      const approxNodes = new Set(hits.traced.map((c) => r.cellNode[c]).filter((x) => x !== undefined && !exactNodes.has(x)));
      for (const i of exactNodes) mark(nodeEls.current.get(i), "gd-hl");
      for (const i of approxNodes) mark(nodeEls.current.get(i), "gd-hl-approx");
      const total = hits.exact.length + hits.traced.length;
      if (total) {
        svg.classList.add("gd-dimming");
        probe?.show({ lines: [selection.line], approximate: hits.exact.length === 0 }, false);
        const box = nodeBox([...exactNodes, ...approxNodes]);
        if (box) pz.ensureVisible(box);
        const parts = [];
        if (hits.exact.length) parts.push(`${hits.exact.length} cell${hits.exact.length === 1 ? "" : "s"} recorded by synthesis`);
        if (hits.traced.length) parts.push(`${hits.traced.length} traced through optimisation (dashed, approximate)`);
        setMessage({
          tone: hits.traced.length ? "approx" : changed ? "warn" : "info",
          text: `Line ${selection.line}: ${parts.join(" and ")}.${hits.traced.length ? " ABC rebuilt the logic, so these gates implement this line together with any logic it was merged with." : ""}${staleNote}`,
        });
      } else {
        probe?.show({ lines: [selection.line], approximate: false }, false);
        setMessage({ tone: changed ? "warn" : "info", text: `No gates are linked to line ${selection.line}. Declarations, comments and code that optimisation removed have none, and some logic loses its source location in synthesis.${staleNote}` });
      }
      return;
    }
    if (selection.kind === "type") {
      const idx: number[] = [];
      r.nodes.forEach((n) => n.type === selection.type && idx.push(n.index));
      for (const i of idx) mark(nodeEls.current.get(i), "gd-hl");
      if (idx.length) svg.classList.add("gd-dimming");
      probe?.show(null, false);
      if (r.mode === "overview") setMessage({ tone: "info", text: "The overview groups gates; draw every gate to see each one." });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, inserted, result]);

  const selectedNode: NodeInfo | null = selection?.kind === "node" && result ? (result.nodes[selection.index] ?? null) : null;
  const selectedMapping = useMemo(() => {
    if (!selectedNode || !result) return null;
    const members = selectedNode.kind === "cell" && selectedNode.cell ? [selectedNode.cell] : selectedNode.members ?? [];
    return mergeMapping(members.map((c) => result.sourceMap.cells[c]).filter(Boolean));
  }, [selectedNode, result]);

  const showLines = () => {
    if (!selectedNode || !result || !probe) return;
    const members = selectedNode.kind === "cell" && selectedNode.cell ? [selectedNode.cell] : selectedNode.members ?? [];
    const lines = [...new Set(members.flatMap((c) => linesForCell(result.sourceMap, c, designFile)))].sort((a, b) => a - b);
    if (lines.length) probe.show({ lines, approximate: selectedMapping?.confidence !== "exact" }, true);
  };

  const selectNode = (index: number) => {
    setSelection({ kind: "node", index });
    const box = nodeBox([index]);
    if (box) pz.ensureVisible(box);
  };

  const download = () => {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([svgDocument(result.svg, `${top} gate diagram`)], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${top}.${result.mode}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Escape leaves full screen, then clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (fullscreen) setFullscreen(false);
      else setSelection(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);
  useEffect(() => {
    if (result && inserted) requestAnimationFrame(() => pz.fitBox());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen]);

  const failed = outcome && outcome.status !== "done" ? outcome : outcome?.status === "done" && !outcome.result.ok ? outcome : null;
  const failText = !failed
    ? null
    : failed.status === "timeout"
      ? `The diagram took longer than ${DIAGRAM_LIMITS.timeoutMs / 1000} s to lay out and was stopped. Try the overview.`
      : failed.status === "cancelled"
        ? "Drawing cancelled."
        : failed.status === "crashed"
          ? `The diagram couldn't be drawn: ${failed.message}`
          : failed.status === "done" && !failed.result.ok
            ? failed.result.message
            : null;
  const sm = result?.sourceMap;
  const busy = stage !== null || (result !== null && !inserted);

  return (
    <section
      className={cn("border-t border-border bg-card", fullscreen && "fixed inset-0 z-[70] flex flex-col overflow-hidden border-0")}
      aria-label="Gate diagram"
      data-testid="gd-panel"
      data-mode={result?.mode ?? ""}
      data-ready={result && inserted ? "true" : "false"}
      data-fullscreen={fullscreen ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <h3 className="text-sm font-semibold text-foreground">Gate diagram</h3>
        <span className="text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="gd-status" data-stage={stage ?? ""}>
          {stage
            ? STAGE_TEXT[stage]
            : result
              ? result.mode === "overview"
                ? `Overview: ${result.stats.cells.toLocaleString("en")} cells in ${result.nodes.filter((n) => n.kind === "group").length} groups`
                : `${statistics.gates} gate${statistics.gates === 1 ? "" : "s"}, ${statistics.flipFlops} flip-flop${statistics.flipFlops === 1 ? "" : "s"}${statistics.latches ? `, ${statistics.latches} latch${statistics.latches === 1 ? "" : "es"}` : ""}`
              : null}
        </span>
        {stage && (
          <Button size="sm" variant="ghost" onClick={() => service.cancel()} data-testid="gd-cancel">
            Cancel
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1" role="toolbar" aria-label="Diagram view">
          <Button size="sm" variant="ghost" onClick={() => pz.zoomAt(0.8)} aria-label="Zoom out" data-testid="gd-zoom-out" disabled={!result}>
            −
          </Button>
          <span className="w-12 text-center text-xs tabular-nums text-muted-foreground" data-testid="gd-zoom">
            {Math.round(pz.zoom * 100)}%
          </span>
          <Button size="sm" variant="ghost" onClick={() => pz.zoomAt(1.25)} aria-label="Zoom in" data-testid="gd-zoom-in" disabled={!result}>
            +
          </Button>
          <Button size="sm" variant="outline" onClick={() => pz.fitBox()} data-testid="gd-fit" disabled={!result}>
            Fit
          </Button>
          {result && result.mode === "overview" && result.canDetail && (
            <Button size="sm" variant="outline" onClick={() => build("detailed")} data-testid="gd-detailed" disabled={busy}>
              Draw every gate
            </Button>
          )}
          {result && result.mode === "detailed" && result.stats.cells > 12 && (
            <Button size="sm" variant="outline" onClick={() => build("overview")} data-testid="gd-overview" disabled={busy}>
              Overview
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setFullscreen((f) => !f)} data-testid="gd-fullscreen" aria-pressed={fullscreen}>
            {fullscreen ? "Exit full screen" : "Full screen"}
          </Button>
          <Button size="sm" variant="ghost" onClick={download} disabled={!result} data-testid="gd-download">
            SVG
          </Button>
        </div>
      </div>

      {result?.reason && (
        <p className="mx-3 mb-2 rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground" data-testid="gd-reason">
          {result.reason}
          {result.mode === "detailed" && result.stats.cells > DIAGRAM_LIMITS.autoDetailCells ? " Text labels hide when you zoom out, to keep it smooth." : ""}
        </p>
      )}
      {sm?.note && (
        <p className="mx-3 mb-2 rounded-md bg-warning/10 px-2 py-1.5 text-xs text-warning" data-testid="gd-map-note">
          {sm.note}
        </p>
      )}
      {message && (
        <p
          className={cn("mx-3 mb-2 rounded-md px-2 py-1.5 text-xs", message.tone === "approx" ? "border border-dashed border-brand/60 bg-brand/5 text-foreground" : message.tone === "warn" ? "bg-warning/10 text-warning" : "bg-muted/60 text-muted-foreground")}
          data-testid="gd-message"
          data-tone={message.tone}
        >
          {message.text}
        </p>
      )}
      {failText && (
        <p className="mx-3 mb-2 text-xs text-danger" data-testid="gd-error">
          {failText}
        </p>
      )}

      <div className={cn("grid gap-0 border-t border-border md:grid-cols-[minmax(0,1fr)_17rem]", fullscreen && "min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] md:grid-rows-1")}>
        <div className={cn("relative bg-[rgb(var(--lab-canvas))]", fullscreen ? "min-h-0" : "h-[22rem] sm:h-[28rem]")}>
          <svg
            ref={pz.svgRef}
            className="gd-root block h-full w-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            tabIndex={0}
            role="img"
            aria-label={`Gate diagram of ${top}: ${statistics.gates} gates and ${statistics.flipFlops} flip-flops. Drag to pan, scroll or pinch to zoom, tap a gate for details.`}
            data-testid="gd-svg"
          >
            <g ref={pz.gRef} data-testid="gd-content" />
          </svg>
          {busy && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground" data-testid="gd-loading">
              <span className="rounded-md bg-card/90 px-3 py-1.5 shadow-sm">{stage ? STAGE_TEXT[stage] : "Drawing…"}</span>
            </div>
          )}
          <p className="pointer-events-none absolute bottom-1 left-2 hidden text-[11px] text-muted-foreground/80 sm:block">Drag to pan · scroll or pinch to zoom · tap a gate</p>
        </div>
        <aside className={cn("border-t border-border p-3 md:border-l md:border-t-0", fullscreen ? "max-h-[40vh] overflow-y-auto md:max-h-none" : "max-h-[28rem] overflow-y-auto")} data-testid="gd-aside">
          {selectedNode && result ? (
            <GateInspector node={selectedNode} nodes={result.nodes} mapping={selectedMapping} onSelectNode={selectNode} onShowLines={showLines} onClose={() => setSelection(null)} />
          ) : (
            <GateCounts statistics={statistics} result={result} selectedType={selection?.kind === "type" ? selection.type : null} onType={(t) => setSelection((s) => (s?.kind === "type" && s.type === t ? null : { kind: "type", type: t }))} />
          )}
        </aside>
      </div>
      <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground" data-testid="gd-footer" data-layout-ms={result?.stats.layoutMs ?? ""}>
        Drawn by the {PRODUCT.visualizer} from {top}&apos;s netlist: generic gates, not a real cell library. Solid highlight: location recorded by synthesis. Dashed: traced through optimisation (approximate) ·{" "}
        <a className="underline underline-offset-2" href={LICENCES_PATH} target="_blank" rel="noopener">
          licences
        </a>
      </p>
    </section>
  );
}

function GateCounts({ statistics, result, selectedType, onType }: { statistics: SynthesisStatistics; result: Ok | null; selectedType: string | null; onType: (t: string) => void }) {
  const sm = result?.sourceMap;
  return (
    <div className="space-y-2 text-xs" data-testid="gd-counts">
      <div className="grid grid-cols-3 gap-1.5">
        <Count label="Gates" value={statistics.gates} testid="gd-count-gates" />
        <Count label="Flip-flops" value={statistics.flipFlops} testid="gd-count-ffs" />
        <Count label={statistics.latches ? "Latches" : "Cells"} value={statistics.latches || statistics.totalCells} testid="gd-count-other" />
      </div>
      <p className="font-semibold uppercase tracking-wide text-muted-foreground">By type</p>
      <ul className="space-y-0.5">
        {statistics.byType.map((t) => (
          <li key={t.type}>
            <button
              type="button"
              className={cn("flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-muted", selectedType === t.type && "bg-brand/10 ring-1 ring-brand/40")}
              onClick={() => onType(t.type)}
              aria-pressed={selectedType === t.type}
              data-testid="gd-type"
              data-type={t.type}
              data-count={t.count}
            >
              <span className="text-foreground">
                {t.label} <code className="text-muted-foreground">{t.type}</code>
              </span>
              <span className="font-mono tabular-nums text-foreground">{t.count}</span>
            </button>
          </li>
        ))}
      </ul>
      {sm && (
        <p className="text-[11px] text-muted-foreground" data-testid="gd-map-counts" data-exact={sm.counts.exact} data-traced={sm.counts.traced} data-none={sm.counts.none}>
          Source links: {sm.counts.exact} recorded by synthesis, {sm.counts.traced} traced (approximate), {sm.counts.none} none. Tap a gate, or click a line in the code.
        </p>
      )}
      {statistics.cellsTruncated && <p className="text-[11px] text-muted-foreground">The cell table in the synthesis results lists cells individually.</p>}
    </div>
  );
}

function Count({ label, value, testid }: { label: string; value: number; testid: string }) {
  return (
    <div className="rounded-md border border-border px-2 py-1">
      <div className="font-mono text-base font-semibold tabular-nums text-foreground" data-testid={testid}>
        {value}
      </div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  );
}
