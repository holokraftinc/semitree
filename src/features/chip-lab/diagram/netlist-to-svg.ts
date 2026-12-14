/**
 * Draws a laid-out netlist diagram as SVG markup.
 *
 * Output is split into chunks (wires first, then nodes) so the page can insert a large diagram over several
 * animation frames instead of in one long task. Every node carries data-node (its index) and every wire data-edge,
 * data-from and data-to, which the page uses for selection and highlighting. All text that comes from the
 * learner's design (port and wire names) is XML-escaped.
 *
 * Colours come from the site's CSS variables (so light and dark themes both work), with light-theme fallbacks so
 * the downloaded SVG looks right on its own.
 */
import { DIAGRAM_LIMITS } from "./diagram-limits";
import type { DrawnSvg } from "./diagram-types";
import type { PlacedDiagram, PlacedEdge, PlacedNode } from "./diagram-layout";
import type { SymbolPin, SymbolSpec } from "./gate-symbols";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (v: number) => (Math.round(v * 10) / 10).toString();

const v = (name: string, fallback: string, alpha?: number) => `rgb(var(--${name}, ${fallback})${alpha !== undefined ? ` / ${alpha}` : ""})`;

export const DIAGRAM_CSS = `
.gd-root{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.gd-body{fill:${v("card", "255 255 255")};stroke:${v("foreground", "15 23 42")};stroke-width:1.5;stroke-linejoin:round}
.gd-lead{stroke:${v("foreground", "15 23 42")};stroke-width:1.5;fill:none}
.gd-bubble{fill:${v("card", "255 255 255")};stroke:${v("foreground", "15 23 42")};stroke-width:1.5}
.gd-wire{fill:none;stroke:${v("muted-foreground", "100 116 139")};stroke-width:1.3;stroke-linejoin:round}
.gd-junction{fill:${v("muted-foreground", "100 116 139")}}
.gd-r-clock{stroke:${v("info", "29 78 216")}}
.gd-r-reset,.gd-r-set{stroke:${v("danger", "185 28 28")};stroke-dasharray:6 3}
.gd-r-enable,.gd-r-load{stroke:${v("warning", "180 83 9")}}
.gd-r-select{stroke:${v("warning", "180 83 9")};stroke-dasharray:2 2}
.gd-t{fill:${v("foreground", "15 23 42")};font-size:9px;dominant-baseline:central}
.gd-tl{font-size:11px}
.gd-tag{fill:${v("muted-foreground", "100 116 139")};font-size:8px;dominant-baseline:central}
.gd-sub{fill:${v("muted-foreground", "100 116 139")};font-size:10px;dominant-baseline:central}
.gd-count{fill:${v("muted-foreground", "100 116 139")};font-size:9px;font-weight:600}
.gd-k-ff .gd-body,.gd-k-latch .gd-body,.gd-k-sr .gd-body{fill:${v("warning", "180 83 9", 0.08)};stroke:${v("warning", "180 83 9")}}
.gd-k-latch .gd-body,.gd-k-sr .gd-body{stroke-dasharray:5 2}
.gd-k-input .gd-body,.gd-k-output .gd-body,.gd-k-bus-in .gd-body,.gd-k-bus-out .gd-body{fill:${v("brand", "15 118 110", 0.1)};stroke:${v("brand", "15 118 110")}}
.gd-sig-clock .gd-body{fill:${v("info", "29 78 216", 0.1)};stroke:${v("info", "29 78 216")}}
.gd-sig-reset .gd-body{fill:${v("danger", "185 28 28", 0.08)};stroke:${v("danger", "185 28 28")}}
.gd-k-constant .gd-body{fill:${v("muted", "241 245 249")};stroke:${v("muted-foreground", "100 116 139")}}
.gd-k-group .gd-body{fill:${v("brand", "15 118 110", 0.06)};stroke:${v("brand", "15 118 110")}}
.gd-k-group.gd-reg .gd-body{fill:${v("warning", "180 83 9", 0.08)};stroke:${v("warning", "180 83 9")}}
.gd-hit{fill:transparent;stroke:none;cursor:pointer}
.gd-node{cursor:pointer}
.gd-node.gd-hl .gd-body,.gd-node.gd-hl .gd-bubble{stroke:${v("brand", "15 118 110")};stroke-width:3}
.gd-node.gd-hl-approx .gd-body,.gd-node.gd-hl-approx .gd-bubble{stroke:${v("brand", "15 118 110")};stroke-width:2.5;stroke-dasharray:4 2}
.gd-node.gd-sel .gd-body{fill:${v("brand", "15 118 110", 0.22)};stroke:${v("brand", "15 118 110")};stroke-width:3;stroke-dasharray:none}
.gd-wire.gd-hl{stroke:${v("brand", "15 118 110")};stroke-width:2.6}
.gd-dimming .gd-node:not(.gd-hl):not(.gd-hl-approx):not(.gd-sel),.gd-dimming .gd-wire:not(.gd-hl),.gd-dimming .gd-junction{opacity:.3}
.gd-lod .gd-t,.gd-lod .gd-tag,.gd-lod .gd-sub,.gd-lod .gd-count{display:none}
`.trim();

