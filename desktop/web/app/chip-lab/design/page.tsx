"use client";

import dynamic from "next/dynamic";

const Design = dynamic(() => import("@/components/chip-lab/ChipLabDesign").then((m) => m.ChipLabDesign), {
  ssr: false,
  loading: () => <p className="p-6 text-sm text-muted-foreground">Opening the project…</p>,
});

/** The website's RTL Studio and Simulation Studio, on a project from this Mac. */
export default function Page() {
  return <Design />;
}
