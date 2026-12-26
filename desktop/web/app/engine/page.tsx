"use client";

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { engineWorker, type EngineKind } from "@/features/chip-lab/platform/engines";
import { decodeFrame, encodeFrame } from "../../lib/frame";

/**
 * The page of an engine's own process, in a window that is never shown. It holds one worker, and passes its messages on.
 * Nothing else runs here: it knows no project, and the app lets it call nothing but these three commands.
 */
export default function EnginePage() {
  useEffect(() => {
    const kind = new URLSearchParams(location.search).get("kind") as EngineKind;
    if (!(kind in engineWorker)) return;
    const failed = (message: string) => void invoke("engine_failed", { message }).catch(() => {});
    let worker: Worker;
    try {
      worker = engineWorker[kind]();
    } catch (e) {
      return failed(String(e));
    }
    // One after the other, so that they arrive in order.
    let line: Promise<unknown> = Promise.resolve();
    worker.onmessage = (e) => void (line = line.then(() => invoke("engine_reply", encodeFrame(e.data))).catch((x) => failed(String(x))));
    worker.onerror = (e) => {
      e.preventDefault();
      failed(e.message || "Worker error");
    };
    const toEngine = new Channel<ArrayBuffer>();
    toEngine.onmessage = (m) => worker.postMessage(decodeFrame(m));
    void invoke("engine_ready", { toEngine }).catch((x) => failed(String(x)));
    return () => worker.terminate();
  }, []);
  return null;
}
