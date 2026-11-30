import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { ModelParams } from "../../types";
import { prepLayout, type PrepDiameter, type PrepPhase } from "./waferPrep.meta";
import { alongX, clipPolygon, flatSlab, outlinePoints } from "./waferShape";

const IDS = ["ingot-block", "grinding-wheel", "wire-web", "wire-guides", "sliced-wafers", "wafer", "chuck", "edge-wheel", "lapping-plates", "tank", "liquid", "carrier", "platen", "polishing-pad", "polish-head", "slurry-arm", "transducer"];

/** Notch drawn 3× its real 1 mm depth so it can be seen. */
const NOTCH_DRAWN = 3;

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const disc = (r: number, y0: number, h: number, seg = 96) => new THREE.CylinderGeometry(r, r, h, seg).translate(0, y0 + h / 2, 0);

/**
 * Params: d, phase, progress 0..1, kerf (µm), thickness (µm, final).
 * Ids match `waferPrep.meta.ts`.
 */
export function build(params: ModelParams = {}): THREE.Object3D {
  const d = (Number(params.d) || 300) as PrepDiameter;
  const phase = (params.phase as PrepPhase) ?? "shape";
  const p = Math.min(1, Math.max(0, Number(params.progress ?? 1)));
  const kerf = Number(params.kerf ?? 150) / 1000;
  const tFinal = Number(params.thickness ?? 775) / 1000;
  const L = prepLayout(d);
  const R = L.R;
  const outline = outlinePoints(d === 150 ? { R, mark: "flat", flatLength: 57.5 } : { R, mark: "notch", notchDepth: NOTCH_DRAWN });
  // Ingot cross-section with the mark on top (shape y → world y).
  const ingotOutline = outline.map((v) => new THREE.Vector2(-v.x, -v.y));

  const root = new THREE.Group();
  root.name = `wafer-prep-${d}`;
  const nodes = Object.fromEntries(IDS.map((id) => [id, componentNode(id)])) as Record<string, THREE.Group>;
  for (const id of IDS) root.add(nodes[id]);
  const add = (id: string, g: THREE.BufferGeometry) => nodes[id].add(meshPart(g));
  const sliced = tFinal + 0.102; // as-cut thickness: final plus grinding, etch and polish allowances

  const half = L.blockLen / 2;
  if (phase === "shape") {
    add("ingot-block", alongX(ingotOutline, -half, L.blockLen, [R, 0]));
    const wr = d * 0.35;
    const wx = -half + L.blockLen * p;
    const wheel = new THREE.CylinderGeometry(wr, wr, d * 0.12, 64).rotateZ(Math.PI / 2).translate(wx, R, R + wr);
    add("grinding-wheel", wheel);
  }

  if (phase === "slice") {
    const webY = 2 * R + 6 - (2 * R + 12) * p;
    const pitch = sliced + kerf * 3; // kerf drawn 3× wider so the cuts can be seen
    const n = Math.floor(L.blockLen / pitch);
    const x0 = -(n * pitch) / 2;
    // Uncut lower part, solid. Cut part: separate slices above the web.
    const cutLevel = webY - R; // in ingot shape coordinates (centre at 0)
    const below = clipPolygon(ingotOutline, 0, 1, cutLevel);
    if (below.length > 2) add("ingot-block", alongX(below, x0, n * pitch, [R, 0]));
    const above = clipPolygon(ingotOutline, 0, -1, -cutLevel);
    if (above.length > 2) {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < n; k++) parts.push(alongX(above, x0 + k * pitch + kerf * 1.5, sliced, [R, 0]));
      add("sliced-wafers", mergeGeometries(parts.map((g) => g), false)!);
    }
    const wires: THREE.BufferGeometry[] = [];
    for (let k = 0; k <= n; k += 2) wires.push(box(x0 + k * pitch - 0.25, x0 + k * pitch + 0.25, webY - 0.25, webY + 0.25, -R - 40, R + 40));
    add("wire-web", mergeGeometries(wires, false)!);
    for (const s of [-1, 1]) add("wire-guides", new THREE.CylinderGeometry(30, 30, n * pitch + 40, 48).rotateZ(Math.PI / 2).translate(0, webY - 30, s * (R + 70)));
  }

  const waferAt = (y0: number, bevel: number) => flatSlab(outline, y0, tFinal + (phase === "edge" || phase === "lap" ? 0.1 : 0), bevel);

  if (phase === "edge") {
    const t = tFinal + 0.1;
    add("wafer", waferAt(L.waferY, p >= 0.5 ? t * 0.3 : 0));
    add("chuck", disc(R * 0.45, 0, L.waferY - 0.2));
    const er = d * 0.12;
    const angle = p * Math.PI * 1.4 - Math.PI * 0.2;
    add("edge-wheel", disc(er, L.waferY - 6, t + 12, 64).translate((R + er) * Math.cos(angle), 0, (R + er) * Math.sin(angle)));
  }

  if (phase === "lap") {
    const t = tFinal + 0.1;
    add("wafer", waferAt(L.waferY, t * 0.3));
    const gap = (1 - p) * d * 0.15;
    add("lapping-plates", disc(R * 1.5, L.waferY - 18, 18));
    add("lapping-plates", disc(R * 1.5, L.waferY + t + gap, 18));
    add("chuck", disc(R * 0.5, 0, L.waferY - 18));
  }

  if (phase === "etch" || phase === "clean") {
    const { w, h, depth } = L.tank;
    const wall = 6;
    const tank: THREE.BufferGeometry[] = [
      box(-w / 2, w / 2, 0, wall, -depth / 2, depth / 2),
      box(-w / 2, -w / 2 + wall, 0, h, -depth / 2, depth / 2),
      box(w / 2 - wall, w / 2, 0, h, -depth / 2, depth / 2),
      box(-w / 2, w / 2, 0, h, -depth / 2, -depth / 2 + wall),
      box(-w / 2, w / 2, 0, h, depth / 2 - wall, depth / 2),
    ];
    add("tank", mergeGeometries(tank, false)!);
    add("liquid", box(-w / 2 + wall, w / 2 - wall, wall, h * 0.82, -depth / 2 + wall, depth / 2 - wall));
    // Five wafers standing in a carrier, lowered into the bath.
    const lift = (1 - p) * h * 0.95;
    const yc = wall + 8 + R + lift;
    const wafers: THREE.BufferGeometry[] = [];
    for (let k = -2; k <= 2; k++) wafers.push(flatSlab(outline, -tFinal / 2, tFinal, 0).rotateZ(Math.PI / 2).translate(k * d * 0.12, yc, 0));
    add("wafer", mergeGeometries(wafers, false)!);
    const rails: THREE.BufferGeometry[] = [];
    for (const z of [-R * 0.6, R * 0.6]) rails.push(box(-d * 0.3, d * 0.3, yc - R * 0.85, yc - R * 0.85 + 8, z - 5, z + 5));
    rails.push(box(-d * 0.3, d * 0.3, yc - R - 4, yc - R + 4, -5, 5));
    for (const x of [-d * 0.3, d * 0.3]) rails.push(box(x - 5, x + 5, yc - R - 4, yc + R * 1.25, -R * 0.65, R * 0.65));
    add("carrier", mergeGeometries(rails, false)!);
    if (phase === "clean") add("transducer", box(-w / 2 + wall + 4, w / 2 - wall - 4, wall, wall + 8, -depth / 2 + wall + 4, depth / 2 - wall - 4));
  }

  if (phase === "polish") {
    const pr = d * 1.0;
    add("platen", disc(pr, 0, 20, 128));
    add("polishing-pad", disc(pr - 4, 20, 3, 128));
    const hx = d * 0.42;
    const angle = p * Math.PI * 0.6;
    const cx = hx * Math.cos(angle);
    const cz = hx * Math.sin(angle);
    nodes.wafer.add(meshPart(flatSlab(outline, 23, tFinal, tFinal * 0.3).translate(cx, 0, cz)));
    add("polish-head", disc(R + 18, 23 + tFinal, 45, 96).translate(cx, 0, cz));
    add("polish-head", disc(30, 23 + tFinal + 45, 140, 32).translate(cx, 0, cz));
    add("slurry-arm", box(-R * 0.95, pr * 0.95, d * 0.42, d * 0.42 + 14, -R * 0.2 - 7, -R * 0.2 + 7));
    add("slurry-arm", box(-R * 0.95, -R * 0.85, d * 0.25, d * 0.42, -R * 0.2 - 5, -R * 0.2 + 5));
  }

  root.updateMatrixWorld(true);
  return root;
}
