"use client";

import { layoutNetwork, type GateType, type Level, type StageResult } from "@/lib/lab/logic";

/** Colours for signal levels in the dark lab. Values are always also written as text. */
export const LEVEL_COLOR: Record<string, string> = { "1": "rgb(var(--brand))", "0": "rgb(var(--muted-foreground))", X: "rgb(var(--danger))", Z: "rgb(var(--info))" };
export const levelColor = (v: Level | undefined) => LEVEL_COLOR[String(v ?? "X")];

/* ------------------------------- Gate symbol ------------------------------- */

/** Standard distinctive-shape gate symbol with live input and output wires. */
export function GateSymbol({ type, inputs, output, label }: { type: GateType; inputs: Level[]; output: Level; label?: string }) {
  const W = 260, H = 140, bx = 80, bw = 90, by = 25, bh = 90;
  const bubble = type === "NOT" || type === "NAND" || type === "NOR" || type === "XNOR";
  const orLike = type === "OR" || type === "NOR" || type === "XOR" || type === "XNOR";
  const inY = inputs.length === 1 ? [by + bh / 2] : [by + bh * 0.28, by + bh * 0.72];
  let body: string;
  if (type === "NOT") body = `M${bx},${by + 10} L${bx + bw - 14},${by + bh / 2} L${bx},${by + bh - 10} Z`;
  else if (orLike) body = `M${bx},${by} Q${bx + bw * 0.3},${by + bh / 2} ${bx},${by + bh} Q${bx + bw * 0.62},${by + bh} ${bx + bw},${by + bh / 2} Q${bx + bw * 0.62},${by} ${bx},${by} Z`;
  else body = `M${bx},${by} H${bx + bw / 2} A${bh / 2},${bh / 2} 0 0 1 ${bx + bw / 2},${by + bh} H${bx} Z`;
  const tip = type === "NOT" ? bx + bw - 14 : bx + bw;
  const outX0 = bubble ? tip + 12 : tip;
  // Input wires end on the gate's back edge (the curved edge for OR-type gates: a quadratic with its control point at mid-height).
  const inEnd = (y: number) => {
    if (!orLike) return bx;
    const t = (y - by) / bh;
    return bx + 2 * t * (1 - t) * 0.3 * bw - (type === "XOR" || type === "XNOR" ? 10 : 0);
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-md" role="img" aria-label={`${type} gate: inputs ${inputs.join(", ")}, output ${output}`} data-testid="gate-symbol">
      {inputs.map((v, i) => (
        <g key={i}>
          <line x1={20} x2={inEnd(inY[i])} y1={inY[i]} y2={inY[i]} stroke={levelColor(v)} strokeWidth={3} />
          <text x={8} y={inY[i] + 4} fontSize={12} fill="rgb(var(--foreground))" fontWeight={600}>
            {String.fromCharCode(65 + i)}
          </text>
          <text x={28} y={inY[i] - 6} fontSize={11} fill={levelColor(v)} fontFamily="ui-monospace, monospace">
            {String(v)}
          </text>
        </g>
      ))}
      {(type === "XOR" || type === "XNOR") && <path d={`M${bx - 10},${by} Q${bx + bw * 0.3 - 10},${by + bh / 2} ${bx - 10},${by + bh}`} fill="none" stroke="rgb(var(--foreground) / 0.85)" strokeWidth={2.5} />}
      <path d={body} fill="rgb(var(--card))" stroke="rgb(var(--foreground) / 0.85)" strokeWidth={2.5} strokeLinejoin="round" />
      {bubble && <circle cx={tip + 6} cy={by + bh / 2} r={6} fill="rgb(var(--card))" stroke="rgb(var(--foreground) / 0.85)" strokeWidth={2.5} />}
      <text x={bx + (type === "NOT" ? 20 : bw * 0.36)} y={by + bh / 2 + 4} fontSize={12} fill="rgb(var(--muted-foreground))" textAnchor="middle">
        {label ?? type}
      </text>
      <line x1={outX0} x2={W - 30} y1={by + bh / 2} y2={by + bh / 2} stroke={levelColor(output)} strokeWidth={3} />
      <text x={W - 24} y={by + bh / 2 + 4} fontSize={12} fill="rgb(var(--foreground))" fontWeight={600}>
        Y
      </text>
      <text x={W - 50} y={by + bh / 2 - 8} fontSize={11} fill={levelColor(output)} fontFamily="ui-monospace, monospace">
        {String(output)}
      </text>
    </svg>
  );
}

