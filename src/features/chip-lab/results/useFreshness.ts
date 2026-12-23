"use client";

import { useEffect, useState } from "react";
import type { ProjectView } from "../workspace/project-build";
import type { RunListRow } from "../workspace/run-history";
import type { SimulatorAdapter } from "../sim-studio/sim-types";
import { compareRuns, type Freshness } from "./freshness";

const NONE: ReadonlyMap<string, Freshness> = new Map();

/**
 * How each stored run stands against the project now. Empty while it is being worked out for the first time; a run that
 * isn't in the map has not been compared, which is not the same as current.
 */
export function useFreshness(runs: RunListRow[] | null, project: ProjectView | null, revision: number, engine: SimulatorAdapter): ReadonlyMap<string, Freshness> {
  const [map, setMap] = useState<ReadonlyMap<string, Freshness>>(NONE);
  const { files, config, rowTop, language } = project ?? {};
  useEffect(() => {
    if (!runs || !files || !config) return;
    let cancelled = false;
    void compareRuns(runs, { project: { files, config, rowTop, language } as ProjectView, revision, engine }).then((m) => !cancelled && setMap(m));
    return () => {
      cancelled = true;
    };
  }, [runs, files, config, rowTop, language, revision, engine]);
  return map;
}
