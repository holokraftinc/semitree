#!/usr/bin/env python3
"""Draws a beginner-friendly layout picture from a finished LibreLane run, and records its numbers.

Chip Lab Phase 8. Reads the run's final GDS (with KLayout's Python module, `pya`) and metrics.json, and writes:

  <out>/<id>.svg        simplified view: die, standard-cell rows, logic cells coloured by kind, power grid,
                        signal wires by metal layer, and the pin names. Every rectangle comes from the GDS.
  <out>/<id>-detail.png the run's own full-detail KLayout render (final/render/<top>.png), copied unchanged.
  <layout-json>         numbers for the layout information panel (content/chip-lab/templates/<id>/layout.json).

Nothing is invented: a shape is drawn only if it is in the GDS, and a number is written only if the run reported it.

Usage: render_layout.py --run <run dir> --id <template id> --top <module> --out <public dir> --json <layout.json>
                        --flow "<LibreLane version>" --pdk "<PDK + version>" [--clock-period <ns>]
"""
import argparse
import collections
import datetime
import html
import json
import os
import shutil
import sys

import pya  # KLayout's Python module (pip package "klayout", installed with LibreLane)

# Sky130 GDS layer numbers (datatype 20 = drawing, 5 = label text, 16 = pin). From the PDK's sky130A.lyp/.map.
LI1, MET1, MET2, MET3, MET4, MET5 = (67, 20), (68, 20), (69, 20), (70, 20), (71, 20), (72, 20)
SIGNAL_LAYERS = [(LI1, "li1", "#7c8b99"), (MET1, "met1", "#2f9e44"), (MET2, "met2", "#d9480f"), (MET3, "met3", "#1c7ed6"), (MET4, "met4", "#ae3ec9")]
LABEL_LAYERS = [(m, 5) for m in range(67, 73)]

KIND_STYLE = {
    "flipflop": ("#f08c00", "Flip-flop (memory)"),
    "logic": ("#4263eb", "Logic gate"),
    "buffer": ("#9c36b5", "Buffer / clock buffer"),
    "diode": ("#e64980", "Antenna diode"),
    "tap": ("#868e96", "Tap cell"),
    "filler": ("#dee2e6", "Filler / decap"),
}


