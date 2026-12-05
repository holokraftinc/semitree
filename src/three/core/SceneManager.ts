import * as THREE from "three";
import { createGlowMaterial, createGlowOverlay, GLOW_OVERLAY } from "../effects/GlowEffect";
import { updateCutPlanes } from "../effects/CutawayEffect";
import { createXRayMaterial, xrayColorFor } from "../effects/XRayEffect";
import { materialFor } from "../materials/materialLibrary";
import type { ExplorerData } from "../state/explorerStore";
import { applyExplosion, layerFactorsKey } from "../systems/ExplosionSystem";
import { applyEmissive, HIGHLIGHT_STYLE, highlightFor, type HighlightKind } from "../systems/HighlightSystem";
import { resolveVisibility, subtreeIds } from "../systems/VisibilitySystem";
import type { MaterialId, ModelDefinition, ResolvedComponentMeta } from "../types";
import { componentIdOf, disposeObject, indexComponents, MATERIAL_KEY, ownMeshes } from "../utils/modelUtils";

/**
 * SceneManager owns the scene graph of the loaded model: it maps component ids
 * to nodes, gives every mesh its engine materials, and applies the explorer
 * state (explosion, visibility, opacity, highlight, X-ray, cutaway) to the
 * scene. It is plain three.js, so it works the same for procedural and GLB
 * models and can be tested without React.
 */

interface RuntimeMesh {
  mesh: THREE.Mesh;
  base: THREE.MeshPhysicalMaterial;
  baseOpacity: number;
  baseTransparent: boolean;
  glow: THREE.Mesh;
  /** Last applied render flags, to avoid shader recompiles. */
  flags: string;
}

export interface RuntimeComponent {
  meta: ResolvedComponentMeta;
  node: THREE.Object3D;
  meshes: RuntimeMesh[];
  restPosition: THREE.Vector3;
  xray: THREE.ShaderMaterial;
  /** Bounds of the component subtree in model space at rest. */
  restBounds: THREE.Box3;
}

export interface PickResult {
  componentId: string;
  point: THREE.Vector3;
  distance: number;
}

export class SceneManager {
  readonly root = new THREE.Group();
  readonly components = new Map<string, RuntimeComponent>();
  readonly cutPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  /** Second face of a cross-section slab. */
  readonly sectionPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  definition: ModelDefinition | null = null;
  metas: Map<string, ResolvedComponentMeta> = new Map();
  /** Model bounds at rest (explosion 0). */
  readonly restBounds = new THREE.Box3();
  /** Components declared in the registry but missing from the model file. */
  missing: string[] = [];
  private model: THREE.Object3D | null = null;
  private cutPlanes = [this.cutPlane];
  private sectionPlanes = [this.cutPlane, this.sectionPlane];
  /** Clipping planes in effect after the last apply() (empty when nothing is cut). */
  activePlanes: THREE.Plane[] = [];
  private glowSolid = createGlowMaterial({ throughSurfaces: false });
  private glowThrough = createGlowMaterial({ throughSurfaces: true });
  private xrayHighlight = createXRayMaterial({ color: HIGHLIGHT_STYLE.layer.color, opacity: 0.8 });
  private lastExplosion = -1;
  private lastLayerKey = "";

  constructor() {
    this.root.name = "semitree-model-root";
  }

  /** Attach a freshly instantiated model (a clone owned by this manager). */
  attach(model: THREE.Object3D, def: ModelDefinition, metas: Map<string, ResolvedComponentMeta>): void {
    this.detach();
    this.definition = def;
    this.metas = metas;
    this.model = model;
    const nodes = indexComponents(model, new Set(metas.keys()));
    this.missing = [...metas.keys()].filter((id) => !nodes.has(id));

    for (const [id, meta] of metas) {
      const node = nodes.get(id);
      if (!node) continue;
      const probe = materialFor(meta.material);
      const xray = createXRayMaterial({ color: xrayColorFor(probe.color) });
      probe.dispose();
      const meshes: RuntimeMesh[] = ownMeshes(node).map((mesh) => {
        const matId = (mesh.userData[MATERIAL_KEY] as MaterialId | undefined) ?? meta.material;
        const base = materialFor(matId);
        mesh.material = base;
        const glow = createGlowOverlay(mesh, this.glowSolid);
        glow.visible = false;
        mesh.add(glow);
        return { mesh, base, baseOpacity: base.opacity, baseTransparent: base.transparent, glow, flags: "" };
      });
      this.components.set(id, {
        meta,
        node,
        meshes,
        restPosition: node.position.clone(),
        xray,
        restBounds: new THREE.Box3(),
      });
    }
    this.root.add(model);
    model.updateMatrixWorld(true);
    this.restBounds.setFromObject(model, true);
    for (const c of this.components.values()) c.restBounds.setFromObject(c.node, true);
    this.lastExplosion = 0;
  }

