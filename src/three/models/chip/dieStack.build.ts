import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { boxFromBounds } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { DIE, DIE_Y, POWER_STACKS, lineCentres, viaSites } from "./dieStack.geometry";

/**
 * Procedural die wiring stack (nm): silicon, device layer, eight copper
 * levels with vias and low-k dielectric, the power grid and passivation.
 * Ids match `dieStack.meta.ts`. Pure three.js: runs in Node for tests.
 */

type Box = [min: THREE.Vector3Tuple, max: THREE.Vector3Tuple];
const HX = DIE.x / 2, HZ = DIE.z / 2;

function merged(boxes: Box[]): THREE.BufferGeometry {
  const geos = boxes.map(([a, b]) => {
    const g = boxFromBounds(a, b);
    g.geometry.translate(...g.center);
    return g.geometry;
  });
  const m = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  return m;
}

function part(boxes: Box[], material?: MaterialId) {
  return meshPart(merged(boxes), { position: [0, 0, 0], materialId: material });
}

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "die-stack";
  const D = DIE.device;

  // --- Silicon substrate ----------------------------------------------------------
  const sub = componentNode("die-substrate");
  sub.add(part([[[-HX, -DIE.substrate, -HZ], [HX, -D.sti, HZ]]]));
  root.add(sub);

  // --- Device layer (FEOL) -----------------------------------------------------------
  const devices = componentNode("devices");
  const rows = [-450, -150, 150, 450];
  const rowW = 200;
  const active = componentNode("active-regions");
  active.add(part(rows.filter((_, i) => i % 2 === 0).map((z) => [[-HX, -D.sti, z - rowW / 2], [HX, 0, z + rowW / 2]] as Box), "silicon-n"));
  active.add(part(rows.filter((_, i) => i % 2 === 1).map((z) => [[-HX, -D.sti, z - rowW / 2], [HX, 0, z + rowW / 2]] as Box), "silicon-p"));
  const sti = componentNode("sti");
  const stiBoxes: Box[] = [];
  let cursor = -HZ;
  for (const z of rows) {
    if (z - rowW / 2 > cursor) stiBoxes.push([[-HX, -D.sti, cursor], [HX, 0, z - rowW / 2]]);
    cursor = z + rowW / 2;
  }
  if (HZ > cursor) stiBoxes.push([[-HX, -D.sti, cursor], [HX, 0, HZ]]);
  sti.add(part(stiBoxes));
  const gates = componentNode("device-gates");
  const gateXs: number[] = [];
  for (let x = -HX + D.gatePitch / 2; x < HX; x += D.gatePitch) gateXs.push(x);
  gates.add(part(gateXs.map((x) => [[x - D.gateLength / 2, 0, -HZ + 20], [x + D.gateLength / 2, D.gateHeight, HZ - 20]] as Box)));
  const contacts = componentNode("contacts");
  const cBoxes: Box[] = [];
  gateXs.forEach((x, i) => {
    if (i === gateXs.length - 1) return;
    const cx = x + D.gatePitch / 2;
    for (const z of rows) if ((i + Math.round(z / 300)) % 2 === 0) cBoxes.push([[cx - 8, 0, z - 40], [cx + 8, DIE_Y.m1Bottom, z + 40]]);
  });
  contacts.add(part(cBoxes));
  const pmd = componentNode("device-dielectric");
  pmd.add(part([[[-HX, 0, -HZ], [HX, DIE_Y.m1Bottom, HZ]]]));
  devices.add(active, sti, gates, contacts, pmd);
  root.add(devices);

  // --- Copper levels --------------------------------------------------------------------
  DIE.levels.forEach((spec, idx) => {
    const ly = DIE_Y.levels[idx];
    const level = componentNode(`m${spec.n}`);
    const lines = componentNode(`m${spec.n}-lines`);
    const boxes: Box[] = lineCentres(spec).map((c) =>
      spec.dir === "x"
        ? [[-HX, ly.lineBottom, c - spec.width / 2], [HX, ly.lineTop, c + spec.width / 2]]
        : [[c - spec.width / 2, ly.lineBottom, -HZ], [c + spec.width / 2, ly.lineTop, HZ]],
    );
    lines.add(part(boxes));
    level.add(lines);
    if (spec.via > 0) {
      const vias = componentNode(`m${spec.n}-vias`);
      const w = Math.min(spec.width, DIE.levels[idx + 1].width) * 0.9;
      const sites = viaSites(spec.n);
      if (sites.length) vias.add(part(sites.map(([x, z]) => [[x - w / 2, ly.lineTop, z - w / 2], [x + w / 2, ly.viaTop, z + w / 2]] as Box)));
      level.add(vias);
    }
    const ild = componentNode(`m${spec.n}-ild`);
    ild.add(part([[[-HX, ly.lineBottom, -HZ], [HX, ly.viaTop > ly.lineTop ? ly.viaTop : ly.lineTop, HZ]]]));
    level.add(ild);
    root.add(level);
  });

  // --- Power via stacks (top grid down to M1) -------------------------------------------------
  const pv = componentNode("power-vias");
  const pvBoxes: Box[] = [];
  for (const [x, z] of POWER_STACKS) {
    DIE.levels.forEach((spec, idx) => {
      const ly = DIE_Y.levels[idx];
      const w = spec.width * 0.95;
      pvBoxes.push([[x - w / 2, ly.lineBottom, z - w / 2], [x + w / 2, ly.lineTop, z + w / 2]]);
      if (spec.via > 0) {
        const vw = Math.min(spec.width, DIE.levels[idx + 1].width) * 0.8;
        pvBoxes.push([[x - vw / 2, ly.lineTop, z - vw / 2], [x + vw / 2, ly.viaTop, z + vw / 2]]);
      }
    });
  }
  pv.add(part(pvBoxes));
  root.add(pv);

  // --- Passivation ---------------------------------------------------------------------------------
  const pass = componentNode("passivation");
  pass.add(part([[[-HX, DIE_Y.stackTop, -HZ], [HX, DIE_Y.passivationTop, HZ]]]));
  root.add(pass);

  root.updateMatrixWorld(true);
  return root;
}
