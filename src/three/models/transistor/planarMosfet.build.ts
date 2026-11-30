import * as THREE from "three";
import { boxFromBounds } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { PL } from "./planarMosfet.geometry";

/** Procedural planar n-MOSFET (nm). Ids match `planarMosfet.meta.ts`. */
function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple, materialId?: MaterialId) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center, materialId });
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "planar-mosfet";
  const { x, z, active: a, well, depth, sti, gate: g, ox, spacer: sp, contact: k } = PL;
  const L = g.length / 2;

  const substrate = componentNode("substrate");
  substrate.add(box([-x, -depth, -z], [x, -sti, z]));
  substrate.add(box([-x, -sti, -a], [x, -well, a]));
  substrate.add(box([-L, -well, -a], [L, -PL.channelDepth, a]));
  root.add(substrate);

  const isolation = componentNode("sti");
  isolation.add(box([-x, -sti, -z], [x, 0, -a]));
  isolation.add(box([-x, -sti, a], [x, 0, z]));
  root.add(isolation);

  const channel = componentNode("channel");
  channel.add(box([-L, -PL.channelDepth, -a], [L, 0, a]));
  root.add(channel);

  for (const [id, s] of [["source", -1], ["drain", 1]] as const) {
    const n = componentNode(id);
    n.add(box(s < 0 ? [-x, -well, -a] : [L, -well, -a], s < 0 ? [-L, 0, a] : [x, 0, a]));
    root.add(n);
  }

  const gate = componentNode("gate");
  const diel = componentNode("gate-dielectric");
  diel.add(box([-L, 0, -a - 6], [L, ox, a + 6]));
  const metal = componentNode("gate-metal");
  metal.add(box([-L, ox, -a - 8], [L, g.top, a + 8]));
  gate.add(diel, metal);
  root.add(gate);

  const spacers = componentNode("spacers");
  spacers.add(box([-L - sp, 0, -a - 6], [-L, g.top, a + 6]));
  spacers.add(box([L, 0, -a - 6], [L + sp, g.top, a + 6]));
  root.add(spacers);

  const sc = componentNode("source-contact");
  sc.add(box([-k.outer, 0, -k.z], [-k.inner, k.top, k.z]));
  const dc = componentNode("drain-contact");
  dc.add(box([k.inner, 0, -k.z], [k.outer, k.top, k.z]));
  const gc = componentNode("gate-contact");
  gc.add(box([-6, g.top, a - 4], [6, k.top + 5, a + 8]));
  root.add(sc, dc, gc);
  root.updateMatrixWorld(true);
  return root;
}
