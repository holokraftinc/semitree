import * as THREE from "three";
import { boxFromBounds, hexPrismX } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import { NW, nwOuter, nwStackTop } from "./nanowire.geometry";

/** Procedural gate-all-around nanowire n-FET (nm). Ids match `nanowire.meta.ts`. */
function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center });
}

/** Extrude a 2D cross-section (y, z plane) along x from x0 to x1. */
function alongX(shape: THREE.Shape, x0: number, x1: number): THREE.Mesh {
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 28 });
  // Shape (sx, sy) → (z, y); extrusion z → x.
  g.rotateY(Math.PI / 2);
  g.translate(x0, 0, 0);
  g.computeVertexNormals();
  return meshPart(g, {});
}
const circle = (cz: number, cy: number, r: number) => {
  const p = new THREE.Path();
  p.absarc(cz, cy, r, 0, Math.PI * 2, false);
  return p;
};
/** Rectangle (z0..z1, y0..y1) with round holes at the wire centres. */
function rectWithHoles(z0: number, z1: number, y0: number, y1: number, holes: number[], r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(z0, y0);
  s.lineTo(z1, y0);
  s.lineTo(z1, y1);
  s.lineTo(z0, y1);
  s.lineTo(z0, y0);
  for (const cy of holes) s.holes.push(circle(0, cy, r));
  return s;
}
function ring(cy: number, rOut: number, rIn: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, cy, rOut, 0, Math.PI * 2, false);
  s.holes.push(circle(0, cy, rIn));
  return s;
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "gaa-nanowire";
  const r = NW.radius, hk = NW.hk, w = nwOuter, gl = NW.gate.length / 2, gz = NW.gate.halfZ, top = NW.gate.top;

  const substrate = componentNode("substrate");
  substrate.add(box([-NW.x, -NW.depth, -NW.z], [NW.x, 0, NW.z]));
  substrate.add(box([-NW.x, 0, -r], [NW.x, NW.stiTop, r]));
  root.add(substrate);

  const sti = componentNode("sti");
  sti.add(box([-NW.x, 0, -NW.z], [NW.x, NW.stiTop, -r]));
  sti.add(box([-NW.x, 0, r], [NW.x, NW.stiTop, NW.z]));
  root.add(sti);

  const wires = componentNode("nanowires");
  NW.centres.forEach((cy, i) => {
    const n = componentNode(`wire-${i + 1}`);
    const g = new THREE.CylinderGeometry(r, r, NW.wireEnd * 2, 32);
    g.rotateZ(Math.PI / 2);
    n.add(meshPart(g, { position: [0, cy, 0] }));
    wires.add(n);
  });
  root.add(wires);

  const gate = componentNode("gate");
  const diel = componentNode("gate-dielectric");
  const metal = componentNode("gate-metal");
  NW.centres.forEach((cy) => diel.add(alongX(ring(cy, r + hk, r), -gl, gl)));
  diel.add(box([-gl, NW.stiTop, -gz], [gl, NW.stiTop + hk, gz]));
  // Metal: one extruded block with round openings for the wires and their dielectric, plus the side columns.
  const yMin = NW.stiTop + hk;
  metal.add(alongX(rectWithHoles(-w, w, yMin, top, NW.centres as unknown as number[], r + hk), -gl, gl));
  metal.add(box([-gl, yMin, -gz], [gl, top, -w]));
  metal.add(box([-gl, yMin, w], [gl, top, gz]));
  gate.add(diel, metal);
  root.add(gate);

  const spacers = componentNode("spacers");
  const inner = componentNode("inner-spacers");
  for (const [x0, x1] of [[-gl - NW.spacer, -gl], [gl, gl + NW.spacer]]) {
    spacers.add(box([x0, nwStackTop, -gz], [x1, top, gz]));
    spacers.add(box([x0, NW.stiTop, -gz], [x1, nwStackTop, -w]));
    spacers.add(box([x0, NW.stiTop, w], [x1, nwStackTop, gz]));
    inner.add(alongX(rectWithHoles(-w, w, NW.stiTop, nwStackTop, NW.centres as unknown as number[], r), x0, x1));
  }
  root.add(spacers, inner);

  const e = NW.epi, len = e.end - e.start;
  const epiGeo = hexPrismX(len, e.halfZ * 2, e.top - e.bottom, 0.7);
  for (const [id, s] of [["source", -1], ["drain", 1]] as const) {
    const n = componentNode(id);
    n.add(meshPart(epiGeo, { position: [s * (e.start + len / 2), (e.top + e.bottom) / 2, 0] }));
    root.add(n);
  }
  const k = NW.contact;
  const sc = componentNode("source-contact");
  sc.add(box([-k.outer, k.bottom, -k.halfZ], [-k.inner, k.top, k.halfZ]));
  const dc = componentNode("drain-contact");
  dc.add(box([k.inner, k.bottom, -k.halfZ], [k.outer, k.top, k.halfZ]));
  const gc = componentNode("gate-contact");
  gc.add(box([-4, top, 22], [4, k.top + 4, 32]));
  root.add(sc, dc, gc);
  root.updateMatrixWorld(true);
  return root;
}
