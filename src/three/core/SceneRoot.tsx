"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import { completePendingImport, effectiveParams, type Engine } from "../engine";
import { stableStringify } from "./ModelManager";
import { cutOutlines, loopsToSegments } from "../effects/CutawayEffect";
import { ElectronFlowEffect } from "../effects/ElectronFlowEffect";
import { FieldEffect, FlowEffect, type DisplacementFn } from "../effects/FlowEffect";
import { effectKey, type ModelParams } from "../types";
import { getModel } from "../models/registry";
import { LabelSystem } from "../systems/LabelSystem";
import { MeasurementSystem } from "../systems/MeasurementSystem";
import { disposeUnattached } from "./SceneManager";

/**
 * SceneRoot mounts the model for the current store model id: loads it through
 * ModelManager, attaches it to SceneManager, applies explorer state every time
 * it changes (and every frame while an animation runs), and hosts effects,
 * labels, measurements and the cutaway outline.
 */
export function SceneRoot({ engine, onBounds }: { engine: Engine; onBounds: (b: THREE.Box3) => void }) {
  const modelId = useStore(engine.store, (s) => s.model.id);
  const status = useStore(engine.store, (s) => s.model.status);
  const electronFlow = useStore(engine.store, (s) => s.animation.electronFlow);
  const levelId = useStore(engine.store, (s) => s.model.levelId);
  const displace = useMemo<DisplacementFn>(() => (id, out) => engine.scene.componentDisplacement(id, out), [engine]);
  const invalidate = useThree((s) => s.invalidate);
  const [attached, setAttached] = useState<Attached | null>(null);
  const attachedId = attached?.id ?? null;
  const dirty = useRef(true);
  // Build parameters of the current model, as a stable string so a new object with equal values changes nothing.
  const paramsKey = useStore(engine.runtime, (r) => (modelId ? stableStringify(effectiveParams(getModel(modelId)?.definition, r.modelParams[modelId])) : "{}"));
  const gen = useRef(0);

  // Load / switch models.
  useEffect(() => {
    if (!modelId || status !== "loading") return;
    const entry = getModel(modelId);
    if (!entry) return;
    const def = entry.definition;
    let cancelled = false;
    engine.scene.detach();
    setAttached(null);
    const params = paramsOf(engine, def.id);
    engine.models
      .instantiate(
        def,
        (p) => {
          if (!cancelled) engine.store.getState().setModelProgress(p.progress);
        },
        params,
      )
      .then((res) => {
        if (cancelled) {
          disposeUnattached(res.root);
          engine.models.release(def, params);
          return;
        }
        engine.scene.attach(res.root, def, entry.components);
        if (engine.scene.missing.length) {
          console.warn(`[semitree/three] ${def.id}: components missing from the model file`, engine.scene.missing);
        }
        engine.internal.explosion.set(engine.store.getState().animation.explosion, true);
        engine.internal.layerExplosion.set(engine.store.getState().animation.layerExplosion, true);
        dirty.current = true;
        engine.store.getState().setModelLoaded();
        engine.runtime.setState({ lastLoadMs: res.durationMs });
        onBounds(engine.scene.restBounds.clone());
        setAttached({ id: def.id, root: res.root, params, gen: ++gen.current });
        // Start from the model's default camera, then let a pending import override it.
        engine.internal.camera?.reset(false);
        completePendingImport(engine);
        engine.events.emit("onModelLoaded", { model: def, durationMs: res.durationMs, source: res.source, fromCache: res.fromCache });
        invalidate();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        engine.store.getState().setModelError(message);
        engine.events.emit("onModelError", { modelId: def.id, error: message });
        const resolve = engine.internal.pendingImportResolve;
        engine.internal.pendingImport = null;
        engine.internal.pendingImportResolve = null;
        resolve?.({ ok: false, error: message });
      });
    return () => {
      cancelled = true;
    };
    // paramsKey is read through paramsOf(); a change while loaded is handled by the rebuild below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId, status, engine, invalidate, onBounds]);

  // Parametric models: rebuild in place when the parameters change. The
  // camera, level, selection, layers and explosion stay as they are.
  useEffect(() => {
    if (!attached || attached.id !== modelId || status !== "loaded") return;
    if (stableStringify(attached.params ?? {}) === paramsKey) return;
    const entry = getModel(attached.id);
    if (!entry) return;
    const def = entry.definition;
    const params = paramsOf(engine, def.id);
    let cancelled = false;
    engine.models
      .instantiate(def, undefined, params)
      .then((res) => {
        if (cancelled || engine.scene.current !== attached.root) {
          disposeUnattached(res.root);
          engine.models.release(def, params);
          return;
        }
        engine.scene.attach(res.root, def, entry.components);
        engine.internal.explosion.set(engine.store.getState().animation.explosion, true);
        dirty.current = true;
        onBounds(engine.scene.restBounds.clone());
        setAttached({ id: def.id, root: res.root, params, gen: ++gen.current });
        engine.events.emit("onModelLoaded", { model: def, durationMs: res.durationMs, source: res.source, fromCache: res.fromCache });
        invalidate();
      })
      .catch((err: unknown) => console.warn(`[semitree/three] ${def.id}: rebuild failed`, err));
    return () => {
      cancelled = true;
    };
  }, [attached, modelId, status, paramsKey, engine, invalidate, onBounds]);

  // Release the model when this root unmounts or switches away. A cached model
  // can attach before React commits the switch, so only detach our own root.
  useEffect(() => {
    if (!attached) return;
    const def = getModel(attached.id)?.definition;
    return () => {
      if (engine.scene.current === attached.root) engine.scene.detach();
      if (def) engine.models.release(def, attached.params);
    };
  }, [attached, engine]);

  // Mark dirty on any store change; animate explosion towards its target.
  useEffect(
    () =>
      engine.store.subscribe((s, prev) => {
        dirty.current = true;
        if (s.animation.explosion !== prev.animation.explosion) {
          engine.internal.explosion.duration = s.animation.explosionDuration;
          engine.internal.explosion.set(s.animation.explosion);
        }
        if (s.animation.layerExplosion !== prev.animation.layerExplosion) {
          engine.internal.layerExplosion.duration = s.animation.explosionDuration;
          engine.internal.layerExplosion.set(s.animation.layerExplosion);
        }
        invalidate();
      }),
    [engine, invalidate],
  );

  useFrame((_, delta) => {
    if (!engine.scene.loaded) return;
    const anim = engine.internal.explosion;
    const layers = engine.internal.layerExplosion;
    const before = anim.value;
    const layersWereMoving = layers.animating;
    anim.tick(Math.min(delta, 0.1));
    layers.tick(Math.min(delta, 0.1));
    // Apply on the settling frame too: tick() reports "done" on the step that reaches the target.
    if (dirty.current || anim.value !== before || layersWereMoving) {
      engine.scene.apply(engine.store.getState(), anim.value, layers.current());
      dirty.current = false;
    }
    if (anim.animating || layers.animating) invalidate();
  });

  const def = attachedId ? getModel(attachedId)?.definition : undefined;
  const g = attached?.gen ?? 0;
  return (
    <>
      <primitive object={engine.scene.root} />
      {def && attachedId && (
        <>
          {def.effects?.map((fx, i) => {
            const key = effectKey(fx);
            const params = () => engine.runtime.getState().effectParams[key];
            if (fx.kind === "electron-flow") {
              return (
                <ElectronFlowEffect
                  key={`${def.id}-${g}-fx-${i}`}
                  spec={fx}
                  parent={engine.scene.components.get(fx.attachTo)?.node ?? null}
                  active={electronFlow}
                  isVisible={() => engine.scene.isComponentVisible(fx.attachTo)}
                  params={params}
                />
              );
            }
            const common = {
              parent: engine.scene.current,
              active: electronFlow,
              levelId,
              displace,
              isVisible: () => !fx.attachTo || engine.scene.isComponentVisible(fx.attachTo),
              params,
            };
            return fx.kind === "flow" ? (
              <FlowEffect key={`${def.id}-${g}-${fx.id}`} spec={fx} {...common} />
            ) : (
              <FieldEffect key={`${def.id}-${g}-${fx.id}`} spec={fx} {...common} />
            );
          })}
          <LabelSystem key={`labels-${g}`} engine={engine} />
          <MeasurementSystem key={`measure-${g}`} engine={engine} definition={def} />
          <CutawayOutline engine={engine} />
        </>
      )}
    </>
  );
}

function CutawayOutline({ engine }: { engine: Engine }) {
  const cut = useStore(engine.store, (s) => s.visualization.cutaway);
  const line = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const mat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.85, depthTest: false });
    const l = new THREE.LineSegments(geo, mat);
    l.renderOrder = 30;
    l.raycast = () => {};
    return l;
  }, []);
  useEffect(() => {
    if (!cut.enabled || engine.scene.restBounds.isEmpty()) {
      line.visible = false;
      return;
    }
    line.geometry.setFromPoints(loopsToSegments(cutOutlines(engine.scene.restBounds, cut)));
    line.visible = true;
  }, [cut, engine, line]);
  useEffect(
    () => () => {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    },
    [line],
  );
  return <primitive object={line} />;
}

interface Attached {
  id: string;
  root: THREE.Object3D;
  /** Build parameters the root was made with (null for a model without parameters). */
  params: ModelParams | null;
  /** Increments on every attach, so effects and labels remount on the new root. */
  gen: number;
}

function paramsOf(engine: Engine, id: string): ModelParams | null {
  const def = getModel(id)?.definition;
  const p = effectiveParams(def, engine.runtime.getState().modelParams[id]);
  return Object.keys(p).length ? p : null;
}
