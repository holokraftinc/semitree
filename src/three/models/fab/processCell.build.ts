import * as THREE from "three";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { ModelParams } from "../../types";
import { mergedBoxes } from "./boxGeometry";
import { CELL, CELL_MATERIALS } from "./processCell.meta";

/**
 * Builds the device region from emulator output. Params:
 *  - boxes: { [renderMaterial]: [x0, x1, y0, y1, z0, z1, …] } in nm, x 0..1600, z 0..800
 *  - mask: { rects: [x0, x1, z0, z1, …], invert, shift } or null: the photomask above the wafer
 *  - pad: whether the CMP pad rests on the surface
 */
export function build(params: ModelParams = {}): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "process-cell";
  const boxes = (params.boxes ?? {}) as Record<string, number[]>;
  const off: [number, number, number] = [-CELL.width / 2, 0, -CELL.depth / 2];
  let top = 0;
  for (const [m, id] of CELL_MATERIALS) {
    const node = componentNode(id);
    const b = boxes[m];
    if (b && b.length >= 6) {
      node.add(meshPart(mergedBoxes(b, off)));
      for (let k = 3; k < b.length; k += 6) top = Math.max(top, b[k]);
    }
    root.add(node);
  }

  const mask = componentNode("photomask");
  const m = params.mask as { rects: number[]; invert: boolean; shift: number } | null | undefined;
  if (m) {
    const y = top + 450;
    const t = 70;
    mask.add(meshPart(mergedBoxes([0, CELL.width, y, y + t, 0, CELL.depth], off), { materialId: "quartz" }));
    mask.add(meshPart(mergedBoxes(chromeBoxes(m.rects, m.invert, m.shift, y - 12, y), off), { materialId: "chrome" }));
  }
  root.add(mask);

  const pad = componentNode("cmp-pad");
  if (params.pad) pad.add(meshPart(mergedBoxes([-150, CELL.width + 150, top, top + 160, -100, CELL.depth + 100], off)));
  root.add(pad);

  root.updateMatrixWorld(true);
  return root;
}

/** Chrome where the mask is opaque: rasterised at 10 × 25 nm and merged into runs. */
function chromeBoxes(rects: number[], invert: boolean, shift: number, y0: number, y1: number): number[] {
  const out: number[] = [];
  const dx = 10, dz = 25;
  const nx = CELL.width / dx, nz = CELL.depth / dz;
  for (let iz = 0; iz < nz; iz++) {
    let start = -1;
    for (let ix = 0; ix <= nx; ix++) {
      let opaque = false;
      if (ix < nx) {
        const x = (ix + 0.5) * dx - shift;
        const z = (iz + 0.5) * dz;
        let clear = false;
        for (let k = 0; k + 3 < rects.length; k += 4) if (x >= rects[k] && x < rects[k + 1] && z >= rects[k + 2] && z < rects[k + 3]) clear = true;
        opaque = invert ? clear : !clear;
      }
      if (opaque && start < 0) start = ix;
      if (!opaque && start >= 0) {
        out.push(start * dx, ix * dx, y0, y1, iz * dz, (iz + 1) * dz);
        start = -1;
      }
    }
  }
  return out;
}
