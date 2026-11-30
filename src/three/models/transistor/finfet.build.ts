import * as THREE from "three";
import { boxFromBounds, hexPrismX } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { FF, FIN, FIN_CENTERS } from "./finfet.meta";

/**
 * Procedural FinFET geometry (nm). Pure three.js, runs without WebGL.
 * Used by `npm run models:build` to produce the GLB, and by unit tests.
 */

type Range = [number, number];

/** Z intervals across the device that avoid the fins (fins widened by `pad`). */
function gapsBetweenFins(pad: number): Range[] {
  const zMin = -FF.substrate.z, zMax = FF.substrate.z;
  const out: Range[] = [];
  let cursor = zMin;
  for (const c of FIN_CENTERS) {
    const a = c - FIN.width / 2 - pad;
    if (a > cursor) out.push([cursor, a]);
    cursor = c + FIN.width / 2 + pad;
  }
  if (zMax > cursor) out.push([cursor, zMax]);
  return out;
}

function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple, materialId?: MaterialId) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center, materialId });
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "finfet";
  const sx = FF.substrate.x, sz = FF.substrate.z;

  // Substrate
  const substrate = componentNode("substrate");
  substrate.add(box([-sx, -FF.substrate.depth, -sz], [sx, 0, sz]));
  root.add(substrate);

  // STI between fins
  const sti = componentNode("sti");
  for (const [z0, z1] of gapsBetweenFins(0)) sti.add(box([-sx, 0, z0], [sx, FF.stiTop, z1]));
  root.add(sti);

  // Fins
  const fins = componentNode("fins");
  FIN_CENTERS.forEach((c, i) => {
    const fin = componentNode(`fin-${i + 1}`);
    fin.add(box([-FIN.length / 2, 0, c - FIN.width / 2], [FIN.length / 2, FIN.top, c + FIN.width / 2]));
    fins.add(fin);
  });
  root.add(fins);

  // Gate stack
  const g = FF.gate, hk = FF.highK, gx: Range = [-g.length / 2, g.length / 2];
  const gate = componentNode("gate");
  const dielectric = componentNode("gate-dielectric");
  for (const c of FIN_CENTERS) {
    const w = FIN.width / 2;
    dielectric.add(box([gx[0], FIN.top, c - w - hk], [gx[1], FIN.top + hk, c + w + hk])); // over fin top
    dielectric.add(box([gx[0], FF.stiTop, c - w - hk], [gx[1], FIN.top, c - w])); // left wall
    dielectric.add(box([gx[0], FF.stiTop, c + w], [gx[1], FIN.top, c + w + hk])); // right wall
  }
  for (const [z0, z1] of gapsBetweenFins(hk)) dielectric.add(box([gx[0], FF.stiTop, z0], [gx[1], FF.stiTop + hk, z1]));
  const metal = componentNode("gate-metal");
  for (const [z0, z1] of gapsBetweenFins(hk)) metal.add(box([gx[0], FF.stiTop + hk, z0], [gx[1], FIN.top + hk, z1]));
  metal.add(box([gx[0], FIN.top + hk, -sz], [gx[1], g.top, sz]));
  gate.add(dielectric, metal);
  root.add(gate);

  // Spacers on both sides of the gate
  const spacers = componentNode("spacers");
  for (const [x0, x1] of [[gx[0] - FF.spacer, gx[0]], [gx[1], gx[1] + FF.spacer]] as Range[]) {
    for (const [z0, z1] of gapsBetweenFins(0)) spacers.add(box([x0, FF.stiTop, z0], [x1, FIN.top, z1]));
    spacers.add(box([x0, FIN.top, -sz], [x1, g.top, sz]));
  }
  root.add(spacers);

  // Raised source / drain epitaxy (faceted)
  const e = FF.epi;
  const epiLen = e.end - e.start;
  const epiGeo = hexPrismX(epiLen, e.width, e.top - e.bottom);
  for (const [id, sign] of [["source", -1], ["drain", 1]] as const) {
    const node = componentNode(id);
    for (const c of FIN_CENTERS) {
      node.add(meshPart(epiGeo, { position: [sign * (e.start + epiLen / 2), (e.top + e.bottom) / 2, c] }));
    }
    root.add(node);
  }

  // Contacts
  const k = FF.contact;
  const sc = componentNode("source-contact");
  sc.add(box([-k.outer, k.bottom, -k.z], [-k.inner, k.top, k.z]));
  const dc = componentNode("drain-contact");
  dc.add(box([k.inner, k.bottom, -k.z], [k.outer, k.top, k.z]));
  const gc = componentNode("gate-contact");
  const q = FF.gateContact;
  gc.add(box([-q.x, g.top, q.z0], [q.x, q.top, q.z1]));
  root.add(sc, dc, gc);

  return root;
}
