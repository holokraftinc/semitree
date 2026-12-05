"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLabLaunch } from "@/components/learn/LabLaunch";
import {
  canConnect,
  circuitTruthTable,
  clonePreset,
  evaluate,
  hasOutput,
  inputCount,
  inputPortPos,
  isCircuit,
  newId,
  outputPortPos,
  PART_H,
  PART_W,
  PRESETS,
  type Circuit,
  validateCircuit,
  type Part,
  type PartKind,
} from "@/lib/lab/circuit";
import { GATE_TYPES, type Bit, type Level } from "@/lib/lab/logic";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { LabNav, PanelHeading } from "./LabNav";
import { levelColor } from "./LogicSchematics";
import { LabCompanion, SpecTable, useLesson } from "./LabCompanion";
import { CIRCUIT_GUIDE, type CircuitAction } from "@/lib/labs/electronicsGuide";

// eslint-disable-next-line no-restricted-syntax -- data colours: a lit lamp is yellow in both themes
const LAMP_ON = { fill: "#fde68a", stroke: "#fbbf24", text: "#78350f" };

const VIEW_W = 900, VIEW_H = 520, GRID = 20;
const STORE_KEY = "semitree.circuit-builder.v1";

type Selection = { kind: "part" | "wire"; id: string } | null;

function hasCycle(c: Circuit): boolean {
  const next = new Map<string, string[]>();
  for (const w of c.wires) next.set(w.from, [...(next.get(w.from) ?? []), w.to]);
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    for (const n of next.get(id) ?? []) if (visit(n)) return true;
    state.set(id, 2);
    return false;
  };
  return c.parts.some((p) => visit(p.id));
}

function loadSaved(): Circuit {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (isCircuit(v)) return v;
  } catch {
    /* storage unavailable: start from a preset */
  }
  return clonePreset(PRESETS[0]);
}

const KIND_LABEL: Record<string, string> = { input: "Switch", output: "LED" };

