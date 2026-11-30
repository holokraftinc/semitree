import * as THREE from "three";
import { boxFromBounds } from "../../utils/geometryUtils";
import { componentNode, meshPart } from "../../utils/modelUtils";
import type { MaterialId } from "../../types";
import { BOARD, CORE_FRAME, DIE, DIE_TOP, DRAM, L3, MC, RING, coreBlocks, type Block } from "./cpuArchitecture.geometry";

/** Procedural four-core processor block diagram (mm, schematic). Ids match `cpuArchitecture.meta.ts`. */
function box(min: THREE.Vector3Tuple, max: THREE.Vector3Tuple, materialId?: MaterialId) {
  const b = boxFromBounds(min, max);
  return meshPart(b.geometry, { position: b.center, materialId });
}
const block = (b: Block, y0 = DIE_TOP, materialId?: MaterialId) => box([b.x0, y0, b.z0], [b.x1, y0 + b.h, b.z1], materialId);

export function build(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = "cpu-architecture";

  const board = componentNode("board");
  board.add(box([BOARD.x0, -BOARD.t, BOARD.z0], [BOARD.x1, 0, BOARD.z1]));
  root.add(board);

  const die = componentNode("die");
  die.add(box([DIE.x0, 0, DIE.z0], [DIE.x1, DIE_TOP, DIE.z1]));
  root.add(die);

  for (let i = 0; i < 4; i++) {
    const core = componentNode(`core-${i}`);
    core.add(block(CORE_FRAME(i), DIE_TOP - 0.05, "silicon"));
    const blocks = coreBlocks(i);
    for (const [role, b] of Object.entries(blocks)) {
      const n = componentNode(`c${i}-${role}`);
      n.add(block(b, DIE_TOP + CORE_FRAME(i).h - 0.05));
      core.add(n);
    }
    root.add(core);
  }

  const l3 = componentNode("l3-cache");
  // Four slices, one per core, like a sliced last-level cache.
  const sliceW = (L3.x1 - L3.x0 - 0.6) / 4;
  for (let s = 0; s < 4; s++) {
    const x0 = L3.x0 + s * (sliceW + 0.2);
    l3.add(block({ ...L3, x0, x1: x0 + sliceW }));
  }
  root.add(l3);

  const mc = componentNode("memory-controller");
  mc.add(block(MC));
  root.add(mc);

  const buses = componentNode("data-buses");
  const ring = componentNode("ring-bus");
  const y0 = DIE_TOP, y1 = DIE_TOP + RING.h, w = RING.w;
  ring.add(box([RING.x0, y0, RING.z0], [RING.x1, y1, RING.z0 + w]));
  ring.add(box([RING.x0, y0, RING.z1 - w], [RING.x1, y1, RING.z1]));
  ring.add(box([RING.x0, y0, RING.z0], [RING.x0 + w, y1, RING.z1]));
  ring.add(box([RING.x1 - w, y0, RING.z0], [RING.x1, y1, RING.z1]));
  // Stops: short links from the ring to each core and each L3 slice, and to the memory controller.
  for (let i = 0; i < 4; i++) {
    const cx = -11 + i * 5.3 + 2.4;
    ring.add(box([cx - 0.15, y0, -0.9], [cx + 0.15, y1, RING.z0]));
    const sx = L3.x0 + i * (sliceW + 0.2) + sliceW / 2;
    ring.add(box([sx - 0.15, y0, RING.z1], [sx + 0.15, y1, L3.z0]));
  }
  ring.add(box([RING.x0, y0, RING.z1], [RING.x0 + w, y1, MC.z0]));
  const membus = componentNode("memory-bus");
  // DDR channels: parallel traces on the board from the memory controller to the DRAM chips.
  for (const d of DRAM) {
    const xc = (d.x0 + d.x1) / 2;
    for (let k = -3; k <= 3; k++) membus.add(box([xc + k * 0.32 - 0.07, 0.01, DIE.z1], [xc + k * 0.32 + 0.07, 0.06, d.z0]));
  }
  // Escape from the controller to the die edge.
  membus.add(box([MC.x0 + 0.5, DIE_TOP, MC.z1], [MC.x1 - 0.5, DIE_TOP + 0.08, DIE.z1]));
  buses.add(ring, membus);
  root.add(buses);

  const dram = componentNode("dram");
  DRAM.forEach((d, k) => {
    const chip = componentNode(`dram-${k + 1}`);
    chip.add(box([d.x0, 0, d.z0], [d.x1, d.h, d.z1]));
    dram.add(chip);
  });
  root.add(dram);

  root.updateMatrixWorld(true);
  return root;
}
