import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { componentNode, instancedPart, meshPart } from "../../utils/modelUtils";
import type { ModelParams } from "../../types";
import { FILM_DRAWN, WAFER_NOMINAL, type WaferSize } from "./wafer.meta";
import { waferLayout } from "./waferLayout";
import { clipPolygon, clipToConvex, flatSlab, outlinePoints } from "./waferShape";

const IDS = ["substrate", "wafer-edge", "edge-exclusion", "notch", "surface-films", "film-device", "film-interconnect", "film-passivation", "dies", "die-featured", "partial-dies", "scribe-lines", "dies-pass", "dies-fail", "dies-parametric", "defects-particle", "defects-pattern", "defects-scratch", "defects-residue", "probe-card", "inspection-head"];
const DEFECT_IDS = ["defects-particle", "defects-pattern", "defects-scratch", "defects-residue"];

const circle = (r: number, n = 160) => Array.from({ length: n }, (_, i) => new THREE.Vector2(r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)));

/**
 * Params: d, dieW, dieH, scribe, edgeExclusion (mm), exaggeration (× thickness),
 * mode "explore" | "test", bins (one char per die: p pass, f fail, m out of spec, e edge, u untested),
 * defects [x, z, type, …] (type 0..3), probe (die index or −1), inspected (0..1, share of defects found).
 */
