# Semitree — 3D Engine Architecture

> **Status:** Phase 0 design, 2026-11-29. Not implemented. Part of
> [MASTER_ARCHITECTURE.md](./MASTER_ARCHITECTURE.md) (Systems 2–7). Models are
> specified in [SEMICONDUCTOR_MODEL_SPECIFICATION.md](./SEMICONDUCTOR_MODEL_SPECIFICATION.md).

## 1. Purpose and the independence guarantee

The 3D engine (`src/three/`) is a **reusable, self-contained module** that renders
and runs every Semitree laboratory: Chip Explorer, Transistor Lab, Fabrication
Lab, Logic & Processor Lab and future labs.

It **must work with no Supabase, no authentication and no network** beyond
loading its own JavaScript. Concretely:

- `src/three/**` may import only: `react`, `three`, `@react-three/fiber`,
  `@react-three/drei`, `zustand`, and the pure modules `src/lib/calculations`,
  `src/lib/units`, `src/lib/knowledge`, `src/lib/utils`.
- It must **not** import `src/lib/supabase`, `src/lib/auth`,
  `src/lib/user-data`, `src/lib/sharing`, `src/lab-host`, `next/*` or anything
  under `src/app`. An ESLint `no-restricted-imports` rule fails the build if it does.
- Everything the engine needs from outside (saving, notes, progress, sharing)
  arrives as **ports**: plain callbacks with no-op defaults (§4).
- A Vitest "isolation" test mounts `<LabViewport>` with no ports and asserts it
  renders, accepts interaction and serialises state.

```mermaid
flowchart LR
  subgraph Hosts["Hosts (src/app, src/lab-host)"]
    H1[Public /lab pages]
    H2[Saved exploration loader]
    H3[Shared view /share]
    H4[Guided tour pages]
    H5[Lesson embeds]
  end
  subgraph Engine["src/three — public API"]
    VP["&lt;LabViewport&gt;"]
    ST[createLabStore]
    SER[serialize / hydrate / migrate]
    PT[ports.ts types]
  end
  subgraph Inside["src/three internals"]
    RT[runtime: lab registry, scenes, tours]
    RE[render: canvas, camera, picking, overlays]
    MD[models library]
    LB[labs: chip, transistor, fab, logic]
  end
  H1 & H2 & H3 & H4 & H5 --> VP
  VP --> RT --> LB --> MD
  VP --> RE
  RT --> ST
  ST --> SER
  CALC[(src/lib/calculations)] --> LB
```

## 2. Public API

```ts
// src/three/index.ts
export function LabViewport(props: LabViewportProps): JSX.Element;
export function createLabStore(lab: LabId, initial?: LabState): LabStore;
export function serializeLab(store: LabStore): LabStateEnvelope;
export function hydrateLab(envelope: unknown): LabState | null; // validates + migrates
export type { LabId, LabState, LabStateEnvelope, LabPorts, HostMode, TourDefinition };

export interface LabViewportProps {
  lab: LabId;                       // "chip" | "transistor" | "fab" | "logic" | future ids
  mode?: HostMode;                  // default "explore"
  initialState?: LabStateEnvelope;  // from URL, saved exploration or share
  tour?: TourDefinition;            // for mode "tour"
  ports?: Partial<LabPorts>;        // all optional
  capabilities?: { canPersist?: boolean; canShare?: boolean; canNote?: boolean };
  className?: string;               // sizing from the host layout
  onReady?: (store: LabStore) => void;
}
```

The envelope stored anywhere outside the engine is always:

```ts
interface LabStateEnvelope {
  engine: "semitree-lab";
  lab: LabId;
  version: number;   // per-lab schema version
  state: unknown;    // lab-specific JSON (≤ 32 KB)
}
```

## 3. Host modes: one engine, many uses

