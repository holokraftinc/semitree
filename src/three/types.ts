/**
 * Core types for the Semitree 3D engine.
 *
 * The engine is a self-contained module: nothing in `src/three` may import
 * authentication, Supabase, Next.js or app code (enforced by ESLint). Hosts
 * talk to it through props, events, the explorer store and the engine API.
 */

export type Vec3 = [number, number, number];

/** Broad role of a component, used for grouping, colour legends and filters. */
export type ComponentCategory =
  | "package"
  | "substrate"
  | "interconnect"
  | "die"
  | "thermal"
  | "passive"
  | "device"
  | "channel"
  | "gate"
  | "dielectric"
  | "isolation"
  | "contact"
  | "doped-region"
  | "functional-block"
  | "bus"
  | "equipment"
  | "process"
  | "other";

/** Physical material of a component. Maps to the engine material library. */
export type MaterialId =
  | "silicon"
  | "silicon-n"
  | "silicon-p"
  | "silicon-germanium"
  | "polysilicon"
  | "silicon-dioxide"
  | "high-k"
  | "silicon-nitride"
  | "copper"
  | "tungsten"
  | "titanium-nitride"
  | "work-function-metal"
  | "solder"
  | "nickel-plated-copper"
  | "organic-core"
  | "build-up-dielectric"
  | "solder-mask"
  | "underfill"
  | "thermal-interface"
  | "adhesive"
  | "ceramic-capacitor"
  | "glass"
  | "fr4"
  | "low-k"
  | "cobalt"
  | "depleted-silicon"
  | "inversion-layer"
  /* Function colours for architecture (block) diagrams: they show what a block does, not what it is made of. */
  | "block-compute"
  | "block-control"
  | "block-register"
  | "block-cache"
  | "block-io"
  | "dram-package"
  /* Manufacturing lab. */
  | "photoresist"
  | "photoresist-exposed"
  | "deposited-oxide"
  | "tantalum-nitride"
  | "chrome"
  | "polishing-pad"
  | "silicon-melt"
  | "quartz"
  | "graphite"
  | "steel"
  | "process-liquid"
  | "abrasive"
  | "die-pattern"
  | "die-partial"
  | "edge-exclusion"
  | "film-device"
  | "film-interconnect"
  | "film-passivation"
  | "bin-pass"
  | "bin-fail"
  | "bin-parametric"
  | "defect-marker"
  | "annotation";

/**
 * How faithful a representation is. Shown to learners so a simplified
 * visualisation is never mistaken for an accurate simulation.
 */
export type Fidelity = "schematic" | "proportional" | "to-scale" | "computed";

export type VisualizationMode = "solid" | "xray" | "wireframe";

export type ModelCategory = "chip" | "transistor" | "logic" | "packaging" | "manufacturing";

export type Projection = "perspective" | "orthographic";

export type CutawayAxis = "x" | "y" | "z";

export interface ComponentFact {
  label: string;
  value: string;
}

export interface ComponentConnection {
  /** Component this one connects to. */
  toId: string;
  label: string;
}

/** Metadata for one interactive component of a model. */
export interface ComponentMeta {
  /** Unique within the model. Also the scene-graph node name. Stable: notes, bookmarks and saved state refer to it. */
  id: string;
  name: string;
  category: ComponentCategory;
  /** Parent component id, or null for top-level components. */
  parentId: string | null;
  /** Logical layer this component belongs to. */
  layerId: string;
  material: MaterialId;
  description: string;
  selectable: boolean;
  /** Default visibility. */
  visible: boolean;
  /** Exploded-view motion relative to the parent: unit direction and distance in model units. */
  explode: { direction: Vec3; distance: number };
  fidelity?: Fidelity;
  facts?: ComponentFact[];
  connections?: ComponentConnection[];
  /** Higher wins when labels would overlap. Default 1. */
  labelPriority?: number;
  /** Educational content shown by explorers. */
  edu?: ComponentEducation;
  /**
   * References to the learning platform: lesson refs ("semi:<slug>",
   * "learn:<slug>", "material:<slug>", "equipment:<slug>") and glossary ids.
   * The engine never resolves them (it knows nothing about the site); hosts
   * turn them into links, and the learning tests check every one exists.
   */
  content?: ComponentContentRef;
}

export interface ComponentContentRef {
  lessons?: string[];
  glossary?: string[];
}

/**
 * Technical specifications of a component are its `facts` (label and value
 * with units), shown on the info panel's Specifications tab next to the
 * material, layer, dimensions and fidelity.
 */
export type ComponentSpecification = ComponentFact;

/**
 * Educational metadata for a component. `beginner` and `engineering` are
 * alternative explanations of the same part for two audiences.
 */
export interface ComponentEducation {
  /** Why the part exists (one sentence). */
  purpose: string;
  /** What it does while the chip runs. */
  function: string;
  beginner: string;
  engineering: string;
  /** Approximate dimensions in words with units, e.g. "≈ 0.8 mm diameter". */
  dimensions?: string;
  /** How it is made. */
  process?: string;
  /** Related component ids in the same model. */
  related?: string[];
}

/** Component metadata after registration: children resolved. */
export interface ResolvedComponentMeta extends ComponentMeta {
  childIds: string[];
}

export interface LayerMeta {
  id: string;
  name: string;
  description?: string;
  /** Stacking order, bottom (0) to top. */
  order: number;
  defaultVisible: boolean;
  /** 0..1 */
  defaultOpacity: number;
}

export interface CameraPreset {
  id: string;
  name: string;
  position: Vec3;
  target: Vec3;
}

