import type * as THREE from "three";
import type { MaterialId } from "../types";
import { createCopperMaterial } from "./CopperMaterial";
import { createDielectricMaterial } from "./DielectricMaterial";
import { createGlassMaterial } from "./GlassMaterial";
import { createMetalMaterial } from "./MetalMaterial";
import { createSemiconductorMaterial } from "./SemiconductorMaterial";
import { createSiliconMaterial } from "./SiliconMaterial";
import { noiseTexture } from "./textures";

/**
 * Material library: one entry per physical material. `legend` is what the UI
 * shows; colours are a legend, not a claim about real appearance.
 */
export interface MaterialInfo {
  id: MaterialId;
  legend: string;
  composition: string;
  create: () => THREE.MeshPhysicalMaterial;
}

const LIB: Record<MaterialId, MaterialInfo> = {
  silicon: { id: "silicon", legend: "Silicon", composition: "Crystalline Si", create: () => createSiliconMaterial() },
  "silicon-n": { id: "silicon-n", legend: "n-type silicon", composition: "Si doped with P or As", create: () => createSemiconductorMaterial("n") },
  "silicon-p": { id: "silicon-p", legend: "p-type silicon", composition: "Si doped with B", create: () => createSemiconductorMaterial("p") },
  "silicon-germanium": { id: "silicon-germanium", legend: "Silicon-germanium", composition: "SiGe alloy", create: () => createSemiconductorMaterial("sige") },
  polysilicon: { id: "polysilicon", legend: "Polysilicon", composition: "Polycrystalline Si", create: () => createSemiconductorMaterial("poly") },
  "silicon-dioxide": { id: "silicon-dioxide", legend: "Silicon dioxide", composition: "SiO₂", create: () => createDielectricMaterial({ name: "silicon-dioxide", color: 0xb9d3e6, roughness: 0.6 }) },
  "high-k": { id: "high-k", legend: "High-k dielectric", composition: "HfO₂-based", create: () => createDielectricMaterial({ name: "high-k", color: 0xe6b450, roughness: 0.4 }) },
  "silicon-nitride": { id: "silicon-nitride", legend: "Silicon nitride", composition: "Si₃N₄", create: () => createDielectricMaterial({ name: "silicon-nitride", color: 0x7fa88f, roughness: 0.5 }) },
  copper: { id: "copper", legend: "Copper", composition: "Cu", create: () => createCopperMaterial() },
  tungsten: { id: "tungsten", legend: "Tungsten", composition: "W", create: () => createMetalMaterial({ name: "tungsten", color: 0x9aa3ad, roughness: 0.4 }) },
  "titanium-nitride": { id: "titanium-nitride", legend: "Titanium nitride", composition: "TiN", create: () => createMetalMaterial({ name: "titanium-nitride", color: 0xc9a24a, roughness: 0.35 }) },
  "work-function-metal": { id: "work-function-metal", legend: "Metal gate", composition: "TiN / TiAl stack + fill", create: () => createMetalMaterial({ name: "work-function-metal", color: 0xb8a06a, roughness: 0.38 }) },
  solder: { id: "solder", legend: "Solder", composition: "Sn-Ag-Cu", create: () => createMetalMaterial({ name: "solder", color: 0xc8ccd2, roughness: 0.42 }) },
  "nickel-plated-copper": { id: "nickel-plated-copper", legend: "Nickel-plated copper", composition: "Cu with Ni plating", create: () => createMetalMaterial({ name: "nickel-plated-copper", color: 0xd3d7dc, roughness: 0.28 }) },
  "organic-core": { id: "organic-core", legend: "Substrate core", composition: "Glass-fibre / resin laminate", create: () => createDielectricMaterial({ name: "organic-core", color: 0x6b5a3a, roughness: 0.7, map: noiseTexture() }) },
  "build-up-dielectric": { id: "build-up-dielectric", legend: "Build-up dielectric", composition: "Epoxy film with Cu traces", create: () => createDielectricMaterial({ name: "build-up-dielectric", color: 0x3d4a3a, roughness: 0.6 }) },
  "solder-mask": { id: "solder-mask", legend: "Solder mask", composition: "Polymer coating", create: () => createDielectricMaterial({ name: "solder-mask", color: 0x1f6b45, roughness: 0.35, sheen: 0.2 }) },
  underfill: { id: "underfill", legend: "Underfill", composition: "Silica-filled epoxy", create: () => createDielectricMaterial({ name: "underfill", color: 0xc79a4b, roughness: 0.5, opacity: 0.55 }) },
  "thermal-interface": { id: "thermal-interface", legend: "Thermal interface", composition: "Indium or filled polymer", create: () => createMetalMaterial({ name: "thermal-interface", color: 0x8c949c, roughness: 0.6, metalness: 0.6 }) },
  adhesive: { id: "adhesive", legend: "Adhesive", composition: "Silicone / epoxy", create: () => createDielectricMaterial({ name: "adhesive", color: 0x2b2f36, roughness: 0.8 }) },
  "ceramic-capacitor": { id: "ceramic-capacitor", legend: "Ceramic capacitor", composition: "Multilayer ceramic", create: () => createDielectricMaterial({ name: "ceramic-capacitor", color: 0x9b8466, roughness: 0.6 }) },
  fr4: { id: "fr4", legend: "Circuit board laminate", composition: "FR-4 glass-epoxy", create: () => createDielectricMaterial({ name: "fr4", color: 0x2f5d3a, roughness: 0.7, map: noiseTexture() }) },
  "low-k": { id: "low-k", legend: "Low-k dielectric", composition: "Carbon-doped oxide (SiCOH)", create: () => createDielectricMaterial({ name: "low-k", color: 0x9fc3d9, roughness: 0.5, opacity: 0.32 }) },
  cobalt: { id: "cobalt", legend: "Cobalt", composition: "Co", create: () => createMetalMaterial({ name: "cobalt", color: 0x8d97a6, roughness: 0.35 }) },
  "depleted-silicon": { id: "depleted-silicon", legend: "Depletion region", composition: "Si with mobile holes pushed away", create: () => createDielectricMaterial({ name: "depleted-silicon", color: 0xf59e0b, roughness: 0.6, opacity: 0.38 }) },
  "inversion-layer": { id: "inversion-layer", legend: "Inversion layer", composition: "Si surface rich in electrons", create: () => createDielectricMaterial({ name: "inversion-layer", color: 0x2dd4bf, roughness: 0.3, opacity: 0.85 }) },
  "block-compute": { id: "block-compute", legend: "Function colour: arithmetic", composition: "Logic transistors and wiring in silicon", create: () => createDielectricMaterial({ name: "block-compute", color: 0xf97316, roughness: 0.55 }) },
  "block-control": { id: "block-control", legend: "Function colour: control", composition: "Logic transistors and wiring in silicon", create: () => createDielectricMaterial({ name: "block-control", color: 0xa855f7, roughness: 0.55 }) },
  "block-register": { id: "block-register", legend: "Function colour: registers", composition: "Fast flip-flop and SRAM cells in silicon", create: () => createDielectricMaterial({ name: "block-register", color: 0x14b8a6, roughness: 0.55 }) },
  "block-cache": { id: "block-cache", legend: "Function colour: cache memory", composition: "SRAM cell arrays in silicon", create: () => createDielectricMaterial({ name: "block-cache", color: 0x3b82f6, roughness: 0.55 }) },
  "block-io": { id: "block-io", legend: "Function colour: memory and I/O control", composition: "Logic and analog interface circuits in silicon", create: () => createDielectricMaterial({ name: "block-io", color: 0x22c55e, roughness: 0.55 }) },
  "dram-package": { id: "dram-package", legend: "Memory chip package", composition: "Epoxy mould compound over DRAM dies", create: () => createDielectricMaterial({ name: "dram-package", color: 0x1f2937, roughness: 0.75 }) },
  photoresist: { id: "photoresist", legend: "Photoresist", composition: "Light-sensitive polymer", create: () => createDielectricMaterial({ name: "photoresist", color: 0xd9467a, roughness: 0.45, opacity: 0.88 }) },
  "photoresist-exposed": { id: "photoresist-exposed", legend: "Exposed photoresist", composition: "Resist made soluble by light", create: () => createDielectricMaterial({ name: "photoresist-exposed", color: 0xf7b3cc, roughness: 0.5, opacity: 0.8 }) },
  "deposited-oxide": { id: "deposited-oxide", legend: "Deposited oxide", composition: "SiO₂ from CVD", create: () => createDielectricMaterial({ name: "deposited-oxide", color: 0x8fb8d8, roughness: 0.55, opacity: 0.5 }) },
  "tantalum-nitride": { id: "tantalum-nitride", legend: "Barrier metal", composition: "TaN / Ta", create: () => createMetalMaterial({ name: "tantalum-nitride", color: 0x7c8696, roughness: 0.4 }) },
  chrome: { id: "chrome", legend: "Chrome (mask pattern)", composition: "Cr on quartz", create: () => createMetalMaterial({ name: "chrome", color: 0x30343b, roughness: 0.3 }) },
  "polishing-pad": { id: "polishing-pad", legend: "Polishing pad", composition: "Porous polyurethane", create: () => createDielectricMaterial({ name: "polishing-pad", color: 0xd8cfb8, roughness: 0.9, map: noiseTexture() }) },
  "silicon-melt": { id: "silicon-melt", legend: "Molten silicon", composition: "Liquid Si above 1414 °C", create: () => glowing(createDielectricMaterial({ name: "silicon-melt", color: 0xffb46b, roughness: 0.15 }), 0xff7a1a, 1.1) },
  quartz: { id: "quartz", legend: "Fused quartz", composition: "SiO₂ glass", create: () => createDielectricMaterial({ name: "quartz", color: 0xe8f1f6, roughness: 0.1, opacity: 0.45 }) },
  graphite: { id: "graphite", legend: "Graphite", composition: "C", create: () => createMetalMaterial({ name: "graphite", color: 0x2e3238, roughness: 0.8, metalness: 0.3 }) },
  steel: { id: "steel", legend: "Stainless steel", composition: "Fe-Cr-Ni", create: () => createMetalMaterial({ name: "steel", color: 0xb8bec6, roughness: 0.35 }) },
  "process-liquid": { id: "process-liquid", legend: "Process liquid", composition: "Etchant, cleaning chemical or slurry", create: () => createDielectricMaterial({ name: "process-liquid", color: 0x7dd3fc, roughness: 0.1, opacity: 0.35 }) },
  abrasive: { id: "abrasive", legend: "Abrasive wheel", composition: "Diamond grit in a bond", create: () => createDielectricMaterial({ name: "abrasive", color: 0x6b7280, roughness: 0.95, map: noiseTexture() }) },
  "die-pattern": { id: "die-pattern", legend: "Die (patterned chip area)", composition: "Transistors and wiring in the top few µm", create: () => sheen(createDielectricMaterial({ name: "die-pattern", color: 0x4c5f86, roughness: 0.3 })) },
  "die-partial": { id: "die-partial", legend: "Partial edge die", composition: "Incomplete chip area at the wafer edge", create: () => createDielectricMaterial({ name: "die-partial", color: 0x4a4f59, roughness: 0.4 }) },
  "edge-exclusion": { id: "edge-exclusion", legend: "Edge exclusion zone", composition: "Outer ring where no die is guaranteed", create: () => createDielectricMaterial({ name: "edge-exclusion", color: 0xf59e0b, roughness: 0.5, opacity: 0.45 }) },
  "film-device": { id: "film-device", legend: "Device layer (drawn thicker)", composition: "Transistors in the top ≈ 1 µm of silicon", create: () => createDielectricMaterial({ name: "film-device", color: 0x2dd4bf, roughness: 0.5, opacity: 0.85 }) },
  "film-interconnect": { id: "film-interconnect", legend: "Interconnect stack (drawn thicker)", composition: "Copper wires in low-k insulator", create: () => createDielectricMaterial({ name: "film-interconnect", color: 0xc2763a, roughness: 0.45, opacity: 0.85 }) },
  "film-passivation": { id: "film-passivation", legend: "Passivation (drawn thicker)", composition: "Silicon nitride / oxide / polyimide", create: () => createDielectricMaterial({ name: "film-passivation", color: 0xa7c4a0, roughness: 0.5, opacity: 0.6 }) },
  "bin-pass": { id: "bin-pass", legend: "Status colour: passed", composition: "Die that passed test", create: () => createDielectricMaterial({ name: "bin-pass", color: 0x22c55e, roughness: 0.5 }) },
  "bin-fail": { id: "bin-fail", legend: "Status colour: failed", composition: "Die that failed test", create: () => createDielectricMaterial({ name: "bin-fail", color: 0xef4444, roughness: 0.5 }) },
  "bin-parametric": { id: "bin-parametric", legend: "Status colour: out of spec", composition: "Die outside parametric limits", create: () => createDielectricMaterial({ name: "bin-parametric", color: 0xf59e0b, roughness: 0.5 }) },
  "defect-marker": { id: "defect-marker", legend: "Defect marker (drawn much larger)", composition: "Location of a detected defect", create: () => glowing(createDielectricMaterial({ name: "defect-marker", color: 0xff3b3b, roughness: 0.4 }), 0xff2020, 0.8) },
  annotation: { id: "annotation", legend: "Annotation (not a physical part)", composition: "A marker added for explanation", create: () => glowing(createDielectricMaterial({ name: "annotation", color: 0xfacc15, roughness: 0.4 }), 0xfacc15, 0.6) },
  glass: { id: "glass", legend: "Glass", composition: "Borosilicate / fused silica", create: () => createGlassMaterial() },
};

function glowing(m: THREE.MeshPhysicalMaterial, color: number, intensity: number) {
  m.emissive.setHex(color);
  m.emissiveIntensity = intensity;
  return m;
}
function sheen(m: THREE.MeshPhysicalMaterial) {
  m.metalness = 0.3;
  m.iridescence = 0.6;
  m.iridescenceIOR = 1.6;
  return m;
}

export function materialInfo(id: MaterialId): MaterialInfo {
  return LIB[id];
}

export function allMaterials(): MaterialInfo[] {
  return Object.values(LIB);
}

/**
 * Template cache: one material per id, cloned per mesh instance so per-mesh
 * effects (opacity, highlight) never leak between components.
 */
const templates = new Map<MaterialId, THREE.MeshPhysicalMaterial>();

export function materialFor(id: MaterialId): THREE.MeshPhysicalMaterial {
  let t = templates.get(id);
  if (!t) {
    t = (LIB[id] ?? LIB.silicon).create();
    templates.set(id, t);
  }
  return t.clone();
}

export function disposeMaterialTemplates(): void {
  templates.forEach((m) => m.dispose());
  templates.clear();
}
