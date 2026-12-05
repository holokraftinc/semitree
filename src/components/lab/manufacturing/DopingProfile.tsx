"use client";

import { useMemo, useState } from "react";
import { col, dopantProfiles, junctionDepth, SLICE_IZ, type FabState } from "@/lib/lab/fab/process";
import { sup } from "@/lib/lab/fab/flow";

const W = 300;
const H = 170;
const M = { l: 40, r: 10, t: 10, b: 30 };
const MAX_DEPTH = 300;
const LOG_MIN = 14;
const LOG_MAX = 21;
// Validated on the dark surface (#020617) with the dataviz palette checker.
// eslint-disable-next-line no-restricted-syntax -- data colour: donor series
const DONOR = "#257de0";
// eslint-disable-next-line no-restricted-syntax -- data colour: acceptor series
const ACCEPTOR = "#d28e05";

/** Simplified doping profile at the middle of the source: donors and acceptors vs depth (log scale). */
export function DopingProfile({ state, ix = 50 }: { state: FabState; ix?: number }) {
  const i = col(ix, SLICE_IZ);
  const depths = useMemo(() => Array.from({ length: 151 }, (_, k) => (k * MAX_DEPTH) / 150), []);
  const { donors, acceptors } = useMemo(() => dopantProfiles(state, i, depths), [state, i, depths]);
  const xj = useMemo(() => junctionDepth(state, i), [state, i]);
  const [hover, setHover] = useState<number | null>(null);
  const X = (d: number) => M.l + (d / MAX_DEPTH) * (W - M.l - M.r);
  const Y = (v: number) => {
    const l = Math.min(LOG_MAX, Math.max(LOG_MIN, Math.log10(Math.max(v, 1))));
    return M.t + ((LOG_MAX - l) / (LOG_MAX - LOG_MIN)) * (H - M.t - M.b);
  };
  const path = (vals: number[]) => vals.map((v, k) => `${k ? "L" : "M"}${X(depths[k]).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const hasDonors = donors.some((v) => v > 1e14);
  const fmt = (v: number) => (v < 1e14 ? `< 10${sup(14)}` : `${(v / 10 ** Math.floor(Math.log10(v))).toFixed(1)} × 10${sup(Math.floor(Math.log10(v)))}`);
  return (
    <figure className="space-y-1" data-testid="doping-profile">
      <figcaption className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Doping at the source (simplified)</figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Doping profile: ${hasDonors ? `n-type to ${xj.toFixed(0)} nm, then p-type substrate` : "p-type substrate only"}`}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          const d = ((x - M.l) / (W - M.l - M.r)) * MAX_DEPTH;
          setHover(d >= 0 && d <= MAX_DEPTH ? Math.round(d / 2) : null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[15, 17, 19, 21].map((l) => (
          <g key={l}>
            <line x1={M.l} x2={W - M.r} y1={Y(10 ** l)} y2={Y(10 ** l)} stroke="rgb(var(--border))" strokeWidth={0.5} />
            <text x={M.l - 4} y={Y(10 ** l) + 3} fontSize={8} fill="rgb(var(--muted-foreground))" textAnchor="end">
              10{sup(l)}
            </text>
          </g>
        ))}
        {[0, 100, 200, 300].map((d) => (
          <text key={d} x={X(d)} y={H - M.b + 11} fontSize={8} fill="rgb(var(--muted-foreground))" textAnchor="middle">
            {d}
          </text>
        ))}
        <text x={(M.l + W - M.r) / 2} y={H - 4} fontSize={8} fill="rgb(var(--muted-foreground))" textAnchor="middle">
          Depth below the surface (nm)
        </text>
        <text x={8} y={M.t + 4} fontSize={8} fill="rgb(var(--muted-foreground))">
          cm⁻³
        </text>
        <path d={path(acceptors)} fill="none" stroke={ACCEPTOR} strokeWidth={2} />
        {hasDonors && <path d={path(donors)} fill="none" stroke={DONOR} strokeWidth={2} />}
        {xj > 0 && (
          <g>
            <line x1={X(xj)} x2={X(xj)} y1={M.t} y2={H - M.b} stroke="rgb(var(--foreground))" strokeDasharray="3 3" strokeWidth={1} />
            <text x={X(xj) + 3} y={M.t + 9} fontSize={8} fill="rgb(var(--foreground))">
              junction {xj.toFixed(0)} nm
            </text>
          </g>
        )}
        {hover !== null && (
          <g>
            <line x1={X(depths[hover])} x2={X(depths[hover])} y1={M.t} y2={H - M.b} stroke="rgb(var(--muted-foreground))" strokeWidth={0.75} />
            {hasDonors && <circle cx={X(depths[hover])} cy={Y(donors[hover])} r={3} fill={DONOR} stroke="rgb(var(--card))" strokeWidth={1.5} />}
            <circle cx={X(depths[hover])} cy={Y(acceptors[hover])} r={3} fill={ACCEPTOR} stroke="rgb(var(--card))" strokeWidth={1.5} />
          </g>
        )}
      </svg>
      <ul className="flex flex-wrap gap-x-3 text-[11px] text-foreground/85">
        {hasDonors && (
          <li className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4" style={{ background: DONOR }} />
            Donors (n-type)
          </li>
        )}
        <li className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4" style={{ background: ACCEPTOR }} />
          Acceptors (boron, p-type)
        </li>
      </ul>
      <p className="text-[11px] text-muted-foreground" aria-live="polite">
        {hover !== null ? `At ${depths[hover].toFixed(0)} nm: donors ${fmt(donors[hover])}, acceptors ${fmt(acceptors[hover])} cm⁻³` : "Point at the chart to read values. Where the blue line is above the amber one the silicon is n-type."}
      </p>
    </figure>
  );
}