// ---- symbol bodies (local coordinates, pins at the node edge) ---------------------------------------------------

const bubble = (cx: number, cy: number) => `<circle class="gd-bubble" cx="${n(cx)}" cy="${n(cy)}" r="3"/>`;
const line = (x1: number, y1: number, x2: number, y2: number) => `<path class="gd-lead" d="M${n(x1)} ${n(y1)}H${n(x2)}${y1 !== y2 ? `V${n(y2)}` : ""}"/>`;
const vline = (x: number, y1: number, y2: number) => `<path class="gd-lead" d="M${n(x)} ${n(y1)}V${n(y2)}"/>`;
const text = (x: number, y: number, s: string, cls = "gd-t", anchor = "middle") => `<text class="${cls}" x="${n(x)}" y="${n(y)}" text-anchor="${anchor}">${esc(s)}</text>`;

/** X of the OR/XOR back curve at height y (quadratic from (x0,32) via (x0+8,16) to (x0,0)). */
const orBackX = (x0: number, y: number) => {
  const t = 1 - y / 32;
  return x0 + 16 * t * (1 - t);
};

function twoInput(spec: SymbolSpec): string {
  const parts: string[] = [];
  let body = "";
  let end = 44;
  let backAt: (y: number) => number = () => 10;
  if (spec.kind === "and") {
    body = `<path class="gd-body" d="M10 0H28A16 16 0 0 1 28 32H10Z"/>`;
    end = 44;
  } else if (spec.kind === "or") {
    body = `<path class="gd-body" d="M8 0Q30 0 44 16Q30 32 8 32Q16 16 8 0Z"/>`;
    end = 44;
    backAt = (y) => orBackX(8, y);
  } else {
    body = `<path class="gd-body" d="M12 0Q32 0 46 16Q32 32 12 32Q20 16 12 0Z"/><path class="gd-lead" d="M7 32Q15 16 7 0"/>`;
    end = 46;
    backAt = (y) => orBackX(7, y);
  }
  // Leads first, so the body's fill covers their inner ends.
  parts.push(line(0, 10, backAt(10) + 2, 10));
  if (spec.bBubble) {
    const bx = backAt(22) - 3;
    parts.push(line(0, 22, bx - 3, 22));
  } else parts.push(line(0, 22, backAt(22) + 2, 22));
  parts.push(line(spec.outBubble ? end + 6 : end, 16, spec.w, 16));
  parts.push(body);
  if (spec.bBubble) parts.push(bubble(backAt(22) - 3, 22));
  if (spec.outBubble) parts.push(bubble(end + 3, 16));
  const name = spec.label.replace("-NOT", "").replace(" (inverter)", "");
  parts.push(text(spec.kind === "xor" ? 30 : spec.kind === "or" ? 25 : 24, 16, name, "gd-tag"));
  return parts.join("");
}

function oneInput(spec: SymbolSpec): string {
  const p = [line(0, 14, 12, 14), line(spec.outBubble ? 44 : 38, 14, spec.w, 14), `<path class="gd-body" d="M10 2L38 14L10 26Z"/>`];
  if (spec.outBubble) p.push(bubble(41, 14));
  return p.join("");
}

