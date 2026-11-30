"use client";

import { createContext, useContext } from "react";
import type { Architecture } from "./journey";

export type ExplainMode = "beginner" | "engineering";

export interface ChipExplorerContextValue {
  journey: number;
  architecture: Architecture;
  busy: boolean;
  goTo(n: number): void;
  setArchitecture(a: Architecture): void;
  setGate(on: boolean): void;
  mode: ExplainMode;
  setMode(m: ExplainMode): void;
  guideOpen: boolean;
  setGuideOpen(open: boolean): void;
}

export const ChipExplorerContext = createContext<ChipExplorerContextValue | null>(null);

export function useChipExplorer(): ChipExplorerContextValue {
  const v = useContext(ChipExplorerContext);
  if (!v) throw new Error("useChipExplorer must be used inside <ChipExplorer>.");
  return v;
}