def cell_kind(name):
    """Sorts a Sky130 standard cell by what it is for, from its name."""
    short = name.split("__")[-1]
    if short.startswith(("fill", "decap")):
        return "filler"
    if short.startswith("tapvpwrvgnd"):
        return "tap"
    if short.startswith("diode"):
        return "diode"
    # Buffers first: delay gates (dlygate…, dlymetal…) also start with "dl", like latches.
    if short.startswith(("buf", "clkbuf", "clkdlybuf", "dlygate", "dlymetal", "clkinv", "probe")):
        return "buffer"
    # Flip-flops (df…, edf…, sdf…) and latches (dlx…, dlr…, sdl…): the cells that store a bit.
    if short.startswith(("df", "edf", "sdf", "dlx", "dlr", "sdl")):
        return "flipflop"
    return "logic"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--id", required=True)
    ap.add_argument("--top", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--json", required=True)
    ap.add_argument("--flow", required=True)
    ap.add_argument("--pdk", required=True)
    ap.add_argument("--clock-period", type=float, default=None)
    a = ap.parse_args()

    final = os.path.join(a.run, "final")
    gds = os.path.join(final, "gds", f"{a.top}.gds")
    metrics = json.load(open(os.path.join(final, "metrics.json")))
    ly = pya.Layout()
    ly.read(gds)
    top = ly.top_cell()
    dbu = ly.dbu
    die = top.bbox()
    W, H = die.width() * dbu, die.height() * dbu

    # --- cells -------------------------------------------------------------------------------------------------
    cells = []
    for inst in top.each_inst():
        b = inst.bbox()
        cells.append((inst.cell.name, cell_kind(inst.cell.name), b.left * dbu, b.bottom * dbu, b.width() * dbu, b.height() * dbu))
    kinds = collections.Counter(k for _, k, *_ in cells)
    logic_names = collections.Counter(n for n, k, *_ in cells if k not in ("filler", "tap"))
    core = pya.Box()
    for inst in top.each_inst():
        core += inst.bbox()

    # --- wires -------------------------------------------------------------------------------------------------
    def boxes(layer):
        li = ly.find_layer(*layer)
        if li is None:
            return []
        region = pya.Region(top.shapes(li))  # the top cell's own shapes: routing, not the cells' insides
        return [(p.bbox().left * dbu, p.bbox().bottom * dbu, p.bbox().width() * dbu, p.bbox().height() * dbu) for p in region.merged().each()]

    core_w = core.width() * dbu
    power, signal = [], []
    for layer, name, colour in SIGNAL_LAYERS:
        for x, y, w, h in boxes(layer):
            # Power: met4/met5 straps, and met1 rails that run (nearly) the whole core width.
            is_power = layer in (MET4, MET5) and (h > 0.8 * (core.height() * dbu) or w > 0.8 * core_w)
            is_power = is_power or (layer == MET1 and w > 0.9 * core_w and h < 1.0)
            (power if is_power else signal).append((name, colour, x, y, w, h))
    for x, y, w, h in boxes(MET5):
        power.append(("met5", "#495057", x, y, w, h))
    # Via landing pads under a met4/met5 strap belong to the power grid too.
    straps = [(x, y, w, h) for n, _, x, y, w, h in power if n in ("met4", "met5")]
    inside = lambda s, t: s[0] >= t[0] - 0.01 and s[1] >= t[1] - 0.01 and s[0] + s[2] <= t[0] + t[2] + 0.01 and s[1] + s[3] <= t[1] + t[3] + 0.01
    pads = [s for s in signal if s[0] != "met4" and any(inside(s[2:], t) for t in straps)]
    signal = [s for s in signal if s not in pads]
    power += pads

    pins = []
    for m, d in LABEL_LAYERS:
        li = ly.find_layer(m, d)
        if li is None:
            continue
        for s in top.shapes(li).each():
            if s.is_text():
                t = s.text
                pins.append((t.string, t.x * dbu, t.y * dbu))
    pins = [p for p in pins if p[0] not in ("VPWR", "VGND", "vccd1", "vssd1")]

    # --- SVG ---------------------------------------------------------------------------------------------------
    fs = max(W, H) / 38  # font size in µm units
    pf = fs * 0.8  # pin label font size
    longest = max([len(n) for n, _, _ in pins] + [3])
    # Room around the die for the pin labels (text runs outwards from each edge), then two caption lines.
    margin = max(max(W, H) * 0.14, longest * pf * 0.62 + pf * 2.5)
    cap_h = fs * 3
    vw, vh = W + 2 * margin, H + 2 * margin + cap_h
    px = 800
    scale = px / vw
    Y = lambda y, h=0: (H - y - h) + margin  # GDS y grows upwards, SVG y downwards
    X = lambda x: x + margin
    out = []
    add = out.append
    add(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw:.3f} {vh:.3f}" width="{px}" height="{round(vh * scale)}" role="img" aria-labelledby="t d">')
    # Student-facing text names no third-party tool or PDK (Semitree branding); the real flow and PDK versions are in
    # manifest.json and NOTICE.md, which keep the attributions.
    add(f'<title id="t">{html.escape(a.top)}: precomputed educational layout (130 nm)</title>')
    add(f'<desc id="d">Simplified layout of the {html.escape(a.top)} starter template after placement and routing in a 130 nm standard-cell library. Not the layout of your current design.</desc>')
    add(f'<rect x="0" y="0" width="{vw:.3f}" height="{vh:.3f}" fill="#f8f9fa"/>')
    add(f'<rect x="{X(0):.3f}" y="{Y(0, H):.3f}" width="{W:.3f}" height="{H:.3f}" fill="#ffffff" stroke="#212529" stroke-width="{W / 250:.3f}"/>')
    sw = W / 1200
    for kind in ("filler", "tap", "diode", "buffer", "logic", "flipflop"):
        colour = KIND_STYLE[kind][0]
        op = "0.55" if kind in ("filler", "tap") else "0.85"
        add(f'<g data-kind="{kind}" fill="{colour}" fill-opacity="{op}" stroke="#ffffff" stroke-width="{sw:.4f}">')
        for name, k, x, y, w, h in cells:
            if k == kind:
                add(f'<rect x="{X(x):.3f}" y="{Y(y, h):.3f}" width="{w:.3f}" height="{h:.3f}"><title>{html.escape(name.split("__")[-1])}</title></rect>')
        add("</g>")
    add('<g data-layer="power" fill="#495057" fill-opacity="0.18">')
    for name, colour, x, y, w, h in power:
        add(f'<rect x="{X(x):.3f}" y="{Y(y, h):.3f}" width="{w:.3f}" height="{h:.3f}"/>')
    add("</g>")
    for _, name, colour in SIGNAL_LAYERS:
        add(f'<g data-layer="{name}" fill="{colour}" fill-opacity="0.9">')
        for n, c, x, y, w, h in signal:
            if n == name:
                add(f'<rect x="{X(x):.3f}" y="{Y(y, h):.3f}" width="{w:.3f}" height="{h:.3f}"/>')
        add("</g>")
    # Cell names on logic cells big enough to hold them.
    add(f'<g font-family="ui-monospace, monospace" font-size="{fs * 0.55:.3f}" fill="#ffffff" text-anchor="middle">')
    for name, k, x, y, w, h in cells:
        short = name.split("__")[-1]
        if k in ("logic", "flipflop", "buffer") and w >= len(short) * fs * 0.33:
            add(f'<text x="{X(x + w / 2):.3f}" y="{Y(y + h / 2) + fs * 0.2:.3f}">{html.escape(short)}</text>')
    add("</g>")
    # Pin names. Along each edge the labels keep at least one line apart, moved along the edge if two pins are
    # close; a thin leader line joins a moved label to its pin.
    edges = {"left": [], "right": [], "bottom": [], "top": []}
    for name, x, y in pins:
        d = {"left": x, "right": W - x, "bottom": y, "top": H - y}
        edges[min(d, key=d.get)].append((name, x, y))
    gap = pf * 1.15
    add(f'<g font-family="system-ui, sans-serif" font-size="{pf:.3f}" fill="#212529">')
    for edge, items in edges.items():
        vertical = edge in ("left", "right")
        # Position along the edge in SVG coordinates (y for left/right edges, x for top/bottom).
        items = sorted(items, key=lambda it: Y(it[2]) if vertical else X(it[1]))
        pos = [Y(y) if vertical else X(x) for _, x, y in items]
        lo, hi = (margin, margin + H) if vertical else (margin, margin + W)
        placed = []
        for i, p0 in enumerate(pos):
            p = max(p0, placed[-1] + gap) if placed else p0
            placed.append(p)
        # If the labels ran past the end of the edge, shift the whole run back.
        over = (placed[-1] - hi) if placed else 0
        if over > 0:
            placed = [p - over for p in placed]
            for i in range(len(placed) - 2, -1, -1):
                placed[i] = min(placed[i], placed[i + 1] - gap)
        for (name, x, y), p in zip(items, placed):
            px_, py_ = X(x), Y(y)
            add(f'<circle cx="{px_:.3f}" cy="{py_:.3f}" r="{pf * 0.25:.3f}" fill="#e03131"/>')
            label = html.escape(name)
            out_d = pf * 1.4  # distance from the die edge to the label
            if edge == "left":
                lx, ly = margin - out_d, p
                add(f'<path d="M{px_:.3f} {py_:.3f} L{margin - out_d * 0.4:.3f} {p:.3f}" stroke="#adb5bd" stroke-width="{pf * 0.06:.3f}" fill="none"/>')
                add(f'<text x="{lx:.3f}" y="{ly:.3f}" text-anchor="end" dominant-baseline="central">{label}</text>')
            elif edge == "right":
                lx, ly = margin + W + out_d, p
                add(f'<path d="M{px_:.3f} {py_:.3f} L{margin + W + out_d * 0.4:.3f} {p:.3f}" stroke="#adb5bd" stroke-width="{pf * 0.06:.3f}" fill="none"/>')
                add(f'<text x="{lx:.3f}" y="{ly:.3f}" text-anchor="start" dominant-baseline="central">{label}</text>')
            else:
                bottom = edge == "bottom"
                ly = margin + H + out_d if bottom else margin - out_d
                lead = margin + H + out_d * 0.4 if bottom else margin - out_d * 0.4
                add(f'<path d="M{px_:.3f} {py_:.3f} L{p:.3f} {lead:.3f}" stroke="#adb5bd" stroke-width="{pf * 0.06:.3f}" fill="none"/>')
                add(f'<text x="{p:.3f}" y="{ly:.3f}" text-anchor="{"start" if bottom else "end"}" dominant-baseline="central" transform="rotate(90 {p:.3f} {ly:.3f})">{label}</text>')
    add("</g>")
    cap = f'<text x="{vw / 2:.3f}" y="{{y:.3f}}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="{fs * 0.85:.3f}" fill="#495057">{{t}}</text>'
    add(cap.format(y=vh - cap_h * 0.75, t="Precomputed educational example, not your current design"))
    add(cap.format(y=vh - cap_h * 0.2, t=f"{html.escape(a.top)} · 130 nm · die {W:g} × {H:g} µm"))
    add("</svg>")
    os.makedirs(a.out, exist_ok=True)
    svg_path = os.path.join(a.out, f"{a.id}.svg")
    with open(svg_path, "w") as f:
        f.write("\n".join(out) + "\n")

    detail_src = os.path.join(final, "render", f"{a.top}.png")
    detail = None
    if os.path.isfile(detail_src):
        detail = os.path.join(a.out, f"{a.id}-detail.png")
        shutil.copyfile(detail_src, detail)

    # --- numbers -----------------------------------------------------------------------------------------------
    def metric(key, default=None):
        return metrics.get(key, default)

    has_clock = a.clock_period is not None
    record = {
        "image": f"/chip-lab/layouts/{a.id}.svg",
        "detailImage": f"/chip-lab/layouts/{a.id}-detail.png" if detail else "",
        "width": px,
        "height": round(vh * scale),
        "dieWidthUm": round(W, 3),
        "dieHeightUm": round(H, 3),
        "coreAreaUm2": round(float(metric("design__core__area", 0)), 2),
        "logicCells": sum(v for k, v in kinds.items() if k not in ("filler", "tap")),
        "fillCells": kinds.get("filler", 0),
        "tapCells": kinds.get("tap", 0),
        "flipFlops": kinds.get("flipflop", 0),
        "wirelengthUm": round(float(metric("route__wirelength", 0))),
        "utilization": round(float(metric("design__instance__utilization", 0)), 3),
        "drcErrors": int(metric("magic__drc_error__count", 0)) + int(metric("klayout__drc_error__count", 0)) + int(metric("route__drc_errors", 0)),
        "lvsErrors": int(metric("design__lvs_error__count", 0)),
        "setupSlackNs": round(float(metric("timing__setup__ws")), 3) if has_clock and metric("timing__setup__ws") is not None else None,
        "clockPeriodNs": a.clock_period if has_clock else None,
        "cells": [{"name": n.split("__")[-1], "count": c} for n, c in sorted(logic_names.items(), key=lambda kv: (-kv[1], kv[0]))],
        "flow": a.flow,
        "pdk": a.pdk,
        "generatedAt": datetime.date.today().isoformat(),
    }
    with open(a.json, "w") as f:
        json.dump(record, f, indent=2)
        f.write("\n")
    print(f"{a.id}: {svg_path} ({os.path.getsize(svg_path)} bytes), logic cells {record['logicCells']}, DRC {record['drcErrors']}, LVS {record['lvsErrors']}")


if __name__ == "__main__":
    sys.exit(main())
