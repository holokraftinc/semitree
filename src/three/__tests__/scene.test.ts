import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { ModelManager, ModelLoadError } from "../core/ModelManager";
import { SceneManager } from "../core/SceneManager";
import { build as buildFinfet } from "../models/transistor/finfet.build";
import { build as buildPackage } from "../models/packaging/flipChipBga.build";
import { getModel } from "../models/registry";
import { createExplorerStore, snapshot } from "../state/explorerStore";
import { indexComponents } from "../utils/modelUtils";
import type { ModelDefinition } from "../types";

const finfet = getModel("finfet")!;
const pkg = getModel("flip-chip-bga")!;

describe("procedural builders", () => {
  it("FinFET builder contains every registered component", () => {
    const nodes = indexComponents(buildFinfet(), new Set(finfet.components.keys()));
    expect([...finfet.components.keys()].filter((id) => !nodes.has(id))).toEqual([]);
  });

  it("package builder contains every component and instances balls and bumps", () => {
    const root = buildPackage();
    const nodes = indexComponents(root, new Set(pkg.components.keys()));
    expect([...pkg.components.keys()].filter((id) => !nodes.has(id))).toEqual([]);
    const instanced: THREE.InstancedMesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.push(o as THREE.InstancedMesh);
    });
    const balls = nodes.get("bga-balls")!;
    let ballCount = 0;
    balls.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) ballCount += (o as THREE.InstancedMesh).count;
    });
    expect(ballCount).toBe(17 * 17 - 7 * 7);
    expect(instanced.reduce((n, m) => n + m.count, 0)).toBeGreaterThan(3000);
  });
});

describe("GLB asset", () => {
  it("the shipped FinFET GLB parses and keeps every component node", async () => {
    const buf = readFileSync(resolve(__dirname, "../../../public/three/models/finfet-v1.glb"));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new GLTFLoader().parseAsync(ab, "");
    const nodes = indexComponents(gltf.scene, new Set(finfet.components.keys()));
    expect([...finfet.components.keys()].filter((id) => !nodes.has(id))).toEqual([]);
  });
});

function attached(def = finfet.definition, metas = finfet.components, root = buildFinfet()) {
  const scene = new SceneManager();
  scene.attach(root, def, metas);
  const store = createExplorerStore();
  store.getState().beginModel(def);
  store.getState().setModelLoaded();
  return { scene, store };
}

const down = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 1000, z), new THREE.Vector3(0, -1, 0));

describe("SceneManager", () => {
  it("attaches with no missing components", () => {
    const { scene } = attached();
    expect(scene.missing).toEqual([]);
    expect(scene.stats().components).toBe(finfet.components.size);
    expect(scene.restBounds.isEmpty()).toBe(false);
  });

  it("picks the top-most visible component, and skips hidden ones", () => {
    const { scene, store } = attached();
    scene.apply(snapshot(store.getState()), 0);
    const first = scene.pick(down(0, 0), false);
    expect(first).not.toBeNull();
    store.getState().hideComponent(first!.componentId);
    scene.apply(snapshot(store.getState()), 0);
    const second = scene.pick(down(0, 0), false);
    expect(second?.componentId).not.toBe(first!.componentId);
    expect(second!.point.y).toBeLessThan(first!.point.y + 1e-6);
  });

  it("hides layers and moves components when exploded", () => {
    const { scene, store } = attached();
    store.getState().setLayerVisible("contacts", false);
    scene.apply(snapshot(store.getState()), 0);
    expect(scene.isComponentVisible("source-contact")).toBe(false);
    expect(scene.isComponentVisible("gate")).toBe(true);
    const rest = scene.components.get("gate-contact")!.node.position.clone();
    scene.apply(snapshot(store.getState()), 1);
    expect(scene.components.get("gate-contact")!.node.position.distanceTo(rest)).toBeGreaterThan(0);
    scene.apply(snapshot(store.getState()), 0);
    expect(scene.components.get("gate-contact")!.node.position.distanceTo(rest)).toBeCloseTo(0);
  });

  it("X-ray swaps to see-through shaders but keeps the selection solid", () => {
    const { scene, store } = attached();
    store.getState().select("gate");
    store.getState().setMode("xray");
    scene.apply(snapshot(store.getState()), 0);
    const mat = (id: string) => scene.components.get(id)!.meshes[0]?.mesh.material as THREE.Material;
    expect((mat("substrate") as THREE.ShaderMaterial).isShaderMaterial).toBe(true);
    expect((mat("gate-metal") as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial).toBe(true);
    store.getState().setMode("solid");
    scene.apply(snapshot(store.getState()), 0);
    expect((mat("substrate") as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial).toBe(true);
  });

  it("cutaway sets a clipping plane and ignores hits on the removed side", () => {
    const { scene, store } = attached();
    store.getState().setCutaway({ enabled: true, axis: "x", offset: 0.5 });
    scene.apply(snapshot(store.getState()), 0);
    const m = scene.components.get("substrate")!.meshes[0].mesh.material as THREE.Material;
    expect(m.clippingPlanes?.length).toBe(1);
    // x > 0 is cut away by default: a ray there must not pick the removed half.
    const removed = scene.pick(down(40, 0), true);
    expect(removed).toBeNull();
    expect(scene.pick(down(-40, 0), true)).not.toBeNull();
  });

  it("releases its materials on detach", () => {
    const { scene } = attached();
    const mats = [...scene.components.values()].flatMap((c) => c.meshes.map((m) => m.base));
    let disposed = 0;
    for (const m of mats) m.addEventListener("dispose", () => disposed++);
    scene.detach();
    expect(disposed).toBe(mats.length);
    expect(scene.loaded).toBe(false);
  });
});

describe("ModelManager", () => {
  const proc = (id: string, fail = false): ModelDefinition => ({
    ...pkg.definition,
    id,
    name: id,
    asset: {
      kind: "procedural",
      load: async () => {
        if (fail) throw new Error("network down");
        return { build: () => new THREE.Group() };
      },
    },
  });

  it("caches templates and hands out clones", async () => {
    const mm = new ModelManager(2);
    const a = await mm.instantiate(proc("a"));
    const b = await mm.instantiate(proc("a"));
    expect(a.fromCache).toBe(false);
    expect(b.fromCache).toBe(true);
    expect(a.root).not.toBe(b.root);
    expect(mm.inUse("a@1")).toBe(2);
  });

  it("evicts least-recently-used templates that are not in use", async () => {
    const mm = new ModelManager(2);
    await mm.instantiate(proc("a"));
    mm.release(proc("a"));
    await mm.instantiate(proc("b"));
    await mm.instantiate(proc("c"));
    expect(mm.cachedKeys()).toEqual(["b@1", "c@1"]);
    // b and c are in use, so a fourth model can't evict them.
    await mm.instantiate(proc("d"));
    expect(mm.cachedKeys()).toContain("b@1");
    expect(mm.cachedKeys()).toContain("c@1");
  });

  it("reports load errors and retries after a failure", async () => {
    const mm = new ModelManager();
    await expect(mm.instantiate(proc("x", true))).rejects.toBeInstanceOf(ModelLoadError);
    expect(mm.has(proc("x"))).toBe(false);
    await expect(mm.instantiate(proc("x"))).resolves.toBeTruthy();
  });

  it("loads the real package model through its lazy builder", async () => {
    const mm = new ModelManager();
    const res = await mm.instantiate(pkg.definition);
    expect(res.source).toBe("procedural");
    expect(indexComponents(res.root, new Set(pkg.components.keys())).size).toBe(pkg.components.size);
  });
});