| Use | Host | `mode` | Ports wired | Notes |
|---|---|---|---|---|
| **Public exploration** | `/lab/chip/` etc. | `explore` | URL state; local progress; Save/Note open sign-in prompt | Fully usable signed out |
| **Personal saved exploration** | `/lab/chip/?e=<id>` (owner) | `explore` | `onSave` updates the row; notes; progress | Loaded via `src/lab-host` |
| **Shared public exploration** | `/share/?id=<slug>` or `/s/<slug>` | `view` | `onFork` only | Read-only controls; camera still free; "Save a copy" |
| **Guided learning experience** | `/lab/tours/<tour>/`, lesson pages | `tour` | `onProgress` (tour steps) | Tour runner drives camera, selection, layers and sim inputs step by step; learner can pause and explore |
| **Lesson embed** | `SemiLessonView` (later) | `embed` | none or progress | Smaller viewport, reduced chrome, lazy on scroll |
| **Future labs** | new `/lab/<id>/` | any | same | Register a new `LabDefinition` (§6); no engine change |

`mode` only changes which UI controls are shown and whether state can change;
scene code is identical across modes.

## 4. Ports

```ts
// src/lab/engine/ports.ts — the only way the engine talks to the outside
export interface LabPorts {
  onStateChange(env: LabStateEnvelope): void;           // host may mirror to URL (?s=)
  onSave(env: LabStateEnvelope, thumbnail?: Blob): Promise<void>;
  onFork(env: LabStateEnvelope): Promise<void>;
  onOpenNote(target: { lab: LabId; partId?: string; level?: number }): void;
  onProgress(event: LabProgressEvent): void;             // level visited, step done, …
  onShare(env: LabStateEnvelope, thumbnail?: Blob): Promise<void>;
  onNavigate(href: string): void;                        // links to lessons / 2D tools
}
export type LabProgressEvent =
  | { kind: "level-visited"; lab: LabId; level: number }
  | { kind: "part-inspected"; lab: LabId; partId: string }
  | { kind: "tour-step"; tourId: string; step: number; completed: boolean }
  | { kind: "experiment"; lab: LabId; id: string };   // e.g. "transistor-switched-on"
```

Defaults are no-ops; buttons whose port is missing (or whose `capabilities`
flag is false) are hidden. `src/lab-host/` implements the ports with
`src/lib/user-data` and `src/lib/sharing`; that bridge is the only code that
knows about both worlds.

## 5. State

- **Zustand v5**, created per viewport with `createLabStore()` (no module
  singletons), passed through a small React context *inside* the engine so
  several viewports can coexist.
- Slices:

| Slice | Holds | Serialised |
|---|---|---|
| `scene` | lab id, level, selection, hovered part, visible/isolated layers, explode factor, cross-section plane | ✅ |
| `camera` | position, target, zoom, active preset | ✅ |
| `sim` | lab inputs: V<sub>GS</sub>, V<sub>DS</sub>, device type, temperature; fab step index; logic inputs | ✅ |
| `ui` | open panels, tooltips, tour step, quality level | partly (tour step) |
| `runtime` | fps, loaded assets, WebGL status | ❌ |

- `serializeLab()` writes the envelope; `hydrateLab()` validates with
  hand-written guards and runs per-lab `migrate(fromVersion)` functions.
  Unknown or broken input returns `null` and the host shows a friendly message.
- **URL state:** `?s=<base64url(json)>` for share-without-account (≤ 2 KB,
  otherwise the Share button requires saving). Updates are debounced and use
  `history.replaceState` so they don't spam history.
- Renders subscribe with selectors (`useLabStore(s => s.scene.level)`) so the
  canvas does not re-render on unrelated UI changes; per-frame values are read
  inside `useFrame` via `store.getState()`.

## 6. Lab runtime and plugin contract

Every lab registers a definition; the engine knows nothing lab-specific.

