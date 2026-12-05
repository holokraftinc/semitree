"use client";

import dynamic from "next/dynamic";

// Each lab loads only in the browser, and only on its own route (three.js stays off other pages).
const loading = () => (
  <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center bg-background text-sm text-muted-foreground" role="status">
    Loading the lab…
  </div>
);

export const TransistorExplorerLoader = dynamic(() => import("@/components/lab/electronics/TransistorExplorer").then((m) => m.TransistorExplorer), { ssr: false, loading });
export const SwitchingSimulatorLoader = dynamic(() => import("@/components/lab/electronics/SwitchingSimulator").then((m) => m.SwitchingSimulator), { ssr: false, loading });
export const LogicGateLabLoader = dynamic(() => import("@/components/lab/electronics/LogicGateLab").then((m) => m.LogicGateLab), { ssr: false, loading });
export const CircuitBuilderLoader = dynamic(() => import("@/components/lab/electronics/CircuitBuilder").then((m) => m.CircuitBuilder), { ssr: false, loading });
export const CpuExplorerLoader = dynamic(() => import("@/components/lab/electronics/CpuExplorer").then((m) => m.CpuExplorer), { ssr: false, loading });
