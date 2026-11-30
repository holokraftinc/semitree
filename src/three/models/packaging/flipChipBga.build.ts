import * as THREE from "three";
import { boxFromBounds, frameBoxes, gridPoints, roundedSlab } from "../../utils/geometryUtils";
import { componentNode, instancedPart, meshPart } from "../../utils/modelUtils";
import { PKG, PKG_Y } from "./flipChipBga.meta";

/**
 * Procedural geometry for the flip-chip BGA package. Pure three.js (no WebGL
 * needed), so it runs in unit tests and in the GLB export script.
 * Hierarchy and ids match `flipChipBga.meta.ts`.
 */
export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "flip-chip-bga";
  const s = PKG.substrate;

  // --- BGA balls (instanced) ------------------------------------------------
  const ballGeo = new THREE.SphereGeometry(PKG.ball.diameter / 2, 14, 10);
  const balls = componentNode("bga-balls");
  const ballY = PKG.ball.height / 2;
  balls.add(
    instancedPart(ballGeo, gridPoints(PKG.ball.count, PKG.ball.pitch, ballY, PKG.ball.depopulate), {
      name: "balls",
      scale: [1, PKG.ball.height / PKG.ball.diameter, 1],
    }),
  );
  root.add(balls);

  // --- Land-side capacitors (centre, under the substrate) -------------------
  const caps = componentNode("land-side-capacitors");
  const capGeo = new THREE.BoxGeometry(PKG.cap.l, PKG.cap.h, PKG.cap.w);
  const capY = PKG_Y.subBottom - PKG.cap.h / 2;
  for (const [x, z] of [[-1.4, -1.2], [0, -1.2], [1.4, -1.2], [-1.4, 1.2], [0, 1.2], [1.4, 1.2]] as const) {
    caps.add(meshPart(capGeo, { position: [x, capY, z] }));
    // Metal terminations at both ends.
    const termGeo = new THREE.BoxGeometry(0.12, PKG.cap.h * 1.02, PKG.cap.w * 1.02);
    caps.add(meshPart(termGeo, { position: [x - PKG.cap.l / 2 + 0.06, capY, z], materialId: "solder" }));
    caps.add(meshPart(termGeo, { position: [x + PKG.cap.l / 2 - 0.06, capY, z], materialId: "solder" }));
  }
  root.add(caps);

  // --- Substrate stack --------------------------------------------------------
  const substrate = componentNode("substrate");
  let y = PKG_Y.subBottom;
  const layer = (id: string, t: number, material?: "solder-mask") => {
    const node = componentNode(id);
    const geo = roundedSlab(PKG.size, PKG.size, t, 0.15);
    node.add(meshPart(geo, { position: [0, y + t / 2, 0], materialId: material }));
    y += t;
    substrate.add(node);
    return node;
  };
  layer("substrate-buildup-bottom", s.bottomBuildUp);
  const core = layer("substrate-core", s.core);
  // Plated through-holes, visible in cutaway / X-ray.
  const pthGeo = new THREE.CylinderGeometry(0.08, 0.08, s.core * 1.001, 10);
  const pthY = PKG_Y.subBottom + s.bottomBuildUp + s.core / 2;
  const pth = instancedPart(pthGeo, gridPoints(9, 1.4, pthY, 3), { name: "plated-through-holes", materialId: "copper" });
  core.add(pth);
  layer("substrate-buildup-top", s.topBuildUp);
  layer("substrate-solder-mask", s.mask, "solder-mask");
  root.add(substrate);

  // --- Underfill and C4 bumps ------------------------------------------------
  const uf = componentNode("underfill");
  uf.add(
    meshPart(roundedSlab(PKG.underfill.size, PKG.underfill.size, PKG.bumps.height, 0.6), {
      position: [0, PKG_Y.subTop + PKG.bumps.height / 2, 0],
    }),
  );
  root.add(uf);

  const bumps = componentNode("c4-bumps");
  const bumpGeo = new THREE.SphereGeometry(PKG.bumps.diameter / 2, 8, 6);
  bumps.add(
    instancedPart(bumpGeo, gridPoints(PKG.bumps.count, PKG.bumps.pitch, PKG_Y.subTop + PKG.bumps.height / 2), {
      name: "bumps",
      scale: [1, PKG.bumps.height / PKG.bumps.diameter, 1],
    }),
  );
  root.add(bumps);

  // --- Die ------------------------------------------------------------------
  const die = componentNode("die");
  const beol = componentNode("die-beol");
  const beolBox = boxFromBounds(
    [-PKG.die.size / 2, PKG_Y.bumpTop, -PKG.die.size / 2],
    [PKG.die.size / 2, PKG_Y.bumpTop + PKG.die.beol, PKG.die.size / 2],
  );
  beol.add(meshPart(beolBox.geometry, { position: beolBox.center }));
  const bulk = componentNode("die-bulk");
  const bulkBox = boxFromBounds(
    [-PKG.die.size / 2, PKG_Y.bumpTop + PKG.die.beol, -PKG.die.size / 2],
    [PKG.die.size / 2, PKG_Y.dieTop, PKG.die.size / 2],
  );
  bulk.add(meshPart(bulkBox.geometry, { position: bulkBox.center }));
  die.add(beol, bulk);
  root.add(die);

  // --- TIM ------------------------------------------------------------------
  const tim = componentNode("tim");
  const timBox = boxFromBounds(
    [-PKG.die.size / 2 + 0.1, PKG_Y.dieTop, -PKG.die.size / 2 + 0.1],
    [PKG.die.size / 2 - 0.1, PKG_Y.timTop, PKG.die.size / 2 - 0.1],
  );
  tim.add(meshPart(timBox.geometry, { position: timBox.center }));
  root.add(tim);

  // --- Lid --------------------------------------------------------------------
  const lid = componentNode("lid");
  const lidTop = componentNode("lid-top");
  lidTop.add(
    meshPart(roundedSlab(PKG.lid.size, PKG.lid.size, PKG.lid.top, 0.5), {
      position: [0, PKG_Y.timTop + PKG.lid.top / 2, 0],
    }),
  );
  const skirt = componentNode("lid-skirt");
  const skirtBottom = PKG_Y.subTop + PKG.lid.adhesive;
  const skirtH = PKG_Y.timTop - skirtBottom;
  for (const b of frameBoxes(PKG.lid.size, PKG.lid.size, PKG.lid.wall, skirtH)) {
    skirt.add(meshPart(b.geometry, { position: [b.center[0], skirtBottom + skirtH / 2, b.center[2]] }));
  }
  const adhesive = componentNode("lid-adhesive");
  for (const b of frameBoxes(PKG.lid.size - 0.1, PKG.lid.size - 0.1, PKG.lid.wall - 0.1, PKG.lid.adhesive)) {
    adhesive.add(meshPart(b.geometry, { position: [b.center[0], PKG_Y.subTop + PKG.lid.adhesive / 2, b.center[2]] }));
  }
  lid.add(lidTop, skirt, adhesive);
  root.add(lid);

  return root;
}
