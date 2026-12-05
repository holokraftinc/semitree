import type { ExplorerData } from "@/three";

/**
 * Guided exploration of the Inside a Chip lab: ten steps through the six
 * levels, each with a completion check against the explorer state, the UI
 * element to highlight next, and the 3D part to point at. Pure, so it is
 * tested without a browser.
 */

export interface GuideContext {
  journey: number;
  data: ExplorerData;
  /** The visitor has moved the camera themselves during this step. */
  cameraMoved: boolean;
  architecturesSeen: Set<string>;
  gateStatesSeen: Set<string>;
}

export interface GuideStep {
  id: string;
  title: string;
  instruction: string;
  /** What the visitor should take away. */
  takeaway: string;
  done(ctx: GuideContext): boolean;
  /** `data-guide` id of the control to highlight next. */
  target(ctx: GuideContext): string;
  /** Component to point at in the 3D view when the visitor is on the right level (null for none). */
  part?(ctx: GuideContext): string | null;
}

const sel = (d: ExplorerData) => d.selection.selectedId;
const selIn = (d: ExplorerData, ids: string[]) => ids.includes(sel(d) ?? "");
/** Highlight a level button, or the next-level button when it is the next one down. */
const goLevel = (c: GuideContext, n: number) => (c.journey === n - 1 ? "next-level" : `level-${n}`);

export const GUIDE: GuideStep[] = [
  {
    id: "explore",
    title: "Identify the processor package",
    instruction: "Drag in the view to rotate the package, and scroll or pinch to zoom. Everything you see is one processor.",
    takeaway: "A processor is a stack of parts, not just a chip: board, balls, substrate, dies and a lid.",
    done: (c) => c.journey === 1 && c.cameraMoved,
    target: (c) => (c.journey !== 1 ? "level-1" : "viewport"),
  },
  {
    id: "heat",
    title: "Follow the heat path",
    instruction: "Open Thermal structure, then click the thermal interface material (TIM) between the die and the lid.",
    takeaway: "Heat leaves the die through its back, crosses a thin TIM layer and spreads out in the metal lid before reaching the cooler.",
    done: (c) => c.journey === 2 && selIn(c.data, ["tim"]),
    target: (c) => (c.journey !== 2 ? goLevel(c, 2) : "part-tim"),
    part: (c) => (c.journey === 2 ? "tim" : null),
  },
  {
    id: "lid",
    title: "Remove the heat spreader",
    instruction: "Hide the Heat spreader layer, or press Explode to lift it off.",
    takeaway: "The metal lid protects the dies and spreads their heat. Under it sit the dies on a silicon interposer.",
    done: (c) => c.journey <= 3 && (c.data.layers.byId["heat-spreader"]?.visible === false || c.data.animation.explosion >= 0.4 || c.data.visualization.hiddenComponentIds.includes("ihs")),
    target: (c) => (c.journey > 3 ? "level-1" : "layer-heat-spreader"),
    part: (c) => (c.journey <= 2 ? "ihs" : null),
  },
  {
    id: "die",
    title: "Identify the silicon die",
    instruction: "Click the compute die (the large central chip) to open its details.",
    takeaway: "The die is mounted face down: its wiring faces the bumps and heat leaves through its back.",
    done: (c) => c.journey <= 3 && selIn(c.data, ["compute-die", "die-silicon", "die-beol"]),
    target: (c) => (c.journey > 3 ? "level-1" : "part-compute-die"),
    part: (c) => (c.journey <= 3 ? "compute-die" : null),
  },
  {
    id: "routing",
    title: "Inspect the package routing",
    instruction: "Open Package interconnects and click the copper routing in the substrate.",
    takeaway: "Signals fan out from bumps 40–150 µm apart through copper layers and vias to solder balls about a millimetre apart.",
    done: (c) => c.journey === 3 && selIn(c.data, ["substrate-routing", "substrate-vias", "c4-bumps", "microbumps", "interposer-rdl"]),
    target: (c) => (c.journey !== 3 ? goLevel(c, 3) : "part-substrate-routing"),
    part: (c) => (c.journey === 3 ? "substrate-routing" : null),
  },
  {
    id: "enter-die",
    title: "Enter the silicon die",
    instruction: "Go one level deeper into the die and click the device layer at the bottom, where the transistors are.",
    takeaway: "All the transistors sit in a thin layer at the silicon surface; everything above them is wiring.",
    done: (c) => c.journey === 4 && selIn(c.data, ["devices", "active-regions", "device-gates", "sti", "contacts", "device-dielectric"]),
    target: (c) => (c.journey !== 4 ? goLevel(c, 4) : "part-devices"),
    part: (c) => (c.journey === 4 ? "devices" : null),
  },
  {
    id: "metal",
    title: "Explore the metal interconnects",
    instruction: "Separate the wiring levels of the die.",
    takeaway: "Wiring gets wider and thicker going up: fine local wires near the transistors, a thick power grid on top.",
    done: (c) => c.journey === 4 && (c.data.animation.explosion >= 0.5 || c.data.model.levelId === "separated"),
    target: (c) => (c.journey !== 4 ? goLevel(c, 4) : "explode"),
  },
  {
    id: "transistor",
    title: "Explore a transistor",
    instruction: "Go one level deeper, then switch between Planar, FinFET and GAA.",
    takeaway: "Each new architecture wraps the gate further around the channel, giving better control at smaller sizes.",
    done: (c) => c.journey === 5 && c.architecturesSeen.size >= 2,
    target: (c) => (c.journey !== 5 ? goLevel(c, 5) : "architecture"),
  },
  {
    id: "gate",
    title: "Identify its gate",
    instruction: "Click the gate: the block that crosses over the channel between source and drain.",
    takeaway: "The gate never touches the channel: a dielectric a few nanometres thick separates them, and its voltage alone controls the current.",
    done: (c) => c.journey === 5 && selIn(c.data, ["gate", "gate-metal", "gate-dielectric"]),
    target: (c) => (c.journey !== 5 ? goLevel(c, 5) : "part-gate"),
    part: (c) => (c.journey === 5 ? "gate" : null),
  },
  {
    id: "switching",
    title: "Understand switching",
    instruction: "Go to the nanoscale level and switch the gate off and on again.",
    takeaway: "With the gate on, an electron layer forms under the gate and current flows; with it off the path vanishes.",
    done: (c) => c.journey === 6 && c.gateStatesSeen.has("on") && c.gateStatesSeen.has("off"),
    target: (c) => (c.journey !== 6 ? goLevel(c, 6) : "gate-toggle"),
  },
];
