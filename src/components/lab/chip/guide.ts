import type { ExplorerData } from "@/three";

/**
 * Guided exploration: six steps, each with a completion check against the
 * explorer state and the UI element to highlight next. Pure, so it is tested
 * without a browser.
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
}

const sel = (d: ExplorerData) => d.selection.selectedId;

export const GUIDE: GuideStep[] = [
  {
    id: "explore",
    title: "Explore the processor package",
    instruction: "Drag in the view to rotate the package, and scroll or pinch to zoom.",
    takeaway: "A processor is a stack of parts, not just a chip: board, balls, substrate, dies and a lid.",
    done: (c) => c.journey === 1 && c.cameraMoved,
    target: (c) => (c.journey !== 1 ? "level-1" : "viewport"),
  },
  {
    id: "lid",
    title: "Remove the heat spreader",
    instruction: "Hide the Heat spreader layer, or press Explode to lift it off.",
    takeaway: "The metal lid protects the dies and spreads their heat. Under it sit the dies on a silicon interposer.",
    done: (c) => c.journey <= 3 && (c.data.layers.byId["heat-spreader"]?.visible === false || c.data.animation.explosion >= 0.4 || c.data.visualization.hiddenComponentIds.includes("ihs")),
    target: (c) => (c.journey > 3 ? "level-1" : "layer-heat-spreader"),
  },
  {
    id: "die",
    title: "Identify the silicon die",
    instruction: "Click the compute die (the large central chip) to open its details.",
    takeaway: "The die is mounted face down: its wiring faces the bumps and heat leaves through its back.",
    done: (c) => c.journey <= 3 && (sel(c.data) === "compute-die" || sel(c.data) === "die-silicon" || sel(c.data) === "die-beol"),
    target: (c) => (c.journey > 3 ? "level-1" : "part-compute-die"),
  },
  {
    id: "metal",
    title: "Explore the metal interconnects",
    instruction: "Go down to the Silicon die level, then separate the wiring levels.",
    takeaway: "Wiring gets wider and thicker going up: fine local wires near the transistors, a thick power grid on top.",
    done: (c) => c.journey === 4 && (c.data.animation.explosion >= 0.5 || c.data.model.levelId === "separated"),
    target: (c) => (c.journey < 4 ? "next-level" : c.journey > 4 ? "level-4" : "explode"),
  },
  {
    id: "transistor",
    title: "Enter transistor architecture",
    instruction: "Go one level deeper, then switch between Planar, FinFET and GAA.",
    takeaway: "Each new architecture wraps the gate further around the channel, giving better control at smaller sizes.",
    done: (c) => c.journey === 5 && c.architecturesSeen.size >= 2,
    target: (c) => (c.journey < 5 ? "next-level" : c.journey > 5 ? "level-5" : "architecture"),
  },
  {
    id: "switching",
    title: "Understand transistor switching",
    instruction: "Go to the nanoscale level and switch the gate off and on again.",
    takeaway: "With the gate on, an electron layer forms under the gate and current flows; with it off the path vanishes.",
    done: (c) => c.journey === 6 && c.gateStatesSeen.has("on") && c.gateStatesSeen.has("off"),
    target: (c) => (c.journey < 6 ? "next-level" : "gate-toggle"),
  },
];