function muxBody(spec: SymbolSpec): string {
  const h = spec.h;
  const p: string[] = [];
  for (const pin of spec.pins) {
    if (pin.side === "WEST") p.push(line(0, pin.y, 14, pin.y));
    if (pin.side === "SOUTH") {
      // Lower edge of the trapezoid: from (12, h-2) to (44, h-12).
      const yEdge = h - 2 - ((pin.x - 12) * 10) / 32;
      p.push(vline(pin.x, yEdge - 1, h));
    }
  }
  const out = spec.pins.find((x) => x.name === "Y")!;
  p.push(line(spec.outBubble ? 50 : 44, out.y, spec.w, out.y));
  p.push(`<path class="gd-body" d="M12 2L44 12L44 ${n(h - 12)}L12 ${n(h - 2)}Z"/>`);
  if (spec.outBubble) p.push(bubble(47, out.y));
  for (const pin of spec.pins) {
    if (pin.side === "WEST" && pin.tag) p.push(text(18, pin.y, pin.tag, "gd-tag", "start"));
    if (pin.side === "SOUTH") p.push(text(pin.x, h - 8 - ((pin.x - 12) * 10) / 32, pin.name, "gd-tag"));
  }
  p.push(text(32, out.y, "MUX", "gd-tag"));
  return p.join("");
}

function boxBody(spec: SymbolSpec, inset = 10): string {
  const p: string[] = [];
  const x0 = inset;
  const x1 = spec.w - inset;
  for (const pin of spec.pins) p.push(...pinLead(pin, spec, x0, x1));
  p.push(`<rect class="gd-body" x="${x0}" y="0" width="${n(x1 - x0)}" height="${spec.h}" rx="3"/>`);
  for (const pin of spec.pins) {
    if (pin.inverted) p.push(bubble(pin.side === "WEST" ? x0 - 3 : pin.side === "EAST" ? x1 + 3 : pin.x, pin.side === "SOUTH" ? spec.h + 3 : pin.side === "NORTH" ? -3 : pin.y));
    if (pin.role === "clock") p.push(`<path class="gd-lead" d="M${x0} ${pin.y - 5}L${x0 + 7} ${pin.y}L${x0} ${pin.y + 5}"/>`);
    if (pin.tag) {
      if (pin.side === "WEST") p.push(text(x0 + 4, pin.y, pin.tag, "gd-tag", "start"));
      else if (pin.side === "EAST") p.push(text(x1 - 4, pin.y, pin.tag, "gd-tag", "end"));
      else if (pin.side === "SOUTH") p.push(text(pin.x, spec.h - 7, pin.tag, "gd-tag"));
      else p.push(text(pin.x, 7, pin.tag, "gd-tag"));
    }
  }
  const midX = (x0 + x1) / 2 + 3;
  if (spec.title) p.push(text(midX, spec.subtitle ? spec.h / 2 - 5 : spec.h / 2, spec.title, "gd-t"));
  if (spec.subtitle) p.push(text(midX, spec.h / 2 + 7, spec.subtitle, "gd-tag"));
  return p.join("");
}

function pinLead(pin: SymbolPin, spec: SymbolSpec, x0: number, x1: number): string[] {
  const gap = pin.inverted ? 6 : 0;
  if (pin.side === "WEST") return [line(0, pin.y, x0 - gap, pin.y)];
  if (pin.side === "EAST") return [line(x1 + gap, pin.y, spec.w, pin.y)];
  return []; // NORTH/SOUTH pins sit on the box edge

}

function portBody(node: PlacedNode): string {
  const s = node.spec;
  const w = s.w;
  const label = node.info.label;
  const p: string[] = [`<path class="gd-body" d="M0 0H${w - 10}L${w} 11L${w - 10} 22H0Z"/>`];
  p.push(text(7, 11, label, "gd-t gd-tl", "start"));
  if (node.info.signal === "clock") p.push(`<path class="gd-lead" d="M${w - 26} 15V7H${w - 21}V15H${w - 16}V7" style="stroke-width:1.2"/>`);
  return p.join("");
}

function groupBody(node: PlacedNode, isReg: boolean): string {
  const s = node.spec;
  const p = [`<rect class="gd-body" x="0" y="0" width="${s.w}" height="${s.h}" rx="8"/>`];
  p.push(text(12, 20, node.info.label, "gd-t gd-tl", "start"));
  if (s.subtitle) p.push(text(12, 40, s.subtitle, "gd-sub", "start"));
  if (isReg) p.push(`<path class="gd-lead" d="M${s.w - 22} 34L${s.w - 14} 40L${s.w - 22} 46" style="stroke-width:1.2"/>`);
  return p.join("");
}