```ts
export interface LabDefinition<S> {
  id: LabId;
  title: string;
  version: number;
  defaultState: S;
  migrate?(state: unknown, from: number): S | null;
  levels?: LevelDefinition[];            // chip explorer: 6 levels
  Scene: React.ComponentType;            // reads its own state from the store
  Controls?: React.ComponentType;        // 2D control panel (sliders, toggles)
  parts: PartRegistry;                   // id → { label, contentKey, fidelity }
  cameraPresets: Record<string, CameraPose>;
  tours?: TourDefinition[];
}

export interface TourDefinition {
  id: string; lab: LabId; title: string;
  steps: Array<{
    title: string; body: string;                 // from src/lab/content
    camera?: string | CameraPose; level?: number;
    select?: string; isolate?: string[]; explode?: number;
    sim?: Record<string, number | string>;
    waitFor?: { kind: "part-inspected" | "sim-change"; id: string }; // optional interactive step
    lessonLink?: string;
  }>;
}
```

- Labs are lazy chunks (`import("./labs/chip")`); the registry maps id → loader.
- Tours are pure data in `src/lab/content/tours/*.ts` and can be unit-tested
  (every referenced part, level and preset exists).

## 7. Rendering pipeline

| Concern | Design |
|---|---|
| Canvas | `LabCanvas`: R3F `<Canvas>`, `frameloop="demand"`, DPR `[1, 2]`, `gl={{ antialias: true, powerPreference: "high-performance" }}`, colour management on, tone mapping ACES |
| Camera | Drei `CameraControls` (smooth transitions between presets and levels), limits per level, double-click to focus, keyboard orbit |
| Picking | R3F pointer events on part meshes; instanced parts map `instanceId` → part id; hover highlight via outline or emissive tint |
| Explode / isolate | Each part declares an explode vector and layer index; explode factor 0–1 animates positions; isolate hides other layers (with ghosted context option) |
| Cross-section | Clipping plane (`material.clippingPlanes`) to cut through dies, transistors and wafers |
| Annotations | Drei `Html` labels that collision-avoid and collapse on phones; leader lines in 3D |
| Scale & units | Scene units are metres scaled per level (mm, µm, nm, Å); `ScaleBar` reads the current level's unit from `src/lib/units` |
| Fidelity | `FidelityBadge` overlay reads the active scene/part metadata (model spec §2) |
| Theming | `engine/theme/tokens.ts` reads the site's CSS variables (`--brand`, `--foreground`, …) at mount and on `prefers-color-scheme` change, so scenes match light/dark mode; material palette per physical material (Si, SiO₂, Cu, W, poly-Si, HfO₂, solder, substrate) |
| Lighting | Lightweight environment (Drei `Environment` with a small generated preset, no large HDR), one directional light, optional contact shadows on high quality |
| Thumbnails | `captureThumbnail()` renders one frame to a 1200×630 offscreen target (social image ratio) and returns a Blob for `onSave` / `onShare` |

## 8. Performance and devices

- The engine is loaded only on lab routes via `next/dynamic` with `ssr: false`;
  other pages download no three.js. Budget: engine + first lab ≤ ~350 KB gzip;
  further labs and levels are separate chunks.
- `frameloop="demand"`, `invalidate()` on interaction and animation only.
- `PerformanceMonitor` steps quality: high (shadows, AA, DPR 2) → medium → low
  (no shadows, DPR 1, fewer instances, simpler materials).
- `InstancedMesh` for anything repeated (cells, bumps, transistors, atoms);
  LOD per level; only the active level and its neighbours are mounted.
- Geometry built once per parameter set and memoised; disposed on unmount.
- Touch: one-finger orbit, two-finger pan and pinch zoom, large hit targets;
  panels become bottom sheets ([USER_EXPERIENCE.md](./USER_EXPERIENCE.md) §5).
- `prefers-reduced-motion`: instant camera moves, no auto-rotate or auto-tour.
- **Fallback:** if WebGL2 is unavailable, context creation fails or the context
  is lost twice, the viewport shows the level's SVG diagram (existing
  `LessonDiagram` / `TopicDiagram` where they match) and links to the matching
  2D explorer, with an honest message.
