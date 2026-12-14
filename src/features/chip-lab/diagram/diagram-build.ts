/**
 * Builds a gate diagram from Yosys's JSON netlist: source map, model, ELK layout, SVG. Shared by the Web Worker and
 * the Node tests (which run the real Yosys and the real ELK).
 */
import type { YosysJsonNetlist } from "../synthesis/netlist-parser";
import { DIAGRAM_LIMITS } from "./diagram-limits";
import { detailedModel, overviewModel, placeDiagram, type ElkLike } from "./diagram-layout";
import type { DiagramInput, DiagramResult, DiagramStage } from "./diagram-types";
import { buildGraph } from "./netlist-graph";
import { drawDiagram } from "./netlist-to-svg";
import { buildSourceMap } from "./source-map";

export async function buildDiagram(input: DiagramInput, elk: ElkLike, onStage?: (s: DiagramStage) => void): Promise<DiagramResult> {
  const t0 = Date.now();
  onStage?.("mapping");
  let data: YosysJsonNetlist;
  try {
    data = JSON.parse(input.netlistJson) as YosysJsonNetlist;
  } catch {
    return { ok: false, message: "The netlist isn't valid JSON, so it can't be drawn." };
  }
  const g = buildGraph(data, input.top);
  if (!g) return { ok: false, message: `The netlist has no module ${input.top}.` };
  const sourceMap = buildSourceMap(g, { preOpt: input.preOptNetlistJson, preAbc: input.preAbcNetlistJson }, input.userFiles);
  const t1 = Date.now();

  const cells = g.cells.length;
  const canDetail = cells <= DIAGRAM_LIMITS.maxDetailCells;
  let mode = input.mode === "auto" ? (cells <= DIAGRAM_LIMITS.autoDetailCells ? "detailed" : "overview") : input.mode;
  let reason: string | null = null;
  if (mode === "detailed" && !canDetail) {
    mode = "overview";
    reason = `This design has ${cells.toLocaleString("en")} cells. Drawing every gate is limited to ${DIAGRAM_LIMITS.maxDetailCells.toLocaleString("en")} so the page stays responsive; the overview groups them, and the cell table lists every one.`;
  } else if (input.mode === "auto" && mode === "overview")
    reason = `This design has ${cells.toLocaleString("en")} cells, so the overview is drawn first (gates grouped by register and source line). You can still draw every gate.`;

  onStage?.("layout");
  const model = mode === "detailed" ? detailedModel(g) : overviewModel(g, sourceMap);
  const placed = await placeDiagram(model, elk);
  const t2 = Date.now();
  onStage?.("drawing");
  const svg = drawDiagram(placed);
  const t3 = Date.now();
  return {
    ok: true,
    mode,
    reason,
    canDetail,
    svg,
    nodes: model.nodes.map((n) => n.info),
    cellNode: model.cellNode,
    sourceMap,
    stats: { cells, nodes: model.nodes.length, edges: model.edges.length, mapMs: t1 - t0, layoutMs: t2 - t1, drawMs: t3 - t2 },
  };
}
