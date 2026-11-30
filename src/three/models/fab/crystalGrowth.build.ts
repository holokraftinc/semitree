import * as THREE from "three";
import { componentNode, instancedPart, meshPart } from "../../utils/modelUtils";
import type { ModelParams } from "../../types";
import { czLayout, czState, ingotRestPosition, type CzDiameter, type CzPhase } from "./crystalGrowth.geometry";

/** A solid of revolution from an (r, y) outline, closed on the axis. */
function lathe(points: Array<[number, number]>, segments = 72): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), segments);
  g.computeVertexNormals();
  return g;
}

/** A cup: inner radius r, wall w, inner bottom at y0, height h. */
const cup = (r: number, w: number, y0: number, h: number) =>
  lathe([
    [0, y0 - w],
    [r + w, y0 - w],
    [r + w, y0 + h],
    [r, y0 + h],
    [r, y0],
    [0, y0],
  ]);

/** A tube between radii r0 and r1 from y0 to y1. */
const tube = (r0: number, r1: number, y0: number, y1: number) =>
  lathe([
    [r0, y0],
    [r1, y0],
    [r1, y1],
    [r0, y1],
    [r0, y0],
  ]);

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Params: d (crystal diameter class 150/200/300), phase, progress 0..1.
 * Ids match `crystalGrowth.meta.ts`.
 */