/* --------------------------- Transistor schematic -------------------------- */

const CW = 58, CH = 54;

/** One CMOS stage: VDD, pull-up pMOS network, output node, pull-down nMOS network, ground. */
export function StageSchematic({ result, signals, highlight }: { result: StageResult; signals: Record<string, Level>; highlight: boolean }) {
  const { stage } = result;
  const up = layoutNetwork(stage.pullUp), down = layoutNetwork(stage.pullDown);
  const cols = Math.max(up.cols, down.cols);
  const width = cols * CW + 70;
  const ox = (n: typeof up) => 18 + ((cols - n.cols) * CW) / 2;
  const yVdd = 22, yUp = 34, yOut = yUp + up.rows * CH + 22, yDown = yOut + 22, yGnd = yDown + down.rows * CH + 12;
  const H = yGnd + 22;
  const upOx = ox(up), downOx = ox(down);
  const hot = (on: boolean) => (highlight && on ? "rgb(var(--brand))" : "rgb(var(--muted-foreground) / 0.7)");
  const outX = width - 22;
  return (
    <figure className="min-w-0" data-testid={`stage-${stage.out}`}>
      <svg viewBox={`0 0 ${width} ${H}`} style={{ width, maxWidth: "100%" }} role="img" aria-label={`${stage.label}: output ${stage.out} = ${String(result.value)}. Pull-up ${result.pullUpOn ? "conducts" : "off"}, pull-down ${result.pullDownOn ? "conducts" : "off"}.`}>
        {/* Rails */}
        <line x1={10} x2={width - 10} y1={yVdd} y2={yVdd} stroke={hot(result.pullUpOn)} strokeWidth={2} />
        <text x={10} y={yVdd - 7} fontSize={10} fill="rgb(var(--muted-foreground))">
          VDD (1)
        </text>
        <line x1={10} x2={width - 10} y1={yGnd} y2={yGnd} stroke={hot(result.pullDownOn)} strokeWidth={2} />
        <text x={10} y={yGnd + 14} fontSize={10} fill="rgb(var(--muted-foreground))">
          GND (0)
        </text>
        <Net layout={up} ox={upOx} oy={yUp} polarity="p" result={result} signals={signals} highlight={highlight} on={result.pullUpOn} />
        <Net layout={down} ox={downOx} oy={yDown} polarity="n" result={result} signals={signals} highlight={highlight} on={result.pullDownOn} />
        {/* Terminals to rails and to the output node */}
        <line x1={upOx + up.top * CW} x2={upOx + up.top * CW} y1={yVdd} y2={yUp} stroke={hot(result.pullUpOn)} strokeWidth={2} />
        <line x1={upOx + up.bottom * CW} x2={upOx + up.bottom * CW} y1={yUp + up.rows * CH} y2={yOut} stroke={hot(result.pullUpOn)} strokeWidth={2} />
        <line x1={downOx + down.top * CW} x2={downOx + down.top * CW} y1={yOut} y2={yDown} stroke={hot(result.pullDownOn)} strokeWidth={2} />
        <line x1={downOx + down.bottom * CW} x2={downOx + down.bottom * CW} y1={yDown + down.rows * CH} y2={yGnd} stroke={hot(result.pullDownOn)} strokeWidth={2} />
        <line x1={Math.min(upOx + up.bottom * CW, downOx + down.top * CW)} x2={outX} y1={yOut} y2={yOut} stroke={levelColor(result.value)} strokeWidth={2.5} />
        <circle cx={outX} cy={yOut} r={4} fill={levelColor(result.value)} />
        <text x={outX - 2} y={yOut - 8} fontSize={11} fill="rgb(var(--foreground))" textAnchor="end" fontWeight={600}>
          {stage.out} = {String(result.value)}
        </text>
      </svg>
      <figcaption className="mt-1 text-[11px] text-muted-foreground">{stage.label}</figcaption>
    </figure>
  );
}