- Targets: 60 fps desktop, ≥ 30 fps on a mid-range Android phone, lab
  interactive in < 3 s on 4G.

## 9. Accessibility

- A visually hidden **parts outline** (tree of levels → parts) mirrors the
  scene; arrow keys move selection, Enter opens the info panel, so the lab is
  usable without a pointer and with a screen reader.
- All controls are standard HTML (existing `ui/` primitives), not canvas UI.
- Colour is never the only signal (labels and patterns on doping regions).

## 10. Testing

| Layer | Tool | What |
|---|---|---|
| Model builders | Vitest | Dimensions, part ids, instance counts, units, fidelity metadata present |
| Store & serialisation | Vitest | Round-trip, migration from old versions, invalid input → `null` |
| Tours and content | Vitest | Every referenced part/level/preset/lesson slug exists |
| Isolation | Vitest + ESLint | Engine renders with no ports; import boundary rule |
| Rendering | Playwright (Chromium, WebGL via SwiftShader) | Each lab loads, levels switch, picking opens a panel, screenshot comparison with tolerance, no console errors |
| Performance | Playwright trace on a throttled profile | Frame time and bundle-size budget checks |

## 11. Libraries

| Library | Version line | Use |
|---|---|---|
| `three` | current r17x | Rendering and math |
| `@react-three/fiber` | v9 (React 19) | React renderer |
| `@react-three/drei` | v10 (pairs with R3F v9) | `CameraControls`, `Html`, `Instances`, `PerformanceMonitor`, `AdaptiveDpr`, `Bounds`, `Environment`, `useGLTF` |
| `zustand` | v5 | Lab state |
| `motion` (Framer Motion) | v12 | 2D panels and transitions outside the canvas |
| `meshoptimizer` decoder (optional) | — | Only if a glTF model is needed |

All MIT-licensed and free. Exact versions are pinned when Phase 1 adds them.

## As implemented (Phase 1, 2026-11-29)

The engine shipped in `src/three/`, not `src/lab/`. The public API is
`src/three/index.ts`. An ESLint override in `.eslintrc.json` blocks `@/*`,
`next`, `next/*` and `@supabase/*` imports inside `src/three/**`.

| Folder | Contents |
|---|---|
| `core/` | `SceneManager` (plain three.js: applies explorer state to the scene, picking, bounds), `ModelManager` (procedural + GLB loading, LRU template cache with ref counts, disposal), `RendererManager` (demand frameloop, adaptive resolution, context-loss guard), `CameraManager` (perspective/orthographic, presets, smooth transitions), `LightingManager`, `SceneEnvironment`, `SceneRoot` |
| `controls/` | camera input mapping (mouse, trackpad, touch), zoom, click-vs-drag selection, dev-only transform gizmo |
| `systems/` | layers, explosion, visibility, highlight, labels (declutter), measurements, animation |
| `materials/` | silicon, semiconductor (n/p/SiGe/poly), copper, metal, dielectric, glass; `materialLibrary` maps every `MaterialId` |
| `effects/` | X-ray (fresnel shader), cutaway (clipping plane), glow, electron flow (points shader) |
| `models/` | `registry.ts` (validated definitions), `packaging/flipChipBga`, `transistor/finfet` (GLB built by `npm run models:build`) |
| `state/` | `explorerStore` (Zustand slices: model, camera, selection, layers, animation, visualization), `explorationState` (versioned JSON `semitree.exploration` v1) |
| `events/` | typed events: onModelLoaded, onModelError, onComponentSelected/Deselected, onLayerVisibilityChanged, onExplosionChanged, onCameraChanged, onExplorationLevelChanged, onVisualizationModeChanged |

Host: `<EngineViewport modelId engine? initialState? debug devTools …handlers>`;
hooks `useExplorer`, `useEngineApi`, `useEngineRuntime`, `useModelDefinition`.
The sandbox host UI is in `src/components/lab/engine/`.

