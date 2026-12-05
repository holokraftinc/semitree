"use client";

import { useEffect, useState } from "react";
import { createEngine, EngineViewport, getModel, type Engine } from "@/three";
import { useLabTheme } from "@/components/lab/useLabTheme";

/** Ids of a component's parents, nearest first. */
export function ancestorsOf(modelId: string, id: string): string[] {
  const comps = getModel(modelId)?.components;
  const out: string[] = [];
  let p = comps?.get(id)?.parentId;
  while (p && comps && !out.includes(p)) {
    out.push(p);
    p = comps.get(p)?.parentId;
  }
  return out;
}

/**
 * A small 3D viewport for a quiz question: the visitor answers by clicking a
 * part of the model. Loaded only on demand (three.js stays off other pages).
 */
export default function ModelPick({
  modelId,
  level,
  disabled,
  onPick,
}: {
  modelId: string;
  level?: string;
  disabled?: boolean;
  onPick(id: string, label: string, ancestors: string[]): void;
}) {
  const [engine] = useState<Engine>(() => createEngine());
  useEffect(
    () =>
      engine.events.on("onComponentSelected", ({ component }) => {
        if (!disabled) onPick(component.id, component.name, ancestorsOf(modelId, component.id));
      }),
    [engine, modelId, onPick, disabled],
  );
  const labTheme = useLabTheme();
  return (
    <div className="h-72 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 sm:h-80" data-testid="model-pick">
      <EngineViewport
        engine={engine}
        theme={labTheme}
        modelId={modelId}
        debug
        className="relative h-full w-full"
        onModelLoaded={() => {
          if (level) engine.api.setLevel(level);
        }}
      />
    </div>
  );
}
