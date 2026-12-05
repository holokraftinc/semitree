import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { contentLinksFor } from "@/lib/learn/labContent";
import { EngineSandbox } from "./EngineSandbox";

export const metadata: Metadata = {
  title: "3D engine sandbox",
  robots: { index: false, follow: false },
};

/** Phase 1 sandbox for the 3D engine. Hidden unless the lab switch is on. */
export default function EngineSandboxPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">3D engine sandbox</h1>
      <EngineSandbox links={contentLinksFor()} />
    </div>
  );
}