**Tests:** Vitest in `src/three/__tests__` (state round trip, events, systems,
builders, GLB parse, SceneManager, ModelManager). Browser acceptance:
`NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:lab`.

**Known limitations:** measurements are predefined per model (no free
measuring tool yet); the transform gizmo is dev-only; there is no nav entry
for `/lab`; `chip/` and `logic/` model folders arrive with later phases.

## As implemented (Phase 2, 2026-11-29)

Engine additions for the chip depth explorer (`/lab/chip/`, host UI in
`src/components/lab/chip/`):

| Area | Addition |
|---|---|
| Types | `ComponentMeta.edu` (`purpose`, `function`, `beginner`, `engineering`, `dimensions`, `process`, `related`); `ExplorationLevel.cutaway` and `.mode`; effect specs `FlowSpec` and `FieldSpec`; materials `fr4`, `low-k`, `cobalt`, `depleted-silicon`, `inversion-layer` |
| Effects | `effects/FlowEffect.tsx`: particles along polylines whose points can name a component, so paths follow it through explosion; `FieldEffect`: animated dashed field lines with arrowheads. Both are gated by level and by the flow toggle. Particle size scales down on small viewports |
| Levels | `setLevel` applies a level's cutaway (or switches it off) and its visualization mode |
| Transitions | `api.transitionTo(modelId, { levelId, focusId, direction, enterScale })`: fly into a part, fade the veil, swap models, glide in from a matching scale. `camera.enter`, `api.metersPerPixel()` for the scale bar, `api.setAutoRotate` |
| Viewport | `EngineViewport` `frame` prop: the host places the 3D stage inside its own layout (side panels beside the canvas). Without it, children overlay the canvas as before. Camera presets back off on viewports narrower than 1.4:1 |
| Models | `chip/processorPackage` (mm), `chip/dieStack` (nm), `transistor/planarMosfet`, `transistor/gaa`, `transistor/nanoChannel`; FinFET gained education text. Shared transistor text and parts live in `transistorEdu.ts` and `transistorCommon.ts` |

Registry validation also checks effect levels, flow paths (at least two
points, valid component ids) and `edu.related` ids.

**Tests:** `src/three/__tests__/chipModels.test.ts` (models, builders,
education coverage, stack ordering), `src/components/lab/chip/chipExplorer.test.ts`
(journey, guide steps, share links, scale bar). Browser acceptance:
`NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:chip`.

**Known limitations:** every model is proportional or schematic, and says so
in the UI; heat, signal, electron and field animations are conceptual, not
simulations. Save is local to the browser and Share encodes the view in the
link (about 1.7 kB) until accounts arrive through `ExplorationPersistence`.


## As implemented (Phase 3, 2026-11-30)

Engine additions for the electronics laboratory (`/lab/electronics/`, host
UI in `src/components/lab/electronics/`, pure models in `src/lib/lab/`):

| Area | Addition |
|---|---|
| Live effect control | `api.setEffectParams(effectId, { rate?, intensity? } \| null)` stores per-effect overrides in `runtime.effectParams`; `null` clears them. Effects read them every frame, so a host can drive the 3D view from sliders without rebuilding the model. `ElectronFlowEffect` uses `intensity` as particle density and `rate` as speed (negative reverses); `FlowEffect` hides particles beyond the density and accepts negative rates; `FieldEffect` uses `intensity` as line strength. `effectKey(fx)` in `types.ts` names an effect (electron flow defaults to `"electron-flow"`) |
| Types | `ElectronFlowSpec.id`; `EffectParams`; materials `block-compute`, `block-control`, `block-register`, `block-cache`, `block-io`, `dram-package` (schematic function colours, legend says so); component categories `functional-block` and `bus` |
| Models | `transistor/nanowire` (`gaa-nanowire`: round-wire gate-all-around, three stacked wires); `nanoChannel` gained a `live` level used by the switching simulator; `logic/cpuArchitecture` (`cpu-architecture`: four cores with ALU, registers, control unit, L1i/L1d, L2, shared L3, ring bus, memory controller, memory bus and two DRAM packages; levels per instruction-cycle stage with data-flow paths) |
| Host UI | `chip/Inspector.tsx` now exports `PartInspector`, reused by the electronics labs. `electronics/ThreeLab.tsx` is the shared lab layout (nav, side panels, viewport, mobile tabs) |

