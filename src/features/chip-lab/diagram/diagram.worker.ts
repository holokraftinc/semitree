/// <reference lib="webworker" />
/**
 * Dedicated Web Worker for the Chip Lab gate diagram: source map, ELK layout and SVG markup all run here, so a large
 * netlist never blocks the editor. The page inserts the returned SVG in small chunks.
 *
 * ELK (elkjs, EPL-2.0) is bundled into this worker only; the editor page doesn't load it until the diagram is
 * opened. The bundled build runs ELK synchronously inside this worker (no nested worker).
 */
import ELK from "elkjs/lib/elk.bundled.js";
import { buildDiagram } from "./diagram-build";
import type { DiagramWorkerRequest, DiagramWorkerResponse } from "./diagram-types";

declare const self: DedicatedWorkerGlobalScope;

const elk = new ELK();
const post = (m: DiagramWorkerResponse) => self.postMessage(m);

self.onmessage = async (e: MessageEvent<DiagramWorkerRequest>) => {
  const msg = e.data;
  if (msg?.type !== "build") return;
  try {
    const result = await buildDiagram(msg.input, elk, (stage) => post({ type: "progress", id: msg.id, stage }));
    post({ type: "result", id: msg.id, result });
  } catch (err) {
    post({ type: "result", id: msg.id, result: { ok: false, message: `The diagram couldn't be drawn (${err instanceof Error ? err.message : String(err)}).` } });
  }
};
