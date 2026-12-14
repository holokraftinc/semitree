"use client";

/**
 * Details of the gate (or port, or overview group) the learner tapped: what the cell is, what each pin does, what
 * it is wired to, and which source lines it came from, with how sure that link is.
 */
import { cn } from "@/lib/utils/cn";
import { classify } from "../synthesis/statistics";
import type { CellMapping, NodeInfo, PinInfo, SrcRange } from "./diagram-types";

export interface GateInspectorProps {
  node: NodeInfo;
  nodes: NodeInfo[];
  /** Source mapping of the cell (cells), or the combined mapping of a group's cells. */
  mapping: CellMapping | null;
  onSelectNode: (index: number) => void;
  onShowLines: () => void;
  onClose: () => void;
}

const ROLE_TONE: Record<PinInfo["role"], string> = {
  data: "text-muted-foreground",
  clock: "text-info",
  reset: "text-danger",
  set: "text-danger",
  enable: "text-warning",
  select: "text-warning",
  load: "text-warning",
};

export function rangesText(ranges: SrcRange[]): string {
  const parts = ranges.map((r) => (r.startLine === r.endLine ? `${r.startLine}` : `${r.startLine}–${r.endLine}`));
  return `${ranges.length === 1 && ranges[0].startLine === ranges[0].endLine ? "line" : "lines"} ${parts.join(", ")}`;
}

export function GateInspector({ node, nodes, mapping, onSelectNode, onShowLines, onClose }: GateInspectorProps) {
  const peerLabel = (i: number) => {
    const n = nodes[i];
    if (!n) return "?";
    return n.kind === "cell" ? n.label : n.kind === "constant" ? n.label : n.label;
  };
  return (
    <div className="space-y-2 text-xs" data-testid="gd-inspector" data-node={node.index} data-kind={node.kind} data-type={node.type ?? ""}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground" data-testid="gd-inspector-title">
            {node.label}
          </p>
          {node.type && (
            <p className="text-muted-foreground">
              <code>{node.type}</code>
              {node.cls ? ` · ${node.cls}` : ""}
            </p>
          )}
        </div>
        <button type="button" className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted" onClick={onClose} aria-label="Close details" data-testid="gd-inspector-close">
          ✕
        </button>
      </div>
      <p className="text-muted-foreground">{node.description}</p>

      {node.kind === "group" && node.memberTypes && (
        <table className="w-full" data-testid="gd-group-types">
          <tbody>
            {Object.entries(node.memberTypes)
              .sort((a, b) => b[1] - a[1])
              .map(([t, c]) => (
                <tr key={t} className="border-b border-border/60 last:border-0">
                  <td className="py-0.5 pr-2 text-foreground">
                    {classify(t).label} <code className="text-muted-foreground">{t}</code>
                  </td>
                  <td className="py-0.5 text-right font-mono tabular-nums">{c}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}

      {node.pins.length > 0 && node.kind === "cell" && (
        <div>
          <p className="font-semibold uppercase tracking-wide text-muted-foreground">Pins</p>
          <ul className="mt-1 space-y-1.5" data-testid="gd-pins">
            {node.pins.map((p) => (
              <li key={p.name} className="rounded-md border border-border px-2 py-1" data-testid="gd-pin" data-pin={p.name} data-dir={p.dir} data-role={p.role}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono font-semibold text-foreground">
                    {p.inverted ? "○" : ""}
                    {p.name}
                  </span>
                  <span className={cn("text-[11px]", ROLE_TONE[p.role])}>{p.dir === "in" ? "input" : "output"}</span>
                </div>
                <p className="text-muted-foreground">{p.meaning}</p>
                <p className="mt-0.5 text-foreground">
                  {p.constant !== null ? (
                    <>Tied to constant {p.constant}</>
                  ) : (
                    <>
                      {p.dir === "in" ? "From " : "To "}
                      {p.peers.length === 0 && <span className="text-muted-foreground">nothing</span>}
                      {p.peers.slice(0, 8).map((q, i) => (
                        <span key={i}>
                          {i > 0 && ", "}
                          <button type="button" className="underline underline-offset-2 hover:text-brand" onClick={() => onSelectNode(q.node)} data-testid="gd-peer">
                            {peerLabel(q.node)}
                            {nodes[q.node]?.kind === "cell" ? ` (${q.pin})` : ""}
                          </button>
                        </span>
                      ))}
                      {p.peers.length > 8 && ` and ${p.peers.length - 8} more`}
                      {p.net && <span className="text-muted-foreground"> · wire {p.net}</span>}
                    </>
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(node.kind === "cell" || node.kind === "group") && (
        <div className="rounded-md bg-muted/50 px-2 py-1.5" data-testid="gd-source" data-confidence={mapping?.confidence ?? "none"}>
          <p className="font-semibold text-foreground">Source</p>
          {mapping && mapping.ranges.length > 0 ? (
            <>
              <p className="text-foreground">
                {rangesText(mapping.ranges)}{" "}
                <button type="button" className="ml-1 underline underline-offset-2 hover:text-brand" onClick={onShowLines} data-testid="gd-show-lines">
                  Show in code
                </button>
              </p>
              {mapping.confidence === "exact" ? (
                <p className="text-muted-foreground">Synthesis recorded this location on the cell itself.</p>
              ) : (
                <p className="text-muted-foreground" data-testid="gd-approx-note">
                  Approximate. Gate mapping rebuilt this logic and dropped the source location, so Semitree traced it back by comparing the netlist before and after optimisation. Optimisation can merge logic from several lines into one gate and spread one line over many gates, so this is where the gate&apos;s logic comes from, not a one-to-one match.
                </p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground" data-testid="gd-no-source">
              No source line. Synthesis didn&apos;t keep a location for this logic (common after state-machine re-encoding or arithmetic mapping), and it couldn&apos;t be traced reliably, so none is shown.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