function nodeSvg(node: PlacedNode): string {
  const s = node.spec;
  const i = node.info.index;
  let inner = "";
  switch (s.kind) {
    case "and":
    case "or":
    case "xor":
      inner = twoInput(s);
      break;
    case "not":
    case "buf":
      inner = oneInput(s);
      break;
    case "mux":
      inner = muxBody(s);
      break;
    case "ff":
    case "latch":
    case "sr":
    case "box":
      inner = boxBody(s);
      break;
    case "input":
    case "output":
      inner = portBody(node);
      break;
    case "constant":
      inner = `<rect class="gd-body" x="0" y="0" width="${s.w - 6}" height="${s.h}" rx="2"/>${line(s.w - 6, 9, s.w, 9)}${text((s.w - 6) / 2, 9, node.info.label.replace("Constant ", ""), "gd-t")}`;
      break;
    case "group":
      inner = groupBody(node, !!node.info.members?.length && node.info.label.startsWith("Register"));
      break;
  }
  const kind = node.info.kind === "cell" ? s.kind : node.info.kind;
  const cls = ["gd-node", `gd-k-${kind}`];
  if (node.info.signal) cls.push(`gd-sig-${node.info.signal}`);
  if (node.info.kind === "group" && node.info.label.startsWith("Register")) cls.push("gd-reg");
  const hit = `<rect class="gd-hit" x="-4" y="-4" width="${s.w + 8}" height="${s.h + 8}"/>`;
  return `<g class="${cls.join(" ")}" data-node="${i}" transform="translate(${n(node.x)} ${n(node.y)})">${hit}${inner}</g>`;
}

function edgeSvg(e: PlacedEdge, k: number, overview: boolean): string {
  const d = e.paths.map((pts) => pts.map((p, j) => `${j ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join("")).join("");
  const width = overview ? Math.min(6, 1.3 + Math.log2(e.bits)) : 0;
  const style = width ? ` style="stroke-width:${n(width)}"` : "";
  let out = `<path class="gd-wire gd-r-${e.role}" data-edge="${k}" data-from="${e.from}" data-to="${e.to}" d="${d}"${style}/>`;
  for (const j of e.junctions) out += `<circle class="gd-junction" cx="${n(j.x)}" cy="${n(j.y)}" r="2.2"/>`;
  if (overview && e.bits > 1 && e.paths[0]?.length) {
    const pts = e.paths[0];
    const a = pts[0];
    out += `<text class="gd-count" x="${n(a.x + 5)}" y="${n(a.y - 6)}">${e.bits} bit${e.bits === 1 ? "" : "s"}</text>`;
  }
  return out;
}

/** SVG pieces for a placed diagram. */
export function drawDiagram(d: PlacedDiagram, chunkNodes: number = DIAGRAM_LIMITS.chunkNodes): DrawnSvg {
  const overview = d.mode === "overview";
  const chunks: string[] = [];
  const wireChunk = Math.max(1, chunkNodes * 2);
  for (let i = 0; i < d.edges.length; i += wireChunk) chunks.push(d.edges.slice(i, i + wireChunk).map((e, j) => edgeSvg(e, i + j, overview)).join(""));
  for (let i = 0; i < d.nodes.length; i += chunkNodes) chunks.push(d.nodes.slice(i, i + chunkNodes).map(nodeSvg).join(""));
  return { width: Math.max(1, d.width), height: Math.max(1, d.height), head: `<style>${DIAGRAM_CSS}</style>`, chunks };
}

/** Attribution line under a downloaded diagram (security review 2026-12-14: branding on original diagrams). */
export const DIAGRAM_CREDIT = "Drawn in Semitree Chip Lab · semitree.in";
const CREDIT_BAND = 18;

/** A standalone SVG document (for download), with a one-line Semitree credit in a band under the drawing. */
export function svgDocument(svg: DrawnSvg, title: string): string {
  const h = svg.height + CREDIT_BAND;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" class="gd-root" width="${svg.width}" height="${h}" viewBox="0 0 ${svg.width} ${h}">` +
    `<title>${esc(title)}</title><desc>${esc(DIAGRAM_CREDIT)}</desc>${svg.head}<rect width="100%" height="100%" fill="#ffffff"/>${svg.chunks.join("")}` +
    `<text x="${svg.width - 6}" y="${h - 5}" text-anchor="end" font-size="9" font-family="system-ui, sans-serif" fill="#94a3b8">${esc(DIAGRAM_CREDIT)}</text></svg>\n`
  );
}
