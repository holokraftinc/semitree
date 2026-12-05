"use client";

import { useMemo, useState } from "react";
import { DEFAULT_DEVICE, formatCurrent, outputCurve, transferCurve, VOLTAGE_RANGE, type OperatingPoint } from "@/lib/lab/switching";
import { LabButton } from "../engine/ui";

/**
 * Educational I–V graph. Output view: a family of Id–Vds curves for fixed
 * gate voltages (one sequential blue ramp, darker = lower Vgs) plus the
 * curve for the current gate voltage in amber. Transfer view: Id–Vgs at the
 * current drain voltage, on a linear or log axis.
 */

const FAMILY = [0.4, 0.6, 0.8, 1.0, 1.2];
// Ordinal blue ramp for the dark surface (validated reference ramp, steps 600 → 150).
// eslint-disable-next-line no-restricted-syntax -- data colours: one per curve
const RAMP = ["#1757ac", "#257de0", "#519ced", "#84b9f3", "#b6d5f8"];
// eslint-disable-next-line no-restricted-syntax -- data colour: current marker
const CURRENT = "#d28e05"; // validated dark yellow slot, distinct from the blue ramp
const W = 320, H = 220, M = { l: 56, r: 40, t: 12, b: 34 };

type View = "output" | "transfer";

export function IvChart({ op, vgsNow, vdsNow }: { op: OperatingPoint; vgsNow: number; vdsNow: number }) {
  const [view, setView] = useState<View>("output");
  const [log, setLog] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const vmax = VOLTAGE_RANGE.max;

  const data = useMemo(() => {
    if (view === "output") {
      return { family: FAMILY.map((v) => ({ v, pts: outputCurve(v) })), current: outputCurve(Math.max(0, vgsNow)) };
    }
    return { family: [], current: transferCurve(Math.max(0, vdsNow)) };
  }, [view, vgsNow, vdsNow]);

  const allY = [...data.family.flatMap((f) => f.pts.map((p) => p[1])), ...data.current.map((p) => p[1])];
  const ymaxLin = Math.max(1e-6, ...allY) * 1.08;
  const useLog = view === "transfer" && log;
  const yMinLog = 1e-12, yMaxLog = Math.max(1e-6, ...allY) * 3;
  const x = (v: number) => M.l + (v / vmax) * (W - M.l - M.r);
  const y = (i: number) => {
    if (useLog) {
      const l = Math.log10(Math.max(yMinLog, i));
      return H - M.b - ((l - Math.log10(yMinLog)) / (Math.log10(yMaxLog) - Math.log10(yMinLog))) * (H - M.t - M.b);
    }
    return H - M.b - (i / ymaxLin) * (H - M.t - M.b);
  };
  const path = (pts: Array<[number, number]>) => pts.map(([a, b], k) => `${k ? "L" : "M"}${x(a).toFixed(1)},${y(b).toFixed(1)}`).join("");
  const yTicks = useLog ? [-12, -10, -8, -6, -4].map((e) => 10 ** e).filter((t) => t <= yMaxLog) : niceTicks(ymaxLin);
  const xTicks = [0, 0.3, 0.6, 0.9, 1.2];
  const opX = view === "output" ? Math.abs(op.vds) : op.vgs;
  const opY = Math.abs(op.id);
  const hoverPt = hover !== null ? data.current[Math.round((hover / vmax) * (data.current.length - 1))] : null;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    setHover(Math.min(vmax, Math.max(0, fx * vmax)));
  };

  return (
    <section className="space-y-2 p-3" aria-label="Current–voltage graph" data-testid="iv-chart">
      <div className="flex flex-wrap items-center gap-1">
        <h2 className="mr-auto text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">I–V graph (educational)</h2>
        <LabButton className="h-6 px-2 text-[11px]" active={view === "output"} onClick={() => setView("output")}>
          Id–Vds
        </LabButton>
        <LabButton className="h-6 px-2 text-[11px]" active={view === "transfer"} onClick={() => setView("transfer")}>
          Id–Vgs
        </LabButton>
        {view === "transfer" && (
          <LabButton className="h-6 px-2 text-[11px]" active={log} onClick={() => setLog(!log)} aria-pressed={log}>
            Log
          </LabButton>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={view === "output" ? "Drain current against drain–source voltage for several gate voltages" : "Drain current against gate–source voltage at the current drain voltage"}>
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} stroke="rgb(var(--border))" strokeWidth={1} />
            <text x={M.l - 4} y={y(t) + 3} textAnchor="end" fontSize={9} fill="rgb(var(--muted-foreground))">
              {formatCurrent(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - M.b + 12} textAnchor="middle" fontSize={9} fill="rgb(var(--muted-foreground))">
            {t.toFixed(1)}
          </text>
        ))}
        <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} stroke="rgb(var(--muted-foreground) / 0.7)" />
        <text transform={`translate(10,${M.t + (H - M.t - M.b) / 2}) rotate(-90)`} textAnchor="middle" fontSize={10} fill="rgb(var(--foreground) / 0.85)">
          Drain current Id{useLog ? " (log)" : ""}
        </text>
        <text x={(M.l + W - M.r) / 2} y={H - 4} textAnchor="middle" fontSize={10} fill="rgb(var(--foreground) / 0.85)">
          {view === "output" ? "Drain–source voltage Vds (V)" : "Gate–source voltage Vgs (V)"}
        </text>
        {view === "transfer" && (
          <g>
            <line x1={x(DEFAULT_DEVICE.vth)} x2={x(DEFAULT_DEVICE.vth)} y1={M.t} y2={H - M.b} stroke="rgb(var(--muted-foreground))" strokeDasharray="3 3" />
            <text x={x(DEFAULT_DEVICE.vth) + 3} y={M.t + 9} fontSize={9} fill="rgb(var(--muted-foreground))">
              Vth
            </text>
          </g>
        )}
        {data.family.map((f, k) => (
          <g key={f.v}>
            <path d={path(f.pts)} fill="none" stroke={RAMP[k]} strokeWidth={2} strokeLinejoin="round" />
            <text x={W - M.r + 4} y={y(f.pts[f.pts.length - 1][1]) + 3} fontSize={9} fill="rgb(var(--foreground) / 0.85)">
              {f.v.toFixed(1)} V
            </text>
          </g>
        ))}
        <path d={path(data.current)} fill="none" stroke={CURRENT} strokeWidth={2} strokeLinejoin="round" data-testid="iv-current" />
        {/* Operating point: 8 px marker with a surface ring. */}
        <circle cx={x(Math.min(vmax, opX))} cy={y(Math.max(useLog ? yMinLog : 0, opY))} r={5} fill={CURRENT} stroke="rgb(var(--card))" strokeWidth={2} data-testid="iv-point" />
        {hoverPt && (
          <g pointerEvents="none">
            <line x1={x(hoverPt[0])} x2={x(hoverPt[0])} y1={M.t} y2={H - M.b} stroke="rgb(var(--muted-foreground))" />
            <circle cx={x(hoverPt[0])} cy={y(Math.max(useLog ? yMinLog : 0, hoverPt[1]))} r={4} fill="rgb(var(--card))" stroke={CURRENT} strokeWidth={2} />
          </g>
        )}
        <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground/85" aria-label="Legend">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 rounded" style={{ background: CURRENT }} />
          {view === "output" ? `Your Vgs (${vgsNow.toFixed(2)} V)` : `Your Vds (${vdsNow.toFixed(2)} V)`}
        </span>
        {view === "output" && (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: `linear-gradient(90deg, ${RAMP[0]}, ${RAMP[4]})` }} />
            Fixed Vgs 0.4–1.2 V (lighter = higher)
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: CURRENT }} />
          Operating point
        </span>
      </div>
      <p className="min-h-4 font-mono text-[11px] text-foreground/85" aria-live="polite">
        {hoverPt ? `${view === "output" ? "Vds" : "Vgs"} = ${hoverPt[0].toFixed(2)} V → Id = ${formatCurrent(hoverPt[1])}` : `Now: Id = ${formatCurrent(op.id)}`}
      </p>
      <details className="text-[11px] text-muted-foreground">
        <summary className="cursor-pointer">Show values as a table</summary>
        <table className="mt-1 w-full font-mono">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="font-normal">{view === "output" ? "Vds (V)" : "Vgs (V)"}</th>
              <th className="font-normal">Id</th>
            </tr>
          </thead>
          <tbody>
            {data.current.filter((_, k) => k % 5 === 0).map(([a, b]) => (
              <tr key={a}>
                <td>{a.toFixed(2)}</td>
                <td>{formatCurrent(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function niceTicks(max: number): number[] {
  const step0 = max / 4;
  const p = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let t = 0; t <= max + 1e-18; t += step) out.push(t);
  return out;
}