export function build(params: ModelParams = {}): THREE.Object3D {
  const d = (Number(params.d) || 300) as WaferSize;
  const nom = WAFER_NOMINAL[d];
  const R = d / 2;
  const ex = Math.max(1, Number(params.exaggeration ?? 10));
  const T = (nom.thicknessUm / 1000) * ex;
  const f = ex / 10;
  const films = { device: Math.max(0.04, FILM_DRAWN.device * f), interconnect: Math.max(0.05, FILM_DRAWN.interconnect * f), passivation: Math.max(0.03, FILM_DRAWN.passivation * f) };
  const dieH = Math.max(0.03, 0.08 * f);
  const ee = Number(params.edgeExclusion ?? nom.edgeExclusion);
  const layout = waferLayout({ diameter: d, dieW: Number(params.dieW ?? 10), dieH: Number(params.dieH ?? 10), scribe: Number(params.scribe ?? 0.1), edgeExclusion: ee, flatLength: nom.flatLength });
  const dw = Number(params.dieW ?? 10);
  const dh = Number(params.dieH ?? 10);
  const test = params.mode === "test";

  const root = new THREE.Group();
  root.name = `wafer-${d}`;
  const nodes = Object.fromEntries(IDS.map((id) => [id, componentNode(id)])) as Record<string, THREE.Group>;
  for (const id of IDS) if (!["film-device", "film-interconnect", "film-passivation"].includes(id)) root.add(nodes[id]);
  nodes["surface-films"].add(nodes["film-device"], nodes["film-interconnect"], nodes["film-passivation"]);

  const outline = outlinePoints(nom.mark === "flat" ? { R, mark: "flat", flatLength: nom.flatLength } : { R, mark: "notch", notchDepth: 1 }, 360);
  nodes.substrate.add(meshPart(flatSlab(outline, 0, T, Math.min(T * 0.3, 0.6 * f + 0.1))));

  // Films: slightly inside the edge (edge-bead removal), stacked on the substrate.
  const filmOutline = outlinePoints(nom.mark === "flat" ? { R: R - 1, mark: "flat", flatLength: (nom.flatLength ?? 57.5) - 2 } : { R: R - 1, mark: "notch", notchDepth: 1 }, 360);
  let y = T;
  for (const [id, t] of [["film-device", films.device], ["film-interconnect", films.interconnect], ["film-passivation", films.passivation]] as const) {
    nodes[id].add(meshPart(flatSlab(filmOutline, y, t)));
    y += t;
  }
  const top = y;

  // Edge highlight ring and the edge exclusion band.
  nodes["wafer-edge"].add(meshPart(new THREE.TorusGeometry(R + 0.15, Math.max(0.25, T * 0.35), 10, 240).rotateX(Math.PI / 2).translate(0, T / 2, 0)));
  const ring = new THREE.Shape(circle(R - 0.6, 240));
  ring.holes.push(new THREE.Path(circle(R - ee, 240).reverse()));
  const ringGeo = new THREE.ExtrudeGeometry(ring, { depth: dieH * 0.6, bevelEnabled: false, curveSegments: 1 }).rotateX(Math.PI / 2).translate(0, top + dieH * 0.6 + 0.01, 0);
  nodes["edge-exclusion"].add(meshPart(ringGeo));

  // Notch or flat marker.
  if (nom.mark === "notch") {
    nodes.notch.add(meshPart(new THREE.TorusGeometry(3, 0.35, 10, 40).rotateX(Math.PI / 2).translate(0, top + 0.4, -R + 0.5)));
    nodes.notch.add(meshPart(new THREE.ConeGeometry(1.6, 5, 16).rotateX(Math.PI / 2).translate(0, top + 1.2, -R - 6)));
  } else {
    const fd = Math.sqrt(R * R - (nom.flatLength! / 2) ** 2);
    nodes.notch.add(meshPart(new THREE.BoxGeometry(nom.flatLength!, Math.max(0.6, T * 0.6), 0.8).translate(0, T / 2, -fd - 0.6)));
  }

  // Dies.
  const usable = circle(R - 0.3, 180);
  const fd = nom.flatLength ? Math.sqrt(R * R - (nom.flatLength / 2) ** 2) : Infinity;
  const dieY = top + dieH / 2;
  const bins = typeof params.bins === "string" ? params.bins : "";
  const byBin: Record<string, THREE.Vector3Tuple[]> = { dies: [], "dies-pass": [], "dies-fail": [], "dies-parametric": [] };
  const partial: THREE.BufferGeometry[] = [];
  let featured = -1;
  let best = Infinity;
  layout.dies.forEach((s, i) => {
    if (s.complete && Math.hypot(s.x, s.z) < best) {
      best = Math.hypot(s.x, s.z);
      featured = i;
    }
  });
  layout.dies.forEach((s, i) => {
    if (!s.complete) {
      // Clip the die rectangle to the wafer (and the flat).
      // Shape space: x → world x, y → world z (see flatSlab); counter-clockwise.
      let poly = [new THREE.Vector2(s.x - dw / 2, s.z - dh / 2), new THREE.Vector2(s.x + dw / 2, s.z - dh / 2), new THREE.Vector2(s.x + dw / 2, s.z + dh / 2), new THREE.Vector2(s.x - dw / 2, s.z + dh / 2)];
      poly = clipToConvex(poly, usable);
      if (Number.isFinite(fd)) poly = clipPolygon(poly, 0, -1, fd - 0.3);
      if (poly.length > 2) partial.push(flatSlab(poly, top, dieH * 0.8));
      return;
    }
    if (i === featured && !test) return;
    const b = test ? bins[i] : "";
    // In test mode, dies without a result yet ("u") stay plain.
    const key = !test ? "dies" : b === "f" ? "dies-fail" : b === "m" ? "dies-parametric" : b === "p" ? "dies-pass" : "dies";
    byBin[key].push([s.x, dieY, s.z]);
  });
  const dieGeo = new THREE.BoxGeometry(dw, dieH, dh);
  for (const [id, list] of Object.entries(byBin)) if (list.length) nodes[id].add(instancedPart(dieGeo, list));
  if (featured >= 0 && !test) {
    const s = layout.dies[featured];
    nodes["die-featured"].add(meshPart(new THREE.BoxGeometry(dw, dieH * 1.6, dh).translate(s.x, top + dieH * 0.8, s.z)));
  }
  if (partial.length) nodes["partial-dies"].add(meshPart(mergeGeometries(partial, false)!));

  // Scribe lines: streets between dies, inside the usable circle.
  const sc = Number(params.scribe ?? 0.1);
  const px = dw + sc;
  const pz = dh + sc;
  const [ox, oz] = layout.offset;
  const streets: THREE.BufferGeometry[] = [];
  const lim = R - 0.5;
  for (let k = -Math.ceil(R / px) - 1; k <= Math.ceil(R / px) + 1; k++) {
    const x = ox + (k + 0.5) * px;
    if (Math.abs(x) >= lim) continue;
    const half = Math.sqrt(lim * lim - x * x);
    const z0 = Math.max(-half, -fd + 0.3);
    if (half - z0 > 0.5) streets.push(new THREE.BoxGeometry(Math.max(sc, 0.08), dieH * 0.3, half - z0).translate(x, top + dieH * 0.15, (half + z0) / 2));
  }
  for (let k = -Math.ceil(R / pz) - 1; k <= Math.ceil(R / pz) + 1; k++) {
    const z = oz + (k + 0.5) * pz;
    if (Math.abs(z) >= lim || z < -fd + 0.3) continue;
    const half = Math.sqrt(lim * lim - z * z);
    streets.push(new THREE.BoxGeometry(2 * half, dieH * 0.3, Math.max(sc, 0.08)).translate(0, top + dieH * 0.15, z));
  }
  if (streets.length) nodes["scribe-lines"].add(meshPart(mergeGeometries(streets, false)!));

  if (test) {
    // Defects, grouped by type.
    const defects = Array.isArray(params.defects) ? (params.defects as number[]) : [];
    const shown = Math.round((defects.length / 3) * Math.min(1, Math.max(0, Number(params.inspected ?? 1))));
    const groups: THREE.Vector3Tuple[][] = [[], [], [], []];
    for (let k = 0; k < shown; k++) groups[defects[k * 3 + 2] | 0]?.push([defects[k * 3], top + dieH * 2.2, defects[k * 3 + 1]]);
    const mark = new THREE.CylinderGeometry(d / 260, d / 260, dieH * 1.5, 10);
    groups.forEach((g, k) => g.length && nodes[DEFECT_IDS[k]].add(instancedPart(mark, g)));

    const probe = Number(params.probe ?? -1);
    if (probe >= 0 && layout.dies[probe]) {
      const s = layout.dies[probe];
      const h = top + Math.max(dw, dh) * 1.2;
      const card = new THREE.Shape(circle(Math.max(dw, dh) * 2.2, 64));
      card.holes.push(new THREE.Path(circle(Math.max(dw, dh) * 0.7, 48).reverse()));
      nodes["probe-card"].add(meshPart(new THREE.ExtrudeGeometry(card, { depth: 1.6, bevelEnabled: false }).rotateX(Math.PI / 2).translate(s.x, h + 1.6, s.z)));
      const needles: THREE.BufferGeometry[] = [];
      const n = 10;
      for (let k = 0; k < n; k++) {
        for (const side of [-1, 1]) {
          const along = -dw / 2 + ((k + 0.5) / n) * dw;
          const a = new THREE.Vector3(s.x + along * 1.2, h, s.z + side * Math.max(dw, dh) * 0.72);
          const b = new THREE.Vector3(s.x + along * 0.9, top + dieH, s.z + side * dh * 0.42);
          const len = a.distanceTo(b);
          const g = new THREE.CylinderGeometry(0.08, 0.08, len, 6);
          g.translate(0, len / 2, 0);
          g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
          g.translate(a.x, a.y, a.z);
          needles.push(g);
        }
      }
      nodes["probe-card"].add(meshPart(mergeGeometries(needles, false)!, { materialId: "tungsten" }));
    }
    if (params.head) {
      nodes["inspection-head"].add(meshPart(new THREE.CylinderGeometry(d * 0.035, d * 0.05, d * 0.08, 32).translate(-0.25 * d, 0.32 * d + d * 0.04, 0.1 * d)));
    }
  }

  root.updateMatrixWorld(true);
  return root;
}
