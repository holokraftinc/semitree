"use client";

import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { Engine, EngineApi, RuntimeState } from "./engine";
import { getModel } from "./models/registry";
import type { ExplorerState } from "./state/explorerStore";
import type { ModelDefinition } from "./types";

const EngineContext = createContext<Engine | null>(null);

export const EngineProvider = EngineContext.Provider;

export function useEngine(): Engine {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error("useEngine must be used inside <EngineViewport> or <EngineProvider>.");
  return engine;
}

/** Select from the explorer store (re-renders only when the selected value changes). */
export function useExplorer<T>(selector: (s: ExplorerState) => T): T {
  return useStore(useEngine().store, selector);
}

export function useEngineRuntime<T>(selector: (s: RuntimeState) => T): T {
  return useStore(useEngine().runtime, selector);
}

export function useEngineApi(): EngineApi {
  return useEngine().api;
}

/** Definition of the currently loaded (or loading) model. */
export function useModelDefinition(): ModelDefinition | undefined {
  const id = useExplorer((s) => s.model.id);
  return id ? getModel(id)?.definition : undefined;
}
