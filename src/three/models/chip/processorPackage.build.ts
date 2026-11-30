import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { boxFromBounds, frameBoxes, gridPoints, roundedSlab } from "../../utils/geometryUtils";
import { componentNode, instancedPart, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { CPU, CPU_Y, HBM_X, fit, rectGrid } from "./processorPackage.geometry";

/**
 * Procedural 2.5D processor package (mm): circuit board, solder balls,
 * organic substrate with copper routing, C4 bumps, silicon interposer with
 * TSVs and redistribution wiring, microbumps, a compute die, two memory
 * stacks, underfill, thermal interface and the heat spreader. Ids match
 * `processorPackage.meta.ts`. Pure three.js: runs in Node for tests.
 */

type Box = [min: THREE.Vector3Tuple, max: THREE.Vector3Tuple];

/** Merge many boxes into one geometry (one draw call). */
function mergedBoxes(boxes: Box[]): THREE.BufferGeometry {
  const geos = boxes.map(([min, max]) => {
    const b = boxFromBounds(min, max);
    b.geometry.translate(...b.center);
    return b.geometry;
  });
  const merged = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  return merged;
}

function slab(id: string, size: [number, number], y0: number, t: number, material?: MaterialId, radius: number = CPU.substrate.corner) {
  const node = componentNode(id);
  node.add(meshPart(roundedSlab(size[0], size[1], t, radius), { position: [0, y0 + t / 2, 0], materialId: material }));
  return node;
}

/** Substrate fan-out: Manhattan traces from the interposer shadow to the package edge. */
function substrateTraces(y: number, t: number): Box[] {
  const out: Box[] = [];
  const w = 0.09;
  const ix = CPU.interposer.x / 2 + 0.6, iz = CPU.interposer.z / 2 + 0.6, edge = CPU.substrate.size / 2 - 1.2;
  for (let k = 0; k < 14; k++) {
    const off = -9 + k * 1.4;
    // ±X sides: out along X, then a jog in Z.
    for (const s of [1, -1]) {
      const zEnd = off * 1.35;
      out.push([[Math.min(s * ix, s * (edge - 3)), y, off - w / 2], [Math.max(s * ix, s * (edge - 3)), y + t, off + w / 2]]);
      out.push([[s * (edge - 3) - w / 2, y, Math.min(off, zEnd)], [s * (edge - 3) + w / 2, y + t, Math.max(off, zEnd) + w]]);
      out.push([[Math.min(s * (edge - 3), s * edge), y, zEnd - w / 2], [Math.max(s * (edge - 3), s * edge), y + t, zEnd + w / 2]]);
    }
  }
  for (let k = 0; k < 18; k++) {
    const off = -13 + k * 1.5;
    for (const s of [1, -1]) {
      out.push([[off - w / 2, y, Math.min(s * iz, s * edge)], [off + w / 2, y + t, Math.max(s * iz, s * edge)]]);
    }
  }
  return out;
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "processor-package";
  const Y = CPU_Y;

  // --- Circuit board (PCB) ---------------------------------------------------
  const pcb = componentNode("pcb");
  pcb.add(slab("pcb-laminate", [CPU.pcb.size, CPU.pcb.size], -CPU.pcb.thickness, CPU.pcb.thickness, "fr4", 1));
  const pcbCopper = componentNode("pcb-copper");
  const ballPts = gridPoints(CPU.ball.count, CPU.ball.pitch, CPU.pcb.pad / 2, CPU.ball.depopulate);
  pcbCopper.add(instancedPart(new THREE.CylinderGeometry(0.28, 0.28, CPU.pcb.pad, 12), ballPts, { name: "pads" }));
  const pcbTraces: Box[] = [];
  const half = ((CPU.ball.count - 1) / 2) * CPU.ball.pitch;
  for (let k = 0; k < CPU.ball.count; k += 2) {
    const c = -half + k * CPU.ball.pitch;
    for (const s of [1, -1]) {
      pcbTraces.push([[Math.min(s * half, s * 29), 0, c - 0.06], [Math.max(s * half, s * 29), CPU.pcb.pad * 0.8, c + 0.06]]);
      pcbTraces.push([[c - 0.06, 0, Math.min(s * half, s * 29)], [c + 0.06, CPU.pcb.pad * 0.8, Math.max(s * half, s * 29)]]);
    }
  }
  pcbCopper.add(meshPart(mergedBoxes(pcbTraces), { position: [0, 0, 0] }));
  pcb.add(pcbCopper);
  root.add(pcb);

  // --- Solder balls (BGA) ------------------------------------------------------
  const balls = componentNode("bga-balls");
  const ballGeo = new THREE.SphereGeometry(CPU.ball.diameter / 2, 12, 8);
  balls.add(
    instancedPart(ballGeo, gridPoints(CPU.ball.count, CPU.ball.pitch, CPU.pcb.pad + CPU.ball.height / 2, CPU.ball.depopulate), {
      name: "balls",
      scale: [1, CPU.ball.height / CPU.ball.diameter, 1],
    }),
  );
  root.add(balls);

  // --- Land-side capacitors in the depopulated ball field ---------------------
  const caps = componentNode("land-side-capacitors");
  const capGeo = new THREE.BoxGeometry(CPU.cap.l, CPU.cap.h * 0.8, CPU.cap.w);
  const termGeo = new THREE.BoxGeometry(0.16, CPU.cap.h * 0.82, CPU.cap.w * 1.02);
  const capY = Y.subBottom - (CPU.cap.h * 0.8) / 2;
  for (const x of [-2.4, 0, 2.4]) {
    for (const z of [-2, 0, 2]) {
      caps.add(meshPart(capGeo, { position: [x, capY, z] }));
      caps.add(meshPart(termGeo, { position: [x - CPU.cap.l / 2 + 0.08, capY, z], materialId: "solder" }));
      caps.add(meshPart(termGeo, { position: [x + CPU.cap.l / 2 - 0.08, capY, z], materialId: "solder" }));
    }
  }
  root.add(caps);

  // --- Package substrate --------------------------------------------------------
  const sub = componentNode("substrate");
  const S = CPU.substrate, size: [number, number] = [S.size, S.size];
  sub.add(slab("substrate-mask-bottom", size, Y.subBottom, S.mask, "solder-mask"));
  sub.add(slab("substrate-buildup-bottom", size, Y.maskBottomTop, S.buildUp));
  const core = slab("substrate-core", size, Y.buildUpBottomTop, S.core);
  sub.add(core);
  const vias = componentNode("substrate-vias");
  const pthPts = rectGrid(13, 11, 2.2, Y.buildUpBottomTop + S.core / 2);
  vias.add(instancedPart(new THREE.CylinderGeometry(0.1, 0.1, S.core, 10), pthPts, { name: "plated-through-holes", materialId: "copper" }));
  // Stacked micro-vias through the build-up layers above and below each through-hole.
  const microGeo = new THREE.CylinderGeometry(0.05, 0.035, S.buildUp, 8);
  vias.add(instancedPart(microGeo, pthPts.map(([x, , z]) => [x, Y.coreTop + S.buildUp / 2, z] as [number, number, number]), { name: "micro-vias-top", materialId: "copper" }));
  vias.add(instancedPart(microGeo, pthPts.map(([x, , z]) => [x, Y.maskBottomTop + S.buildUp / 2, z] as [number, number, number]), { name: "micro-vias-bottom", materialId: "copper" }));
  sub.add(vias);
  const routing = componentNode("substrate-routing");
  routing.add(meshPart(mergedBoxes(substrateTraces(Y.coreTop + S.buildUp * 0.45, 0.025)), { position: [0, 0, 0], materialId: "copper" }));
  routing.add(meshPart(mergedBoxes(substrateTraces(Y.maskBottomTop + S.buildUp * 0.5, 0.025).map(([a, b]) => [[a[2], a[1], a[0]], [b[2], b[1], b[0]]] as Box)), { position: [0, 0, 0], materialId: "copper" }));
  sub.add(routing);
  sub.add(slab("substrate-buildup-top", size, Y.coreTop, S.buildUp));
  sub.add(slab("substrate-mask-top", size, Y.buildUpTopTop, S.mask, "solder-mask"));
  root.add(sub);

  // --- C4 bumps (interposer to substrate) --------------------------------------
  const ip = CPU.interposer;
  const c4 = componentNode("c4-bumps");
  const c4Pts = rectGrid(fit(ip.x, CPU.c4.pitch), fit(ip.z, CPU.c4.pitch), CPU.c4.pitch, Y.subTop + CPU.c4.height / 2);
  c4.add(instancedPart(new THREE.SphereGeometry(CPU.c4.diameter / 2, 8, 6), c4Pts, { name: "c4", scale: [1, CPU.c4.height / CPU.c4.diameter, 1] }));
  root.add(c4);

  // --- Silicon interposer ----------------------------------------------------------
  const interposer = componentNode("interposer");
  const ipSi = componentNode("interposer-silicon");
  ipSi.add(meshPart(new THREE.BoxGeometry(ip.x, ip.thickness - ip.rdl, ip.z), { position: [0, Y.interposerBottom + (ip.thickness - ip.rdl) / 2, 0] }));
  interposer.add(ipSi);
  const tsv = componentNode("interposer-tsvs");
  const tsvPts = c4Pts.filter((_, i) => i % 3 === 0).map(([x, , z]) => [x, Y.interposerBottom + (ip.thickness - ip.rdl) / 2, z] as [number, number, number]);
  tsv.add(instancedPart(new THREE.CylinderGeometry(0.035, 0.035, (ip.thickness - ip.rdl) * 1.01, 8), tsvPts, { name: "tsv", materialId: "copper" }));
  interposer.add(tsv);
  const rdl = componentNode("interposer-rdl");
  const rdlBoxes: Box[] = [];
  const ry = Y.interposerTop - ip.rdl;
  for (const hx of HBM_X) {
    const inner = Math.sign(hx) * (CPU.die.x / 2 - 0.6), outer = hx - Math.sign(hx) * (CPU.hbm.x / 2 - 0.6);
    for (let k = 0; k < 28; k++) {
      const z = -4.2 + k * 0.31;
      rdlBoxes.push([[Math.min(inner, outer), ry, z - 0.05], [Math.max(inner, outer), Y.interposerTop, z + 0.05]]);
    }
  }
  rdl.add(meshPart(mergedBoxes(rdlBoxes), { position: [0, 0, 0] }));
  interposer.add(rdl);
  root.add(interposer);

  // --- Microbumps (dies to interposer) ---------------------------------------------
  const mb = CPU.microbump;
  const mbGeo = new THREE.SphereGeometry(mb.diameter / 2, 6, 4);
  const mbY = Y.interposerTop + mb.height / 2;
  const mbPts = [
    ...rectGrid(fit(CPU.die.x, mb.pitch), fit(CPU.die.z, mb.pitch), mb.pitch, mbY),
    ...HBM_X.flatMap((hx) => rectGrid(fit(CPU.hbm.x, mb.pitch), fit(CPU.hbm.z, mb.pitch), mb.pitch, mbY, hx, 0)),
  ];
  const microbumps = componentNode("microbumps");
  microbumps.add(instancedPart(mbGeo, mbPts, { name: "microbumps", scale: [1, mb.height / mb.diameter, 1] }));
  root.add(microbumps);

  // --- Underfill --------------------------------------------------------------------
  const uf = componentNode("underfill");
  uf.add(meshPart(roundedSlab(ip.x + 0.8, ip.z + 0.8, CPU.c4.height, 0.4), { position: [0, Y.subTop + CPU.c4.height / 2, 0] }));
  uf.add(meshPart(roundedSlab(CPU.die.x + 0.4, CPU.die.z + 0.4, mb.height, 0.2), { position: [0, Y.interposerTop + mb.height / 2, 0] }));
  for (const hx of HBM_X) uf.add(meshPart(roundedSlab(CPU.hbm.x + 0.4, CPU.hbm.z + 0.4, mb.height, 0.2), { position: [hx, Y.interposerTop + mb.height / 2, 0] }));
  root.add(uf);

  // --- Compute die (flip chip: wiring faces down) ---------------------------------------
  const die = componentNode("compute-die");
  const beol = componentNode("die-beol");
  beol.add(meshPart(new THREE.BoxGeometry(CPU.die.x, CPU.die.beol, CPU.die.z), { position: [0, Y.dieBottom + CPU.die.beol / 2, 0] }));
  const dieSi = componentNode("die-silicon");
  dieSi.add(meshPart(new THREE.BoxGeometry(CPU.die.x, CPU.die.silicon, CPU.die.z), { position: [0, Y.beolTop + CPU.die.silicon / 2, 0] }));
  die.add(beol, dieSi);
  root.add(die);

  // --- Memory stacks --------------------------------------------------------------------------
  HBM_X.forEach((hx, i) => {
    const stack = componentNode(`hbm-${i + 1}`);
    const h = CPU.hbm;
    stack.add(meshPart(new THREE.BoxGeometry(h.x, h.base, h.z), { position: [hx, Y.dieBottom + h.base / 2, 0], materialId: "silicon" }));
    for (let k = 0; k < h.dramCount; k++) {
      const y0 = Y.dieBottom + h.base + k * h.dram;
      stack.add(meshPart(new THREE.BoxGeometry(h.x * 0.985, h.dram * 0.86, h.z * 0.985), { position: [hx, y0 + h.dram * 0.43, 0] }));
      // Thin bonding layer between the stacked dies.
      stack.add(meshPart(new THREE.BoxGeometry(h.x * 0.97, h.dram * 0.14, h.z * 0.97), { position: [hx, y0 + h.dram * 0.93, 0], materialId: "underfill" }));
    }
    // Mould cap that brings the stack up to the compute die height.
    const top = Y.dieBottom + h.base + h.dramCount * h.dram;
    if (Y.dieTop - top > 0.001) stack.add(meshPart(new THREE.BoxGeometry(h.x, Y.dieTop - top, h.z), { position: [hx, (top + Y.dieTop) / 2, 0], materialId: "silicon" }));
    root.add(stack);
  });

  // --- Thermal interface material -----------------------------------------------------------
  const tim = componentNode("tim");
  tim.add(meshPart(new THREE.BoxGeometry(CPU.die.x, CPU.tim, CPU.die.z), { position: [0, Y.dieTop + CPU.tim / 2, 0] }));
  for (const hx of HBM_X) tim.add(meshPart(new THREE.BoxGeometry(CPU.hbm.x, CPU.tim, CPU.hbm.z), { position: [hx, Y.dieTop + CPU.tim / 2, 0] }));
  root.add(tim);

  // --- Integrated heat spreader (lid) ----------------------------------------------------------
  const L = CPU.lid;
  const ihs = componentNode("ihs");
  const lidTop = componentNode("ihs-top");
  lidTop.add(meshPart(roundedSlab(L.size, L.size, L.top, 1.2), { position: [0, Y.timTop + L.top / 2, 0] }));
  const skirtH = Y.timTop - (Y.subTop + L.sealant);
  const skirt = componentNode("ihs-skirt");
  for (const b of frameBoxes(L.size, L.size, L.wall, skirtH)) {
    skirt.add(meshPart(b.geometry, { position: [b.center[0], Y.subTop + L.sealant + skirtH / 2, b.center[2]] }));
  }
  const sealant = componentNode("ihs-sealant");
  for (const b of frameBoxes(L.size - 0.2, L.size - 0.2, L.wall - 0.2, L.sealant)) {
    sealant.add(meshPart(b.geometry, { position: [b.center[0], Y.subTop + L.sealant / 2, b.center[2]] }));
  }
  ihs.add(lidTop, skirt, sealant);
  root.add(ihs);

  root.updateMatrixWorld(true);
  return root;
}