The logic gate builder and circuit builder are 2D SVG on purpose: they are
schematic by nature and need no 3D engine.

**Tests:** `src/lib/lab/{switching,logic,circuit,cpu}.test.ts` and the Phase 3
models in `chipModels.test.ts`. Browser acceptance:
`NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:electronics`
(32 checks).

**Known limitations:** the switching model is a long-channel square-law
MOSFET with a smoothed subthreshold region and channel-length modulation; it
is educational, not SPICE-grade, and the UI says so. Carrier motion is
conceptual. The logic labs are switch-level (ideal 0/1, no voltages or
timing). The circuit builder supports gates, switches and lamps only, with
three-valued settling, not electrical simulation. The CPU is a schematic
block diagram running a six-instruction toy ISA through an unpipelined
five-stage cycle.

## As implemented (Phase 4, 2026-11-30)

Engine additions for the manufacturing laboratory (`/lab/manufacturing/`,
host UI in `src/components/lab/manufacturing/`, pure models in
`src/lib/lab/fab/`):

| Area | Addition |
|---|---|
| Parametric models | A procedural asset's `load()` now resolves to `{ build(params?) }`. `ModelDefinition.defaultParams` holds the defaults; `api.setModelParams(params \| null, modelId?)` merges host overrides into `runtime.modelParams` (null restores defaults) and `api.modelParams(modelId?)` reads the effective set (`effectiveParams(def, overrides)`). `ModelManager` keys templates by `id@version#stableStringify(params)`. `SceneRoot` rebuilds the current model in place when its params change and keeps the camera, level, selection, layers and explosion; effects, labels and measurements re-attach per build generation |
| Cutaway | `ModelDefinition.cutawaySides?: "double" \| "front"`. Models made of touching closed boxes use `"front"`, so the cut face does not flicker where coplanar faces meet |
| Flows | `FlowSpec.occluded?: boolean` depth-tests flow particles (for rain onto a surface, which must not show through it) |
| Types | Model category `manufacturing`; component categories `equipment` and `process`; 23 materials (photoresist, exposed resist, deposited oxide, TaN, chrome, polishing pad, silicon melt, quartz, graphite, steel, process liquid, abrasive, die pattern, partial die, edge exclusion, three surface-film tiers, three test bins, defect marker, annotation) |
| Models (`src/three/models/fab/`) | `process-cell` (a 1.6 × 0.8 µm device region built from emulator boxes, with photomask and CMP pad); `crystal-growth-{150,200,300}` (Czochralski puller: feedstock, melt, neck, body, finished ingot); `wafer-prep-{150,200,300}` (grind, wire saw, edge, lap, etch, polish, clean); `wafer-{150,200,300}` (explore and test modes: dies, bins, defects, probe card, inspection optics). Shared helpers: `waferLayout`, `waferShape` (outline with notch or flat, clipping, slabs), `boxGeometry` |

The process explorer keeps app logic out of the engine: the host runs the
emulator (`src/lib/lab/fab/process.ts`, a 2.5-D column grid with Deal–Grove
oxidation, lithography with an aerial-image blur, anisotropic and isotropic
etch, conformal deposition, Gaussian implant, anneal diffusion and planar
CMP) and passes the resulting boxes to `process-cell` as params. The flow
definition (`flow.ts`) carries every step's text, parameters, model, level
and operation; `FlowRunner` caches states by the parameters up to each step.