export interface ExplorationLevel {
  id: string;
  name: string;
  description: string;
  /** Camera preset applied when the level is entered. */
  cameraPreset?: string;
  /** If set, only these layers are visible on entering the level. */
  visibleLayers?: string[];
  /** Explosion factor (0..1) applied on entering the level. */
  explosion?: number;
  /** Cross-section on entering the level. Levels without it switch the cutaway off. */
  cutaway?: {
    axis: CutawayAxis;
    offset: number;
    flip?: boolean;
    /** "section" keeps a thin slab around `offset` (default "cut"). */
    style?: "cut" | "section";
    /** Section slab thickness, fraction of the model extent along the axis. */
    thickness?: number;
  };
  /** Visualisation mode on entering the level (unchanged if omitted). */
  mode?: VisualizationMode;
}

export interface MeasurementMeta {
  id: string;
  label: string;
  /** Endpoints in model coordinates at rest (unexploded). */
  from: Vec3;
  to: Vec3;
  /** Measurement follows this component when the model explodes. */
  attachTo?: string;
}

export interface ModelUnits {
  /** Display symbol of one model unit. */
  symbol: "mm" | "µm" | "nm";
  /** Metres per model unit. */
  metersPerUnit: number;
}

export interface ElectronFlowSpec {
  kind: "electron-flow";
  /** Id for live parameters (`api.setEffectParams`); defaults to "electron-flow". */
  id?: string;
  /** Component the effect is attached to (moves and hides with it). */
  attachTo: string;
  /** Straight lanes in model coordinates at rest. */
  lanes: Array<{ from: Vec3; to: Vec3 }>;
  /** Random spread around each lane, model units. */
  spread: number;
  particlesPerLane: number;
  /** Model units per second. */
  speed: number;
  /** Particle size in pixels (scaled with DPR). */
  size: number;
}

/** A path point: model coordinates, optionally riding along with a component when the model explodes. */
export type FlowPoint = Vec3 | { p: Vec3; c: string };

/**
 * Particles moving along polylines: heat flow, signal flow, carriers. Always
 * conceptual: the speed, density and colour are illustrations, not data.
 */
export interface FlowSpec {
  kind: "flow";
  id: string;
  name: string;
  /** If set, the effect hides when this component is hidden. */
  attachTo?: string;
  paths: FlowPoint[][];
  particlesPerPath: number;
  /** Model units per second. */
  speed: number;
  /** Pixels. */
  size: number;
  /** Random spread around each path, model units. */
  spread: number;
  color: number;
  /** Optional end colour (particles blend from `color` to it along the path). */
  colorEnd?: number;
  /** Only shown on these exploration levels (all levels if omitted). */
  levels?: string[];
  /** Hidden behind solid geometry (for example ions that disappear into a surface). Default false: drawn on top. */
  occluded?: boolean;
}

/** Static field lines with arrowheads (e.g. an electric field), gently pulsing. */
export interface FieldSpec {
  kind: "field";
  id: string;
  name: string;
  attachTo?: string;
  lines: FlowPoint[][];
  color: number;
  /** Arrowhead length, model units. */
  arrow: number;
  levels?: string[];
}

export type ModelEffectSpec = ElectronFlowSpec | FlowSpec | FieldSpec;

/**
 * Live adjustments a host (for example a simulator) applies to a model effect.
 * All are multipliers or fractions; omitted fields keep the authored value.
 */
export interface EffectParams {
  /** Speed multiplier (0 stops the motion). */
  rate?: number;
  /** 0..1: fraction of particles shown (carrier density) and line opacity (field strength). */
  intensity?: number;
}

export const effectKey = (fx: ModelEffectSpec): string => (fx.kind === "electron-flow" ? fx.id ?? "electron-flow" : fx.id);

/**
 * Build parameters of a parametric model (for example a wafer diameter or a
 * process step). Plain JSON values, so they can be cached by value.
 */
export type ModelParamValue = string | number | boolean | null | ModelParamValue[] | { [key: string]: ModelParamValue };
export type ModelParams = { [key: string]: ModelParamValue };

export type ModelAsset =
  | {
      kind: "procedural";
      /**
       * Lazy: the geometry builder is a separate chunk, loaded only when needed.
       * Parametric models receive their current parameters (see `api.setModelParams`).
       */
      load: () => Promise<{ build: (params?: ModelParams) => import("three").Object3D }>;
    }
  | {
      kind: "gltf";
      /** URL of a .glb or .gltf file. Node names must equal component ids. */
      url: string;
      /** Approximate size for progress estimates when the server sends no length. */
      approxBytes?: number;
    };

export interface ModelGridSpec {
  cellSize: number;
  sectionSize: number;
  fadeDistance: number;
}

/** Everything the engine needs to know about a model. */
export interface ModelDefinition {
  id: string;
  name: string;
  version: number;
  category: ModelCategory;
  description: string;
  asset: ModelAsset;
  units: ModelUnits;
  defaultCamera: CameraPreset;
  cameraPresets: CameraPreset[];
  levels: ExplorationLevel[];
  components: ComponentMeta[];
  layers: LayerMeta[];
  measurements: MeasurementMeta[];
  supportedModes: VisualizationMode[];
  supportsCutaway: boolean;
  /**
   * Models built from closed, touching boxes look noisy when cut open with
   * double-sided faces (coplanar faces fight). "front" keeps front faces only.
   */
  cutawaySides?: "double" | "front";
  effects?: ModelEffectSpec[];
  /** Parametric models: the parameters used when the host sets none. */
  defaultParams?: ModelParams;
  fidelity: Fidelity;
  /** Plain-language statement of what is and isn't accurate. Always shown. */
  fidelityNote: string;
  sources: string[];
  grid: ModelGridSpec;
}
