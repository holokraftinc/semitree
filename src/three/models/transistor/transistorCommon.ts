import type { ComponentMeta, LayerMeta, MaterialId, Vec3 } from "../../types";

/** Layers shared by the transistor models, so the explorer can switch architecture and keep layer choices. */
export const TRANSISTOR_LAYERS: LayerMeta[] = [
  { id: "contacts", name: "Contacts", order: 6, defaultVisible: true, defaultOpacity: 1 },
  { id: "spacers", name: "Spacers", order: 5, defaultVisible: true, defaultOpacity: 1 },
  { id: "gate-stack", name: "Gate stack", order: 4, defaultVisible: true, defaultOpacity: 1 },
  { id: "source-drain", name: "Source and drain", order: 3, defaultVisible: true, defaultOpacity: 1 },
  { id: "channel", name: "Channel", order: 2, defaultVisible: true, defaultOpacity: 1 },
  { id: "isolation", name: "Isolation", order: 1, defaultVisible: true, defaultOpacity: 1 },
  { id: "substrate", name: "Substrate", order: 0, defaultVisible: true, defaultOpacity: 1 },
];

export const TRANSISTOR_LEVELS = (channelPreset: string) => [
  { id: "device", name: "Whole device", description: "The complete transistor with its contacts.", cameraPreset: "iso", explosion: 0 },
  {
    id: "gate-stack",
    name: "Gate stack",
    description: "Contacts and spacers removed so the gate and its dielectric are visible.",
    cameraPreset: "side",
    visibleLayers: ["substrate", "isolation", "channel", "gate-stack", "source-drain"],
    explosion: 0,
  },
  {
    id: "channel",
    name: "Channel",
    description: "Only the channel, isolation and substrate: where the current flows.",
    cameraPreset: channelPreset,
    visibleLayers: ["substrate", "isolation", "channel"],
    explosion: 0,
  },
];

const d = (v: Vec3, distance: number) => ({ direction: v, distance });

/** Standard components; models add their channel components. */
export function standardParts(o: {
  gateMaterial?: MaterialId;
  sdMaterial?: MaterialId;
  explodeScale?: number;
}): ComponentMeta[] {
  const k = o.explodeScale ?? 1;
  const base = (id: string, name: string, layerId: string, material: MaterialId, category: ComponentMeta["category"], description: string, explode: ReturnType<typeof d>, parentId: string | null = null, labelPriority = 1): ComponentMeta => ({
    id, name, layerId, material, category, description, explode, parentId, labelPriority, selectable: true, visible: true,
  });
  return [
    base("substrate", "Silicon substrate", "substrate", "silicon-p", "substrate", "p-type silicon body under the device.", d([0, -1, 0], 30 * k)),
    base("sti", "Shallow trench isolation", "isolation", "silicon-dioxide", "isolation", "Oxide isolation around the device.", d([0, -1, 0], 15 * k)),
    base("gate", "Gate", "gate-stack", o.gateMaterial ?? "work-function-metal", "gate", "The control terminal that turns the transistor on and off.", d([0, 1, 0], 45 * k), null, 4),
    base("gate-dielectric", "Gate dielectric (high-k)", "gate-stack", "high-k", "dielectric", "Ultra-thin insulator between the gate and the channel.", d([0, 1, 0], 0), "gate", 3),
    base("gate-metal", "Gate metal", "gate-stack", o.gateMaterial ?? "work-function-metal", "gate", "Metal electrode of the gate.", d([0, 1, 0], 14 * k), "gate", 2),
    base("spacers", "Spacers", "spacers", "silicon-nitride", "dielectric", "Insulating walls on both sides of the gate.", d([0, 1, 0], 28 * k)),
    base("source", "Source", "source-drain", o.sdMaterial ?? "silicon-n", "doped-region", "n+ region where electrons enter the channel.", d([-1, 0, 0], 30 * k), null, 3),
    base("drain", "Drain", "source-drain", o.sdMaterial ?? "silicon-n", "doped-region", "n+ region where electrons leave the channel.", d([1, 0, 0], 30 * k), null, 3),
    base("source-contact", "Source contact", "contacts", "tungsten", "contact", "Metal plug from the source to the wiring.", d([-0.5, 1, 0], 70 * k)),
    base("drain-contact", "Drain contact", "contacts", "tungsten", "contact", "Metal plug from the drain to the wiring.", d([0.5, 1, 0], 70 * k)),
    base("gate-contact", "Gate contact", "contacts", "tungsten", "contact", "Metal plug from the gate to the wiring.", d([0, 1, 0], 95 * k)),
  ];
}
