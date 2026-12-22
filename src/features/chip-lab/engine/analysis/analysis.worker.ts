/// <reference lib="webworker" />
/**
 * Dedicated Web Worker for the RTL analysis. Like synthesis, it runs in the learner's browser on files in memory, and
 * can fetch nothing but the pinned, checksum-verified engine files. Stop and timeouts terminate it.
 */
import { createYosysRuntime } from "../../synthesis/yosys-runtime";
import { analyseWith } from "./analysis-core";
import type { AnalysisWorkerRequest, AnalysisWorkerResponse } from "./analysis-types";

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: AnalysisWorkerResponse) => self.postMessage(msg);
const runtime = createYosysRuntime(self);

self.onmessage = async (event: MessageEvent<AnalysisWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "analyse") return;
  const { id, request, baseUrl } = msg;
  try {
    post({ type: "progress", id, phase: "loading" });
    const { run } = await runtime.get(baseUrl, (load) => post({ type: "progress", id, phase: "loading", load }));
    post({ type: "progress", id, phase: "analysing" });
    post({ type: "result", id, result: await analyseWith(run, request) });
  } catch (e) {
    runtime.reset();
    post({
      type: "result",
      id,
      result: { outcome: "crashed", findings: [], notListed: 0, unusedChecked: false, message: "The analysis engine couldn't be loaded or stopped unexpectedly. Nothing was analysed.", log: e instanceof Error ? `${e.name}: ${e.message}` : String(e), durationMs: 0 },
    });
  }
};