**Tests:** `src/lib/lab/fab/fab.test.ts` and
`src/three/__tests__/fabModels.test.ts`. Browser acceptance:
`NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:manufacturing`
(32 checks, including all 40 steps of the journey).

**Known limitations:** the emulator is educational, not TCAD. It works on 10
× 25 nm columns, draws films thinner than 8 nm at 8 nm, and builds one
example device (an n-channel transistor with tungsten contacts and two copper
levels) in condensed modules; real flows have hundreds of steps and differ
by product and fab, which the UI says at every stage. Thickness and surface
layers on the wafer, the notch on the ingot, the saw kerf and defect markers
are drawn larger than real and labelled. Wafer test statistics are
illustrative (random defects with assumed kill rates, 2 % parametric fails),
not fab data. On devices where the engine runs at the low quality tier there
is no reflection environment, so polished metals look dark.

## As implemented (Phase 5, 2026-11-30)

No engine changes. The learning platform opens labs through a query string
(`?model=&component=&level=&step=&preset=` plus `from`, `lesson`, `task`),
built by `labHref` in `src/lib/learn/labLaunch.ts`. Each lab reads it on its
first render (the labs load with `ssr: false`) and applies it with the public
API only: the initial model id, `setLevel`, `select` and `focusComponent`
(`applyEngineTarget` in `src/components/learn/LabLaunch.tsx`). `LabNav` shows
the lesson strip for every lab that uses it; the chip explorer adds it under
its top bar. Quiz model questions use a small `EngineViewport` and read the
answer from `onComponentSelected`. See [LEARNING_PLATFORM.md](./LEARNING_PLATFORM.md).

## As implemented (Phase 2 engine brief, 2026-12-05)

Ankur's "Phase 2 – Semitree interactive 3D lab engine" brief was checked point
by point against `src/three`. Most of it already existed from the 2026-11
phases; only the gaps below were added. The design system is unchanged.

| Brief point | Status |
|---|---|
| 1. Viewport: rotate, zoom, pan, focus, reset, fullscreen, smooth transitions, mouse and touch, no auth | Existed (`CameraManager`, `CameraControls`, `engine.api`) |
| 2. Raycast selection with id, name, parent, type, material, description, specifications, content reference | Selection existed. **Added** `ComponentMeta.content` (lesson refs and glossary ids); specifications are `facts` (`ComponentSpecification` alias) |
| 3. Layers: show/hide, isolate, transparency, highlight, select, restore | Existed (`explorerStore` layer actions, `LayerSystem`) |
| 4. Exploded view: slider, full explode, animation, reset, **individual layer separation** | **Added** per-layer explosion: `setLayerExplosion`, `resetExplosion`, `api.explodeLayer`, animated by `LayerExplosionAnimator`; a layer never sits closer than the global factor |
| 5. Modes: normal, X-ray, cutaway, **cross-section**, highlight, labels, measurements | **Added** cutaway style `"section"`: two clipping planes keep a slab of adjustable thickness (`updateCutPlanes`, `sectionBounds`). Open faces are not capped; the slab shows each layer's cut edges |
| 6. Models: procedural, GLB, textures, metadata, lazy loading, caching, **versioned registry** | **Added** versions to the registry: `registerModel` keeps every version, `getModel(id, version?)`, `listModelVersions`. **Added** `src/three/loaders/` (Meshopt, Draco, KTX2) |
| 7. Info panel tabs with beginner and engineering modes | **Added** `src/components/lab/engine/ComponentInfoPanel.tsx` (Overview, Structure, Specifications, How It Works, Related) |
| 8. Zustand state incl. **lesson step** and explosion config, JSON export/import | **Added** `lesson` slice (`setLesson`, `api.setLesson`); exploration format **v2** adds `animation.explosionDuration`, `animation.layerExplosion`, `cutaway.style/thickness`, `lesson`. v1 files still import (upgraded, with a note) |
| 9. Performance: adaptive DPR, instancing, compression, lazy loading, cleanup, WebGL fallback, mobile | Existed, plus KTX2 (GPU-compressed textures) and Draco/Meshopt geometry via the loaders |
| 10. Folder structure core, controls, systems, materials, effects, models, state, loaders, utils | `loaders/` **added**; the others existed |