export function CircuitBuilder() {
  const launch = useLabLaunch();
  const [circuit, setCircuit] = useState<Circuit>(() => clonePreset(PRESETS[0]));
  const [presetId, setPresetId] = useState<string>(PRESETS[0].id);
  const [prev, setPrev] = useState<Record<string, Level>>({});
  const [undo, setUndo] = useState<Circuit[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [pointer, setPointer] = useState<[number, number] | null>(null);
  const [sel, setSel] = useState<Selection>(null);
  const [message, setMessage] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean; startX: number; startY: number } | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    // A lesson link names a preset; it wins over the circuit saved in this browser.
    const asked = PRESETS.find((p) => p.id === launch.preset);
    if (asked) {
      setCircuit(clonePreset(asked));
      setPresetId(asked.id);
    } else setCircuit(loadSaved());
  }, [launch.preset]);
  useEffect(() => {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(circuit));
    } catch {
      /* ignore */
    }
  }, [circuit]);

  const result = useMemo(() => evaluate(circuit, prev), [circuit, prev]);
  // Carry gate outputs forward so latches remember their state.
  useEffect(() => {
    const same = Object.keys(result.values).every((k) => prev[k] === result.values[k]) && Object.keys(prev).length === Object.keys(result.values).length;
    if (!same) setPrev(result.values);
  }, [result, prev]);
  const cyclic = useMemo(() => hasCycle(circuit), [circuit]);
  const table = useMemo(() => (cyclic ? null : circuitTruthTable(circuit)), [circuit, cyclic]);

  const change = useCallback((next: Circuit | ((c: Circuit) => Circuit)) => {
    setCircuit((c) => {
      setUndo((u) => [...u.slice(-19), c]);
      return typeof next === "function" ? next(c) : next;
    });
  }, []);

  const toSvg = (e: { clientX: number; clientY: number }): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [0, 0];
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = svg.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return [p.x, p.y];
  };

  const addPart = (kind: PartKind) => {
    const count = circuit.parts.length;
    const x = 40 + ((count * 120) % (VIEW_W - 160));
    const y = 40 + (Math.floor((count * 120) / (VIEW_W - 160)) * 90) % (VIEW_H - 100);
    const n = circuit.parts.filter((p) => p.kind === kind).length + 1;
    const part: Part = { id: newId(kind === "input" ? "in" : kind === "output" ? "out" : "g"), kind, x, y, label: kind === "input" ? String.fromCharCode(64 + Math.min(26, n)) : kind === "output" ? `Out ${n}` : undefined, ...(kind === "input" ? { value: 0 as Bit } : {}) };
    change((c) => ({ ...c, parts: [...c.parts, part] }));
    setSel({ kind: "part", id: part.id });
    setMessage(`Added ${KIND_LABEL[kind] ?? kind}. Drag it into place, then wire its ports.`);
  };

  const removeSelected = useCallback(() => {
    if (!sel) return;
    if (sel.kind === "wire") change((c) => ({ ...c, wires: c.wires.filter((w) => w.id !== sel.id) }));
    else change((c) => ({ parts: c.parts.filter((p) => p.id !== sel.id), wires: c.wires.filter((w) => w.from !== sel.id && w.to !== sel.id) }));
    setSel(null);
  }, [sel, change]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "Escape") {
        setPending(null);
        setSel(null);
      } else if ((e.key === "Delete" || e.key === "Backspace") && sel) {
        e.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, removeSelected]);

  const toggle = (id: string) => change((c) => ({ ...c, parts: c.parts.map((p) => (p.id === id ? { ...p, value: (p.value ? 0 : 1) as Bit } : p)) }));

  const startWire = (id: string) => {
    setPending(id);
    setMessage("Now click an input port (left side) to connect. Esc cancels.");
  };
  const finishWire = (to: string, port: number) => {
    if (!pending) return;
    const why = canConnect(circuit, pending, to, port);
    if (why) {
      setMessage(why);
      return;
    }
    change((c) => ({ ...c, wires: [...c.wires, { id: newId("w"), from: pending, to, port }] }));
    setPending(null);
    setMessage("Connected.");
  };

  const onPartDown = (e: React.PointerEvent, p: Part) => {
    e.stopPropagation();
    const [x, y] = toSvg(e);
    drag.current = { id: p.id, dx: x - p.x, dy: y - p.y, moved: false, startX: x, startY: y };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const [x, y] = toSvg(e);
    if (pending) setPointer([x, y]);
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(x - d.startX, y - d.startY) < 4) return;
    if (!d.moved) {
      d.moved = true;
      setUndo((u) => [...u.slice(-19), circuit]);
    }
    const nx = Math.max(0, Math.min(VIEW_W - PART_W, Math.round((x - d.dx) / GRID) * GRID));
    const ny = Math.max(0, Math.min(VIEW_H - PART_H, Math.round((y - d.dy) / GRID) * GRID));
    setCircuit((c) => ({ ...c, parts: c.parts.map((p) => (p.id === d.id ? { ...p, x: nx, y: ny } : p)) }));
  };
  const onPartUp = (p: Part) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) {
      setSel({ kind: "part", id: p.id });
      if (p.kind === "input") toggle(p.id);
    }
  };

  const issues = useMemo(() => validateCircuit(circuit), [circuit]);
  const lesson = useLesson(CIRCUIT_GUIDE, (a: CircuitAction) => loadPreset(a.preset));

  const loadPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    change(clonePreset(p));
    setPrev({});
    setPresetId(id);
    setSel(null);
    setPending(null);
    setMessage(p.description);
  };

  const preset = PRESETS.find((p) => p.id === presetId);
  const partById = new Map(circuit.parts.map((p) => [p.id, p]));
  const outputs = circuit.parts.filter((p) => p.kind === "output");

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-background text-foreground">
      <LabNav current="circuits" note="Logic-level simulation of 0/1 signals: not an electrical (voltage, current, timing) simulator." />
      <div className="grid flex-1 lg:grid-cols-[15rem_minmax(0,1fr)_17rem]">
        <aside className="space-y-4 border-b border-border p-3 lg:border-b-0 lg:border-r" aria-label="Parts and circuits">
          <section>
            <PanelHeading>Start from</PanelHeading>
            <select value={presetId} onChange={(e) => loadPreset(e.target.value)} aria-label="Circuit" className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-xs text-foreground" data-testid="preset-select">
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {preset && <p className="mt-1 text-[11px] text-muted-foreground">{preset.description}</p>}
          </section>
          <section>
            <PanelHeading>Add a part</PanelHeading>
            <div className="grid grid-cols-3 gap-1">
              <LabButton className="text-[11px]" onClick={() => addPart("input")} data-testid="add-input">
                Switch
              </LabButton>
              <LabButton className="text-[11px]" onClick={() => addPart("output")} data-testid="add-output">
                LED
              </LabButton>
              {GATE_TYPES.map((t) => (
                <LabButton key={t} className="text-[11px]" onClick={() => addPart(t)} data-testid={`add-${t}`}>
                  {t}
                </LabButton>
              ))}
            </div>
          </section>
          <section>
            <PanelHeading>Edit</PanelHeading>
            <div className="flex flex-wrap gap-1">
              <LabButton className="text-[11px]" disabled={!sel} onClick={removeSelected} data-testid="delete">
                Delete {sel?.kind ?? ""}
              </LabButton>
              <LabButton
                className="text-[11px]"
                disabled={undo.length === 0}
                onClick={() => {
                  setUndo((u) => {
                    const last = u[u.length - 1];
                    if (last) setCircuit(last);
                    return u.slice(0, -1);
                  });
                }}
              >
                Undo
              </LabButton>
            </div>
          </section>
          <section className="space-y-1 text-[11px] text-muted-foreground">
            <PanelHeading>How to</PanelHeading>
            <p>Drag parts to move them. Click a switch to flip it.</p>
            <p>Click a part&apos;s output port (right), then an input port (left), to add a wire. Click a wire or part, then Delete, to remove it.</p>
          </section>
        </aside>

        <main className="min-w-0 p-3" aria-label="Circuit canvas">
          <p className="mb-2 min-h-5 text-xs text-foreground/85" role="status" aria-live="polite" data-testid="builder-message">
            {message ?? "Build a circuit, or pick one to start from."}
          </p>
          <div className="overflow-x-auto rounded-lg border border-border bg-background">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              className="block w-full min-w-[640px] select-none"
              style={{ touchAction: "none" }}
              onPointerMove={onMove}
              onPointerDown={() => {
                setSel(null);
                if (pending) {
                  setPending(null);
                  setMessage("Wire cancelled.");
                }
              }}
              role="application"
              aria-label="Circuit canvas"
              data-testid="canvas"
            >
              <defs>
                <pattern id="grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
                  <circle cx={1} cy={1} r={1} fill="rgb(var(--border))" />
                </pattern>
              </defs>
              <rect width={VIEW_W} height={VIEW_H} fill="url(#grid)" />
              {circuit.wires.map((w) => {
                const a = partById.get(w.from), z = partById.get(w.to);
                if (!a || !z) return null;
                const [ox, oy] = outputPortPos();
                const [ix, iy] = inputPortPos(z.kind, w.port);
                const x1 = a.x + ox, y1 = a.y + oy, x2 = z.x + ix, y2 = z.y + iy;
                const mid = Math.max(40, Math.abs(x2 - x1) / 2);
                const d = `M${x1},${y1} C${x1 + mid},${y1} ${x2 - mid},${y2} ${x2},${y2}`;
                const v = result.wires[w.id];
                const selected = sel?.kind === "wire" && sel.id === w.id;
                return (
                  <g key={w.id} data-testid={`wire-${w.from}-${w.to}-${w.port}`} data-value={String(v)}>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={14} className="cursor-pointer" onPointerDown={(e) => { e.stopPropagation(); setSel({ kind: "wire", id: w.id }); }} />
                    <path d={d} fill="none" stroke={levelColor(v)} strokeWidth={selected ? 4.5 : 2.5} pointerEvents="none" strokeDasharray={v === "X" ? "5 4" : undefined} />
                  </g>
                );
              })}
              {pending && pointer && partById.get(pending) && (
                <line x1={partById.get(pending)!.x + PART_W} y1={partById.get(pending)!.y + PART_H / 2} x2={pointer[0]} y2={pointer[1]} stroke="rgb(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth={2} pointerEvents="none" />
              )}
              {circuit.parts.map((p) => (
                <PartView
                  key={p.id}
                  part={p}
                  value={result.values[p.id]}
                  selected={sel?.kind === "part" && sel.id === p.id}
                  pending={pending}
                  onDown={(e) => onPartDown(e, p)}
                  onUp={() => onPartUp(p)}
                  onToggle={() => toggle(p.id)}
                  onOutPort={() => startWire(p.id)}
                  onInPort={(port) => finishWire(p.id, port)}
                  onSelect={() => setSel({ kind: "part", id: p.id })}
                />
              ))}
            </svg>
          </div>
          {!result.stable && <p className="mt-2 text-xs text-danger" role="alert">This circuit never settles: a signal keeps feeding back and flipping (an oscillator). Changing gates are shown as unknown (X).</p>}
        </main>

        <aside className="space-y-4 border-t border-border p-3 lg:border-l lg:border-t-0" aria-label="Outputs and truth table">
          <LabCompanion guide={CIRCUIT_GUIDE} nav={lesson} specs={<CircuitSpecs />} className="-mx-3 -mt-3" />
          <ConnectionCheck issues={issues} onPick={(id) => id && setSel({ kind: "part", id })} />
          <section>
            <PanelHeading>Outputs</PanelHeading>
            {outputs.length === 0 ? (
              <p className="text-xs text-muted-foreground">Add an LED and wire it to see an output.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {outputs.map((o) => (
                  <li key={o.id} className="flex items-center justify-between" data-testid={`output-${o.id}`}>
                    <span className="text-foreground/85">{o.label ?? "LED"}</span>
                    <span className="font-mono font-semibold" style={{ color: levelColor(result.values[o.id]) }}>
                      {result.values[o.id] === "Z" ? "not connected" : String(result.values[o.id])}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <PanelHeading>Truth table</PanelHeading>
            {cyclic ? (
              <p className="text-xs text-muted-foreground">This circuit has feedback, so it can remember: its outputs depend on what happened before, not only on the switches now. A truth table can&apos;t describe it. Try the switches in sequence instead.</p>
            ) : table ? (
              <table className="w-full text-center font-mono text-xs" data-testid="circuit-truth-table">
                <thead className="text-muted-foreground">
                  <tr>
                    {table.inputs.map((i) => (
                      <th key={i.id} className="px-1 py-1 font-medium">
                        {i.label ?? "In"}
                      </th>
                    ))}
                    {table.outputs.map((o) => (
                      <th key={o.id} className="px-1 py-1 font-medium text-brand/80">
                        {o.label ?? "Out"}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((r) => {
                    const current = table.inputs.every((i, k) => (circuit.parts.find((p) => p.id === i.id)?.value ?? 0) === r.in[k]);
                    return (
                      <tr key={r.in.join("")} className={current ? "bg-brand/15 text-brand" : "text-foreground/85"} aria-current={current ? "true" : undefined}>
                        {r.in.map((v, k) => (
                          <td key={k} className="py-0.5">
                            {v}
                          </td>
                        ))}
                        {r.out.map((v, k) => (
                          <td key={`o${k}`} className="py-0.5 font-semibold">
                            {v === "Z" ? "–" : String(v)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-muted-foreground">Shown for circuits with 1 to 4 switches and at least one LED.</p>
            )}
          </section>
          <p className="rounded-md border border-warning/30 bg-warning/10 p-2 text-[11px] text-warning/90">
            Supported: input switches, LEDs and the seven logic gates, with feedback for latches. Each wire carries 0, 1 or unknown (X); there are no voltages, currents, resistors or timing, so this is a logic simulator, not an electrical circuit simulator.
          </p>
        </aside>
      </div>
    </div>
  );
}

function PartView({
  part,
  value,
  selected,
  pending,
  onDown,
  onUp,
  onToggle,
  onOutPort,
  onInPort,
  onSelect,
}: {
  part: Part;
  value: Level | undefined;
  selected: boolean;
  pending: string | null;
  onDown(e: React.PointerEvent): void;
  onUp(): void;
  onToggle(): void;
  onOutPort(): void;
  onInPort(port: number): void;
  onSelect(): void;
}) {
  const name = part.kind === "input" ? `Switch ${part.label ?? ""}` : part.kind === "output" ? `LED ${part.label ?? ""}` : `${part.kind} gate`;
  const lit = value === 1;
  return (
    <g transform={`translate(${part.x},${part.y})`} data-testid={`part-${part.id}`} data-value={String(value)}>
      <rect
        width={PART_W}
        height={PART_H}
        rx={8}
        fill={part.kind === "input" ? (lit ? "rgb(var(--brand) / 0.2)" : "rgb(var(--border))") : part.kind === "output" ? "rgb(var(--card))" : "rgb(var(--muted))"}
        stroke={selected ? "rgb(var(--brand))" : "rgb(var(--muted-foreground) / 0.7)"}
        strokeWidth={selected ? 2.5 : 1.5}
        className="cursor-grab"
        tabIndex={0}
        role="button"
        aria-label={`${name}${part.kind === "input" ? `, ${part.value ?? 0}` : value !== undefined ? `, output ${String(value)}` : ""}`}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
            if (part.kind === "input") onToggle();
          }
        }}
      />
      {part.kind === "input" && (
        <g pointerEvents="none">
          <text x={12} y={22} fontSize={12} fill="rgb(var(--foreground))" fontWeight={600}>
            {part.label}
          </text>
          <rect x={12} y={30} width={34} height={16} rx={8} fill={lit ? "rgb(var(--brand))" : "rgb(var(--border))"} />
          <circle cx={lit ? 38 : 20} cy={38} r={6} fill="rgb(var(--card))" />
          <text x={56} y={43} fontSize={14} fill={levelColor(value)} fontFamily="ui-monospace, monospace" fontWeight={700}>
            {part.value ?? 0}
          </text>
        </g>
      )}
      {part.kind === "output" && (
        <g pointerEvents="none">
          <circle cx={PART_W / 2 + 6} cy={PART_H / 2} r={15} fill={lit ? LAMP_ON.fill : "rgb(var(--muted))"} stroke={lit ? LAMP_ON.stroke : "rgb(var(--muted-foreground) / 0.7)"} strokeWidth={2} style={lit ? { filter: "drop-shadow(0 0 8px rgba(251,191,36,0.8))" } : undefined} />
          <text x={PART_W / 2 + 6} y={PART_H / 2 + 4} fontSize={11} textAnchor="middle" fill={lit ? LAMP_ON.text : "rgb(var(--muted-foreground))"} fontFamily="ui-monospace, monospace" fontWeight={700}>
            {value === "Z" ? "–" : String(value)}
          </text>
          <text x={PART_W / 2 + 6} y={PART_H - 3} fontSize={9} textAnchor="middle" fill="rgb(var(--muted-foreground))">
            {part.label}
          </text>
        </g>
      )}
      {part.kind !== "input" && part.kind !== "output" && (
        <g pointerEvents="none">
          <text x={PART_W / 2} y={PART_H / 2 + 5} fontSize={14} textAnchor="middle" fill="rgb(var(--foreground))" fontWeight={700}>
            {part.kind}
          </text>
        </g>
      )}
      {Array.from({ length: inputCount(part.kind) }, (_, i) => {
        const [x, y] = inputPortPos(part.kind, i);
        return (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={7}
            fill={pending ? "rgb(var(--brand) / 0.25)" : "rgb(var(--card))"}
            stroke={pending ? "rgb(var(--brand))" : "rgb(var(--muted-foreground))"}
            strokeWidth={2}
            className="cursor-pointer"
            role="button"
            tabIndex={0}
            aria-label={`Input ${i + 1} of ${name}`}
            data-testid={`in-${part.id}-${i}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onInPort(i);
            }}
            onKeyDown={(e) => e.key === "Enter" && onInPort(i)}
          />
        );
      })}
      {hasOutput(part.kind) && (
        <circle
          cx={outputPortPos()[0]}
          cy={outputPortPos()[1]}
          r={7}
          fill={pending === part.id ? "rgb(var(--brand))" : levelColor(value)}
          stroke="rgb(var(--foreground))"
          strokeWidth={2}
          className={cn("cursor-crosshair")}
          role="button"
          tabIndex={0}
          aria-label={`Output of ${name}: start a wire`}
          data-testid={`out-${part.id}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            onOutPort();
          }}
          onKeyDown={(e) => e.key === "Enter" && onOutPort()}
        />
      )}
    </g>
  );
}

function ConnectionCheck({ issues, onPick }: { issues: ReturnType<typeof validateCircuit>; onPick(id: string): void }) {
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return (
    <section aria-label="Connection check" data-testid="circuit-check" data-errors={errors.length} data-warnings={warnings.length}>
      <PanelHeading>Connection check</PanelHeading>
      {issues.length === 0 ? (
        <p className="text-xs text-success" data-testid="circuit-check-ok">
          All connections are valid.
        </p>
      ) : (
        <ul className="space-y-1 text-xs">
          {[...errors, ...warnings].slice(0, 6).map((i, k) => (
            <li key={k}>
              <button type="button" onClick={() => onPick(i.partId)} className={cn("text-left hover:underline", i.severity === "error" ? "text-danger" : "text-warning")}>
                {i.severity === "error" ? "✕ " : "! "}
                {i.message}
              </button>
            </li>
          ))}
          {issues.length > 6 && <li className="text-muted-foreground">and {issues.length - 6} more</li>}
        </ul>
      )}
    </section>
  );
}

function CircuitSpecs() {
  return (
    <SpecTable
      rows={[
        ["Inputs", "Switches (0 or 1)"],
        ["Outputs", "LEDs"],
        ["Gates", GATE_TYPES.join(", ")],
        ["Wire values", "0, 1, unknown (X) or not connected"],
        ["Ready-made circuits", String(PRESETS.length - 1)],
        ["Truth table", "1 to 4 switches, no feedback"],
        ["Feedback", "Allowed (latches), settled in up to 64 passes"],
      ]}
      note="A logic-level simulator: no voltages, currents, resistors or timing. Every connection is checked as you wire it, and the connection check lists anything left unconnected."
    />
  );
}