  /** Remove the model and dispose everything this manager created (materials). Geometry belongs to the cached template. */
  detach(): void {
    if (!this.model) return;
    for (const c of this.components.values()) {
      for (const m of c.meshes) {
        m.mesh.remove(m.glow);
        m.base.dispose();
      }
      c.xray.dispose();
    }
    this.root.remove(this.model);
    this.components.clear();
    this.model = null;
    this.definition = null;
    this.metas = new Map();
    this.missing = [];
    this.restBounds.makeEmpty();
    this.lastExplosion = -1;
    this.lastLayerKey = "";
    this.activePlanes = [];
  }

  /** Release shared materials. Call when the viewport unmounts. */
  dispose(): void {
    this.detach();
    this.glowSolid.dispose();
    this.glowThrough.dispose();
    this.xrayHighlight.dispose();
  }

  get loaded(): boolean {
    return this.model !== null;
  }

  /** The attached model root (a clone), or null. */
  get current(): THREE.Object3D | null {
    return this.model;
  }

  /**
   * Apply the explorer state. `explosion` is the current (animated) global
   * factor and `layerFactors` the current per-layer factors.
   */
  apply(data: ExplorerData, explosion: number, layerFactors?: Readonly<Record<string, number>> | null): void {
    if (!this.model) return;
    const layerKey = layerFactorsKey(layerFactors);
    if (explosion !== this.lastExplosion || layerKey !== this.lastLayerKey) {
      applyExplosion(this.components.values(), explosion, layerFactors);
      this.lastExplosion = explosion;
      this.lastLayerKey = layerKey;
    }

    const vis = resolveVisibility(this.metas, data.layers, data.visualization);
    const mode = data.visualization.mode;
    const cut = data.visualization.cutaway.enabled && !!this.definition?.supportsCutaway;
    const section = data.visualization.cutaway.style === "section";
    if (cut) updateCutPlanes(this.sectionPlanes, this.restBounds, data.visualization.cutaway);
    const planes = cut ? (section ? this.sectionPlanes : this.cutPlanes) : null;
    this.activePlanes = planes ?? [];
    const selectedId = data.selection.selectedId;
    const selectedSubtree = selectedId ? subtreeIds(selectedId, this.metas) : undefined;
    const hintId = data.selection.hintId ?? null;
    const hintSubtree = hintId && this.metas.has(hintId) ? subtreeIds(hintId, this.metas) : undefined;

    for (const [id, c] of this.components) {
      const v = vis.get(id)!;
      const kind: HighlightKind = highlightFor(id, {
        selectedId,
        hoveredId: data.selection.hoveredId,
        layerHighlighted: v.layerHighlighted,
        selectedSubtree,
        hintId,
        hintSubtree,
      });
      const useXray = mode === "xray" && kind !== "selected";
      c.xray.uniforms.uOpacity.value = 0.55 * v.opacity;
      c.xray.clippingPlanes = planes;

      for (const m of c.meshes) {
        m.mesh.visible = v.visible;
        if (!v.visible) continue;
        if (useXray) {
          m.mesh.material = kind === "layer" || kind === "hovered" || kind === "hint" ? this.xrayHighlight : c.xray;
          m.mesh.castShadow = false;
        } else {
          m.mesh.material = m.base;
          const opacity = m.baseOpacity * v.opacity;
          const transparent = m.baseTransparent || opacity < 0.999;
          const flags = `${transparent}|${cut}|${section}|${mode === "wireframe"}`;
          if (flags !== m.flags) {
            m.base.transparent = transparent;
            m.base.depthWrite = !transparent;
            m.base.side = cut && this.definition?.cutawaySides !== "front" ? THREE.DoubleSide : THREE.FrontSide;
            m.base.wireframe = mode === "wireframe";
            m.base.clippingPlanes = planes;
            m.base.clipShadows = cut;
            m.base.needsUpdate = true;
            m.flags = flags;
          }
          m.base.opacity = opacity;
          m.mesh.castShadow = !transparent && mode !== "wireframe";
          applyEmissive(m.base, kind);
        }
        // Glow on the selection; drawn through other surfaces in X-ray mode.
        const glowOn = kind === "selected";
        m.glow.visible = glowOn;
        if (glowOn) m.glow.material = mode === "xray" ? this.glowThrough : this.glowSolid;
      }
    }
    this.xrayHighlight.clippingPlanes = planes;
    this.glowSolid.clippingPlanes = planes;
    this.glowThrough.clippingPlanes = planes;
  }

