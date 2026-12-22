"use client";

/** The analysis as the workspace uses it: started by a button, one at a time, stopped when the page is left. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CompileRequest } from "../compiler/compiler-types";
import type { AnalysisService } from "./analysis/analysis-service";
import type { AnalysisResult } from "./analysis/analysis-types";

export interface AnalysisRun {
  result: AnalysisResult;
  /** The job the findings are about, to tell when the code has moved on. */
  request: CompileRequest;
  at: Date;
}

export function useAnalysis() {
  const service = useRef<AnalysisService | null>(null);
  const gone = useRef(false);
  const busy = useRef(false);
  const [run, setRun] = useState<AnalysisRun | null>(null);
  const [phase, setPhase] = useState<string | null>(null);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      service.current?.cancel();
    };
  }, []);

  const start = useCallback(async (request: CompileRequest) => {
    if (busy.current || !request.top) return;
    busy.current = true;
    const at = new Date();
    setPhase("Loading the analysis…");
    try {
      service.current ??= new (await import("./analysis/analysis-service")).AnalysisService();
      const { files, headers, includeDirs, defines, parameters, generation, top } = request;
      const result = await service.current.analyse({ files, headers, includeDirs, defines, parameters, generation, top }, (p) => !gone.current && setPhase(p === "loading" ? "Loading the analysis (about 16 MB the first time)…" : "Analysing the design…"));
      if (!gone.current) setRun({ result, request, at });
    } finally {
      busy.current = false;
      if (!gone.current) setPhase(null);
    }
  }, []);

  const stop = useCallback(() => service.current?.cancel(), []);
  return { run, phase, start, stop };
}
