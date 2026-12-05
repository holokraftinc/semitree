"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { useStore } from "zustand";
import type { Engine } from "../engine";
import { attachRenderer } from "../loaders";
import { QUALITY_DPR, type QualityTier } from "../utils/webgl";

/**
 * RendererManager: the WebGL canvas and renderer policy.
 *  - On-demand frame loop (renders only when something changes).
 *  - Adaptive resolution from measured frame times.
 *  - Soft shadows except on the low tier.
 *  - Local clipping (cutaway), ACES tone mapping, sRGB output.
 *  - WebGL context-loss handling.
 */
export function RendererManager({ engine, children }: { engine: Engine; children: ReactNode }) {
  const quality = useStore(engine.runtime, (s) => s.quality);
  const dpr = useStore(engine.runtime, (s) => s.dpr);
  const [minDpr, maxDpr] = QUALITY_DPR[quality];
  const initialDpr = typeof window === "undefined" ? 1 : Math.min(maxDpr, Math.max(minDpr, window.devicePixelRatio || 1));

  useEffect(() => {
    engine.runtime.setState({ dpr: initialDpr });
  }, [engine, initialDpr]);

  return (
    <Canvas
      className="semitree-engine-canvas"
      frameloop="demand"
      shadows={quality === "low" ? false : "soft"}
      dpr={dpr || initialDpr}
      gl={{
        antialias: quality !== "low",
        powerPreference: "high-performance",
        alpha: false,
        stencil: false,
        // Thumbnails render a frame and copy it straight away (engine.api.captureImage), so the buffer needn't be kept.
        preserveDrawingBuffer: false,
      }}
      onCreated={({ gl, invalidate }) => {
        gl.localClippingEnabled = true;
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
        gl.outputColorSpace = THREE.SRGBColorSpace;
        engine.internal.gl = gl;
        // Lets GLB files with KTX2 textures pick a GPU format this device supports.
        attachRenderer(gl);
        engine.internal.invalidate = invalidate;
        engine.runtime.setState({ webgl: "ok" });
      }}
      style={{ touchAction: "none" }}
    >
      <ContextLossGuard engine={engine} />
      <RenderNow engine={engine} />
      <AdaptiveResolution engine={engine} min={minDpr} max={maxDpr} />
      {children}
    </Canvas>
  );
}

/** Lets the engine render a frame on demand (for captureImage). */
function RenderNow({ engine }: { engine: Engine }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    engine.internal.renderNow = () => gl.render(scene, camera);
    return () => {
      engine.internal.renderNow = null;
    };
  }, [engine, gl, scene, camera]);
  return null;
}

function ContextLossGuard({ engine }: { engine: Engine }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const lost = (e: Event) => {
      e.preventDefault();
      const losses = engine.runtime.getState().contextLosses + 1;
      engine.runtime.setState({ contextLosses: losses, webgl: losses >= 2 ? "unavailable" : "lost" });
    };
    const restored = () => {
      if (engine.runtime.getState().webgl !== "unavailable") engine.runtime.setState({ webgl: "ok" });
      engine.internal.invalidate();
    };
    el.addEventListener("webglcontextlost", lost);
    el.addEventListener("webglcontextrestored", restored);
    return () => {
      el.removeEventListener("webglcontextlost", lost);
      el.removeEventListener("webglcontextrestored", restored);
      if (engine.internal.gl === gl) engine.internal.gl = null;
    };
  }, [gl, engine]);
  return null;
}

/**
 * Adaptive resolution. With an on-demand loop, idle gaps are not slow frames,
 * so only consecutive frames (< 250 ms apart) count. Below ~32 fps the pixel
 * ratio steps down; with headroom (> 55 fps) it steps back up.
 */
function AdaptiveResolution({ engine, min, max }: { engine: Engine; min: number; max: number }) {
  const samples = useRef<number[]>([]);
  const cooldown = useRef(0);
  useFrame((_, delta) => {
    if (delta <= 0 || delta > 0.25) return;
    samples.current.push(delta);
    if (samples.current.length < 45) return;
    const avg = samples.current.reduce((a, b) => a + b, 0) / samples.current.length;
    samples.current = [];
    if (cooldown.current > 0) {
      cooldown.current--;
      return;
    }
    const fps = 1 / avg;
    const { dpr, quality } = engine.runtime.getState();
    if (fps < 32) {
      if (dpr > min + 0.01) {
        engine.runtime.setState({ dpr: Math.max(min, +(dpr - 0.25).toFixed(2)) });
      } else if (quality !== "low") {
        const next: QualityTier = quality === "high" ? "medium" : "low";
        engine.runtime.setState({ quality: next });
      }
      cooldown.current = 2;
    } else if (fps > 55 && dpr < max - 0.01) {
      engine.runtime.setState({ dpr: Math.min(max, +(dpr + 0.25).toFixed(2)) });
      cooldown.current = 4;
    }
  });
  return null;
}