### Loaders and decoders

`src/three/loaders/gltfLoader.ts` shares one `GLTFLoader` with a Meshopt decoder
(bundled JS), a Draco decoder and, once a viewport mounts, a KTX2 loader
(`attachRenderer` is called by `RendererManager`). Decoder files are copied from
`node_modules/three/examples/jsm/libs` to `public/three/decoders/` by
`scripts/copy-three-decoders.mjs` (runs as `predev` and `prebuild`; the folder is
gitignored). They are only fetched when a file uses that compression.
`configureLoaders({ dracoPath, basisPath })` moves them, for example to a CDN.
`ModelManager.loadTexture` accepts `.ktx2`.

### Lesson and glossary links

Components carry refs such as `semi:flip-chip`, `learn:inside-a-chip` and
glossary ids. The engine only checks their shape (`LESSON_REF`). Lab pages build
the links on the server with `contentLinksFor()` (`src/lib/learn/labContent.ts`)
and pass them through `ContentLinksProvider`, so lesson content never enters the
3D bundle. `src/lib/learn/learn.test.ts` fails if any ref does not resolve. The
processor package model has refs on its main parts.

### Verify

`npx vitest run src/three src/lib/learn`, then
`NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:lab` (25 checks,
including per-layer separation, the cross-section slab, the info panel tabs and
modes, labels and measurements, v2 export and v1 import).

## As implemented (Phase 3 "Inside a Chip" brief, 2026-12-05)

The flagship lab lives at **`/labs/inside-a-chip/`**. It is the chip depth
explorer from 2026-11 (`src/components/lab/chip`), extended rather than rebuilt.
`/lab/chip/` still opens the same explorer (canonical points to the new route),
so old links, saves and shares keep working. `/labs/` sends visitors to `/lab/`.

- **Levels:** unchanged six levels (package, thermal, interconnects, die,
  transistor, nanoscale) on four detailed models joined by scale transitions.
- **Guided tour:** ten steps in `guide.ts` (identify the package, follow the heat
  path, remove the heat spreader, identify the die, inspect package routing,
  enter the die, separate the wiring, explore a transistor, identify its gate,
  understand switching). On `/labs/inside-a-chip/` it opens on a fresh visit.
  Each step can name a `part`: the engine draws it with the new **hint**
  highlight (`store.hint(id)`, `HighlightKind "hint"`, dashed label) until the
  step is done.
- **Information:** `ComponentInfoPanel` with `CHIP_INFO_TABS` (Overview,
  Function, Material, Manufacturing, Engineering, India) and the
  beginner/engineering switch.
- **India connections:** `src/lib/india/chipConnections.ts` maps parts to
  value-chain segments (assembly and test, advanced packaging, wafer fab, chip
  design). Each activity has a public source and the check date; parts with no
  verified link say so (the board), and the transistor tabs say plainly that no
  announced Indian fab plans FinFET or GAA nodes. `chipConnections.test.ts`
  covers every component of the six models.
- **Completion:** passing the last step builds a `LabCompletion`
  (`src/lib/labs/completion.ts`: steps done or skipped, levels visited,
  duration) and hands it to a `LabProgressRecorder`. The default keeps the last
  20 in localStorage and fires `semitree:lab-completed`; a Supabase recorder can
  replace it. The tour step also goes into the exploration state
  (`lesson: { lessonId: "lab:inside-a-chip", step }`).

Verify: `NEXT_PUBLIC_LAB_ENABLED=true npm run build && npm run e2e:chip`
(23 checks, the whole ten-step tour on desktop plus the phone layout).
