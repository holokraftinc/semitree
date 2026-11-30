import * as THREE from "three";
import { boxFromBounds, hexPrismX } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { GA, sheetTop } from "./gaa.geometry";

/** Procedural gate-all-around nanosheet n-FET (nm). Ids match `gaa.meta.ts`. */
function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple, materialId?: MaterialId) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center, materialId });
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "gaa-nanosheet";
  const w = GA.sheetHalfWidth, hk = GA.hk, gl = GA.gate.length / 2, gz = GA.gate.halfZ, top = GA.gate.top;

  const substrate = componentNode("substrate");
  substrate.add(box([-GA.x, -GA.depth, -GA.z], [GA.x, 0, GA.z]));
  // Sub-fin under the sheet stack.
  substrate.add(box([-GA.x, 0, -w], [GA.x, GA.stiTop, w]));
  root.add(substrate);

  const sti = componentNode("sti");
  sti.add(box([-GA.x, 0, -GA.z], [GA.x, GA.stiTop, -w]));
  sti.add(box([-GA.x, 0, w], [GA.x, GA.stiTop, GA.z]));
  root.add(sti);

  const sheets = componentNode("nanosheets");
  GA.sheetBottoms.forEach((y0, i) => {
    const s = componentNode(`sheet-${i + 1}`);
    s.add(box([-GA.sheetEnd, y0, -w], [GA.sheetEnd, sheetTop(i), w]));
    sheets.add(s);
  });
  root.add(sheets);

  const gate = componentNode("gate");
  const diel = componentNode("gate-dielectric");
  const metal = componentNode("gate-metal");
  // Dielectric shells around each sheet inside the gate, and on the sub-fin / isolation.
  GA.sheetBottoms.forEach((y0, i) => {
    const y1 = sheetTop(i);
    diel.add(box([-gl, y1, -w - hk], [gl, y1 + hk, w + hk]));
    diel.add(box([-gl, y0 - hk, -w - hk], [gl, y0, w + hk]));
    diel.add(box([-gl, y0, -w - hk], [gl, y1, -w]));
    diel.add(box([-gl, y0, w], [gl, y1, w + hk]));
  });
  diel.add(box([-gl, GA.stiTop, -gz], [gl, GA.stiTop + hk, gz]));
  // Metal: side columns, then the gaps between sheets, then above the stack.
  const yMin = GA.stiTop + hk;
  metal.add(box([-gl, yMin, -gz], [gl, top, -w - hk]));
  metal.add(box([-gl, yMin, w + hk], [gl, top, gz]));
  let y = yMin;
  GA.sheetBottoms.forEach((y0, i) => {
    if (y0 - hk > y) metal.add(box([-gl, y, -w - hk], [gl, y0 - hk, w + hk]));
    y = sheetTop(i) + hk;
  });
  metal.add(box([-gl, y, -w - hk], [gl, top, w + hk]));
  gate.add(diel, metal);
  root.add(gate);

  // Outer spacers above and beside the stack; inner spacers between the sheets.
  const spacers = componentNode("spacers");
  const inner = componentNode("inner-spacers");
  for (const [x0, x1] of [[-gl - GA.spacer, -gl], [gl, gl + GA.spacer]]) {
    spacers.add(box([x0, sheetTop(2), -gz], [x1, top, gz]));
    spacers.add(box([x0, GA.stiTop, -gz], [x1, sheetTop(2), -w]));
    spacers.add(box([x0, GA.stiTop, w], [x1, sheetTop(2), gz]));
    let yy: number = GA.stiTop;
    GA.sheetBottoms.forEach((y0, i) => {
      inner.add(box([x0, yy, -w], [x1, y0, w]));
      yy = sheetTop(i);
    });
  }
  root.add(spacers, inner);

  const e = GA.epi, len = e.end - e.start;
  const epiGeo = hexPrismX(len, e.halfZ * 2, e.top - e.bottom, 0.7);
  for (const [id, s] of [["source", -1], ["drain", 1]] as const) {
    const n = componentNode(id);
    n.add(meshPart(epiGeo, { position: [s * (e.start + len / 2), (e.top + e.bottom) / 2, 0] }));
    root.add(n);
  }
  const k = GA.contact;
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