export function build(params: ModelParams = {}): THREE.Object3D {
  const d = (Number(params.d) || 300) as CzDiameter;
  const phase = (params.phase as CzPhase) ?? "feedstock";
  const p = Math.min(1, Math.max(0, Number(params.progress ?? 1)));
  const L = czLayout(d);
  const S = czState(L, phase, p);
  const root = new THREE.Group();
  root.name = `crystal-growth-${d}`;
  const node = (id: string) => {
    const n = componentNode(id);
    root.add(n);
    return n;
  };

  // Chamber: lower vessel, lid with a port, and the tall pull chamber.
  const chamber = node("chamber");
  chamber.add(meshPart(tube(L.chamberR, L.chamberR + 12, L.chamberBottom, L.chamberTop)));
  chamber.add(meshPart(tube(L.pullR + 12, L.chamberR + 12, L.chamberTop, L.chamberTop + 14)));
  chamber.add(meshPart(tube(0, L.chamberR + 12, L.chamberBottom - 14, L.chamberBottom)));
  chamber.add(meshPart(tube(L.pullR, L.pullR + 10, L.chamberTop, L.pullTop)));
  chamber.add(meshPart(tube(0, L.pullR + 10, L.pullTop, L.pullTop + 12)));
  // Crucible lift shaft.
  chamber.add(meshPart(tube(0, 30, L.chamberBottom, S.crucibleBottom - 2 * L.wall - 10)));

  // Hot zone. The heater stays put; the crucible and susceptor ride up as the melt is used.
  const heater = node("heater");
  heater.add(meshPart(tube(L.crucibleR + 70, L.crucibleR + 90, -L.crucibleH - 60, 40)));
  const susceptor = node("susceptor");
  susceptor.add(meshPart(cup(L.crucibleR + L.wall + 1, 18, S.crucibleBottom - L.wall - 1, L.crucibleH)));
  const crucible = node("crucible");
  crucible.add(meshPart(cup(L.crucibleR, L.wall, S.crucibleBottom, L.crucibleH)));

  const melt = node("melt");
  if (S.meltH > 0.5) melt.add(meshPart(lathe([[0, S.crucibleBottom], [L.crucibleR - 0.5, S.crucibleBottom], [L.crucibleR - 0.5, S.crucibleBottom + S.meltH], [0, S.crucibleBottom + S.meltH]])));

  const feed = node("feedstock");
  if (S.chunkScale > 0.02 && S.pileH > 1) {
    const rand = rng(11);
    const size = L.crucibleR / 9;
    const positions: THREE.Vector3Tuple[] = [];
    const rot: THREE.Quaternion[] = [];
    const scl: THREE.Vector3[] = [];
    const n = 260;
    for (let k = 0; k < n; k++) {
      const rr = (L.crucibleR - size * 0.6) * Math.sqrt(rand());
      const th = rand() * Math.PI * 2;
      // Pile is mounded slightly in the middle.
      const hy = S.pileH * (0.15 + 0.85 * rand()) * (1 - 0.25 * (rr / L.crucibleR) ** 2);
      positions.push([rr * Math.cos(th), S.crucibleBottom + S.meltH + hy, rr * Math.sin(th)]);
      rot.push(new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 3, rand() * 3, rand() * 3)));
      const s = size * S.chunkScale * (0.55 + 0.7 * rand());
      scl.push(new THREE.Vector3(s, s * (0.6 + 0.5 * rand()), s * (0.7 + 0.5 * rand())));
    }
    const chunks = instancedPart(new THREE.DodecahedronGeometry(0.6, 0), positions);
    const m = new THREE.Matrix4();
    positions.forEach((pos, i) => {
      m.compose(new THREE.Vector3(...pos), rot[i], scl[i]);
      chunks.setMatrixAt(i, m);
    });
    chunks.instanceMatrix.needsUpdate = true;
    chunks.computeBoundingBox();
    chunks.computeBoundingSphere();
    feed.add(chunks);
  }

  // Seed, chuck and cable.
  const seedLen = 110;
  const shaft = node("seed-shaft");
  const seed = node("seed");
  const crystal = node("crystal");
  const neck = componentNode("neck");
  const shoulder = componentNode("shoulder");
  const body = componentNode("body");
  const tail = componentNode("tail");
  crystal.add(neck, shoulder, body, tail);
  const axis = node("growth-axis");
  const cradle = node("cradle");
  const neckR = 6; // drawn thicker than the real ≈ 2.5 mm so it stays visible

  if (!S.out) {
    const tip = S.seedTip;
    seed.add(meshPart(lathe([[0, tip], [6, tip], [6, tip + seedLen], [0, tip + seedLen]], 24)));
    shaft.add(meshPart(lathe([[0, tip + seedLen - 10], [20, tip + seedLen - 10], [20, tip + seedLen + 60], [0, tip + seedLen + 60]], 24)));
    shaft.add(meshPart(lathe([[0, tip + seedLen + 60], [2.5, tip + seedLen + 60], [2.5, L.pullTop], [0, L.pullTop]], 12)));
    if (S.neckLen > 0.5) {
      const y0 = S.crown ? S.bodyLen + L.crownH : 0;
      neck.add(meshPart(lathe([[0, y0], [neckR, y0], [neckR, y0 + S.neckLen], [0, y0 + S.neckLen]], 24)));
    }
    if (S.crown) {
      shoulder.add(meshPart(lathe([[0, S.bodyLen], [L.R, S.bodyLen], [neckR, S.bodyLen + L.crownH], [0, S.bodyLen + L.crownH]])));
      if (S.bodyLen > 0.5) body.add(meshPart(lathe([[0, 0], [L.R, 0], [L.R, S.bodyLen], [0, S.bodyLen]])));
    }
    if (phase === "neck" || phase === "growth") {
      const top = Math.max(160, (S.crown ? S.bodyLen + L.crownH : 0) + S.neckLen);
      axis.add(arrow([L.R + 45, 10, 0], [L.R + 45, top, 0], 6));
    }
  } else {
    // Finished ingot lying on its cradle along +x: neck end at -x, tail at +x.
    const [cx, cy, cz] = ingotRestPosition(L);
    const total = L.neckL + L.crownH + L.bodyFull + L.tailH;
    const x0 = cx - total / 2;
    const lay = (g: THREE.BufferGeometry) => {
      g.rotateZ(-Math.PI / 2); // lathe axis (y) → x
      g.translate(0, cy, cz);
      return meshPart(g);
    };
    tail.add(lay(lathe([[0, x0 + total], [L.R, x0 + total - L.tailH], [0, x0 + total - L.tailH]])));
    body.add(lay(lathe([[0, x0 + L.neckL + L.crownH], [L.R, x0 + L.neckL + L.crownH], [L.R, x0 + total - L.tailH], [0, x0 + total - L.tailH]])));
    shoulder.add(lay(lathe([[0, x0 + L.neckL], [neckR, x0 + L.neckL], [L.R, x0 + L.neckL + L.crownH], [0, x0 + L.neckL + L.crownH]])));
    neck.add(lay(lathe([[0, x0], [neckR, x0], [neckR, x0 + L.neckL], [0, x0 + L.neckL]], 24)));
    axis.add(arrow([x0 + L.neckL, cy + L.R + 45, cz], [x0 + total, cy + L.R + 45, cz], 6));
    for (const f of [0.25, 0.75]) {
      const x = x0 + L.neckL + L.crownH + L.bodyFull * f;
      cradle.add(meshPart(new THREE.BoxGeometry(60, 50, L.R * 1.6).translate(x, cy - L.R - 25 + 8, cz)));
    }
  }

  root.updateMatrixWorld(true);
  return root;
}

/** An arrow (shaft and head) from a to b. */
function arrow(a: THREE.Vector3Tuple, b: THREE.Vector3Tuple, r: number): THREE.Object3D {
  const g = new THREE.Group();
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const dir = B.clone().sub(A);
  const len = dir.length();
  const head = Math.min(len * 0.25, r * 6);
  const shaft = new THREE.CylinderGeometry(r, r, len - head, 12);
  shaft.translate(0, (len - head) / 2, 0);
  const cone = new THREE.ConeGeometry(r * 2.4, head, 16);
  cone.translate(0, len - head / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  for (const geo of [shaft, cone]) {
    geo.applyQuaternion(q);
    geo.translate(A.x, A.y, A.z);
    g.add(meshPart(geo));
  }
  return g;
}