function Net({
  layout,
  ox,
  oy,
  polarity,
  result,
  signals,
  highlight,
  on,
}: {
  layout: ReturnType<typeof layoutNetwork>;
  ox: number;
  oy: number;
  polarity: "p" | "n";
  result: StageResult;
  signals: Record<string, Level>;
  highlight: boolean;
  on: boolean;
}) {
  const wire = highlight && on ? "rgb(var(--brand))" : "rgb(var(--muted-foreground) / 0.7)";
  return (
    <g>
      {layout.vertical.map(([x, y0, y1], i) => (
        <line key={`v${i}`} x1={ox + x * CW} x2={ox + x * CW} y1={oy + y0 * CH} y2={oy + y1 * CH} stroke={wire} strokeWidth={2} />
      ))}
      {layout.horizontal.map(([y, x0, x1], i) => (
        <line key={`h${i}`} x1={ox + x0 * CW} x2={ox + x1 * CW} y1={oy + y * CH} y2={oy + y * CH} stroke={wire} strokeWidth={2} />
      ))}
      {layout.fets.map((f) => {
        const cx = ox + (f.col + 0.5) * CW, top = oy + f.row * CH, bot = top + CH;
        const isOn = result.onIds.has(f.id), onPath = result.pathIds.has(f.id);
        const col = highlight && onPath ? "rgb(var(--brand))" : isOn ? "rgb(var(--foreground) / 0.85)" : "rgb(var(--muted-foreground) / 0.7)";
        const g = signals[f.gate];
        return (
          <g key={f.id} data-testid={`fet-${f.id}`} data-state={onPath ? "path" : isOn ? "on" : "off"}>
            <title>{`${polarity === "p" ? "pMOS" : "nMOS"} ${f.id}, gate ${f.gate} = ${String(g)}: ${isOn ? "switched on" : "off"}${onPath ? ", carrying the output" : ""}`}</title>
            <polyline points={`${cx},${top} ${cx},${top + 15} ${cx + 9},${top + 15}`} fill="none" stroke={col} strokeWidth={2} />
            <polyline points={`${cx + 9},${bot - 15} ${cx},${bot - 15} ${cx},${bot}`} fill="none" stroke={col} strokeWidth={2} />
            <line x1={cx + 9} x2={cx + 9} y1={top + 11} y2={bot - 11} stroke={col} strokeWidth={3} />
            <line x1={cx + 15} x2={cx + 15} y1={top + 15} y2={bot - 15} stroke="rgb(var(--foreground) / 0.85)" strokeWidth={2} />
            {polarity === "p" && <circle cx={cx + 19} cy={(top + bot) / 2} r={3.2} fill="rgb(var(--card))" stroke="rgb(var(--foreground) / 0.85)" strokeWidth={1.5} />}
            <line x1={polarity === "p" ? cx + 22 : cx + 15} x2={cx + 28} y1={(top + bot) / 2} y2={(top + bot) / 2} stroke={levelColor(g)} strokeWidth={2} />
            <text x={cx + 30} y={(top + bot) / 2 + 4} fontSize={10.5} fill={levelColor(g)} fontWeight={600}>
              {f.gate}
            </text>
          </g>
        );
      })}
    </g>
  );
}
