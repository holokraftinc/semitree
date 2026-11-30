import * as THREE from "three";
import { boxFromBounds } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { NC, NC_Y } from "./nanoChannel.geometry";

/** Procedural nanoscale channel cross-section (nm). Ids match `nanoChannel.meta.ts`. */
function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple, materialId?: MaterialId) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center, materialId });
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "nano-channel";
  const z = NC.halfZ, g = NC.gateHalf;

  const body = componentNode("body");
  body.add(box([-NC.x, -NC.bodyDepth, -z], [NC.x, -NC.junction, z]));
  body.add(box([-g, -NC.junction, -z], [g, -NC.inversion, z]));
  root.add(body);

  // Depletion region: drawn slightly wider than the slice so it reads as a translucent overlay.
  const dep = componentNode("depletion-region");
  dep.add(box([-NC.depletion.halfX, NC.depletion.bottom, -z - 0.4], [NC.depletion.halfX, -0.05, z + 0.4]));
  root.add(dep);

  for (const [id, s] of [["source", -1], ["drain", 1]] as const) {
    const n = componentNode(id);
    n.add(box(s < 0 ? [-NC.x, -NC.junction, -z] : [g, -NC.junction, -z], s < 0 ? [-g, 0, z] : [NC.x, 0, z]));
    root.add(n);
  }

  const inv = componentNode("inversion-layer");
  inv.add(box([-g, -NC.inversion, -z], [g, 0, z]));
  root.add(inv);

  const stack = componentNode("gate-stack");
  const il = componentNode("interfacial-oxide");
  il.add(box([-g, 0, -z], [g, NC.interfacial, z]));
  const hk = componentNode("high-k");
  hk.add(box([-g, NC.interfacial, -z], [g, NC_Y.oxTop, z]));
  const metal = componentNode("gate-electrode");
  metal.add(box([-g, NC_Y.oxTop, -z], [g, NC.gateTop, z]));
  stack.add(il, hk, metal);
  root.add(stack);

  const sp = componentNode("spacers");
  sp.add(box([-g - NC.spacer, 0, -z], [-g, NC.gateTop, z]));
  sp.add(box([g, 0, -z], [g + NC.spacer, NC.gateTop, z]));
  root.add(sp);
  root.updateMatrixWorld(true);
  return root;
}