  /** Whether a component is currently drawn. */
  isComponentVisible(id: string): boolean {
    const c = this.components.get(id);
    if (!c) return false;
    if (c.meshes.length) return c.meshes.some((m) => m.mesh.visible);
    // A grouping component is visible if any child is.
    return (c.meta.childIds ?? []).some((child) => this.isComponentVisible(child));
  }

  /** Nearest visible, selectable component hit by the ray. */
  pick(raycaster: THREE.Raycaster, cutEnabled: boolean): PickResult | null {
    if (!this.model) return null;
    const hits = raycaster.intersectObject(this.model, true);
    for (const h of hits) {
      const obj = h.object;
      if (obj.name === GLOW_OVERLAY || obj.userData.isOverlay) continue;
      if (!isWorldVisible(obj)) continue;
      if (cutEnabled && this.activePlanes.some((p) => p.distanceToPoint(h.point) < 0)) continue;
      const id = componentIdOf(obj);
      if (!id) continue;
      const meta = this.metas.get(id);
      if (!meta?.selectable) continue;
      return { componentId: id, point: h.point.clone(), distance: h.distance };
    }
    return null;
  }

  /** Current world bounds of a component subtree (follows explosion). */
  componentBounds(id: string, target = new THREE.Box3()): THREE.Box3 | null {
    const c = this.components.get(id);
    if (!c) return null;
    target.makeEmpty();
    c.node.updateWorldMatrix(true, true);
    c.node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || o.name === GLOW_OVERLAY || o.userData.isOverlay || !o.visible) return;
      const b = new THREE.Box3().setFromObject(o, true);
      target.union(b);
    });
    if (target.isEmpty()) target.setFromObject(c.node, true);
    return target;
  }

  /** Bounds of everything currently visible (for camera framing). */
  visibleBounds(target = new THREE.Box3()): THREE.Box3 {
    target.makeEmpty();
    if (!this.model) return target;
    this.model.updateWorldMatrix(true, true);
    for (const c of this.components.values()) {
      for (const m of c.meshes) {
        if (m.mesh.visible) target.union(new THREE.Box3().setFromObject(m.mesh, true));
      }
    }
    if (target.isEmpty()) target.copy(this.restBounds);
    return target;
  }

  /** Offset of a component from its rest place in world space (for measurements). */
  componentDisplacement(id: string, target = new THREE.Vector3()): THREE.Vector3 {
    const c = this.components.get(id);
    target.set(0, 0, 0);
    if (!c) return target;
    let cur: RuntimeComponent | undefined = c;
    while (cur) {
      target.add(cur.node.position).sub(cur.restPosition);
      cur = cur.meta.parentId ? this.components.get(cur.meta.parentId) : undefined;
    }
    return target;
  }

  /** Diagnostics: counts of what this manager holds. */
  stats(): { components: number; meshes: number; missing: number } {
    let meshes = 0;
    for (const c of this.components.values()) meshes += c.meshes.length;
    return { components: this.components.size, meshes, missing: this.missing.length };
  }
}

function isWorldVisible(o: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (!p.visible) return false;
    p = p.parent;
  }
  return true;
}

/** Dispose a model clone's own resources if it was never attached. */
export function disposeUnattached(model: THREE.Object3D): void {
  disposeObject(model, { geometries: false, materials: true, textures: false });
}
