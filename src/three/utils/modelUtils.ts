import * as THREE from "three";
import type { MaterialId } from "../types";

/**
 * Scene-graph conventions shared by procedural builders and GLB files:
 *  - A component is an Object3D whose `name` is the component id and whose
 *    `userData.componentId` is set (GLB: node name + extras).
 *  - Meshes belong to the nearest ancestor component.
 *  - A mesh may override its material with `userData.materialId`; otherwise
 *    it uses its component's material from the registry.
 */

export const COMPONENT_KEY = "componentId";
export const MATERIAL_KEY = "materialId";

/** Create an empty component node. */
export function componentNode(id: string, position?: THREE.Vector3Tuple): THREE.Group {
  const g = new THREE.Group();
  g.name = id;
  g.userData[COMPONENT_KEY] = id;
  if (position) g.position.set(...position);
  return g;
}

/** Placeholder material used by builders; replaced by the engine material library at mount. */
const BUILD_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x888888 });

export function meshPart(
  geometry: THREE.BufferGeometry,
  options: { position?: THREE.Vector3Tuple; materialId?: MaterialId; name?: string } = {},
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, BUILD_MATERIAL);
  if (options.position) mesh.position.set(...options.position);
  if (options.materialId) mesh.userData[MATERIAL_KEY] = options.materialId;
  if (options.name) mesh.name = options.name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function instancedPart(
  geometry: THREE.BufferGeometry,
  positions: THREE.Vector3Tuple[],
  options: { materialId?: MaterialId; name?: string; scale?: THREE.Vector3Tuple } = {},
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, BUILD_MATERIAL, positions.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(...(options.scale ?? [1, 1, 1]));
  positions.forEach((p, i) => {
    m.compose(new THREE.Vector3(...p), q, s);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  if (options.materialId) mesh.userData[MATERIAL_KEY] = options.materialId;
  if (options.name) mesh.name = options.name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Component id of an object: itself or its nearest component ancestor. */
export function componentIdOf(object: THREE.Object3D | null): string | null {
  let o: THREE.Object3D | null = object;
  while (o) {
    const id = o.userData?.[COMPONENT_KEY];
    if (typeof id === "string") return id;
    o = o.parent;
  }
  return null;
}

/** Index component nodes by id. GLB files without extras fall back to node names. */
export function indexComponents(root: THREE.Object3D, knownIds: Set<string>): Map<string, THREE.Object3D> {
  const map = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    let id = o.userData?.[COMPONENT_KEY];
    if (typeof id !== "string" && knownIds.has(o.name)) {
      id = o.name;
      o.userData[COMPONENT_KEY] = id;
    }
    if (typeof id === "string" && knownIds.has(id) && !map.has(id)) map.set(id, o);
  });
  return map;
}

/** Meshes owned directly by a component (not by a child component). */
export function ownMeshes(node: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D) => {
    for (const child of o.children) {
      if (typeof child.userData?.[COMPONENT_KEY] === "string") continue; // child component
      if ((child as THREE.Mesh).isMesh) out.push(child as THREE.Mesh);
      walk(child);
    }
  };
  if ((node as THREE.Mesh).isMesh) out.push(node as THREE.Mesh);
  walk(node);
  return out;
}

function disposeMaterial(m: THREE.Material, textures: boolean) {
  if (textures) {
    for (const value of Object.values(m)) {
      if (value instanceof THREE.Texture) value.dispose();
    }
  }
  m.dispose();
}

/** Dispose geometries and/or materials under an object. Returns counts for diagnostics. */
export function disposeObject(
  root: THREE.Object3D,
  opts: { geometries?: boolean; materials?: boolean; textures?: boolean } = { geometries: true, materials: true, textures: true },
): { geometries: number; materials: number } {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && opts.geometries) geos.add(mesh.geometry);
    if (mesh.material && opts.materials) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) mats.add(m);
    }
  });
  geos.forEach((g) => g.dispose());
  mats.forEach((m) => {
    if (m !== BUILD_MATERIAL) disposeMaterial(m, opts.textures ?? true);
  });
  return { geometries: geos.size, materials: mats.size };
}
