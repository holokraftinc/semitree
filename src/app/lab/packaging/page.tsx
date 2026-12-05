import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { PackagingExplorerLoader } from "./Loader";

export const metadata: Metadata = pageMeta({
  title: "Chip packaging lab",
  description: "Open a flip-chip BGA and a 2.5D processor package in 3D and see the lid, die, bumps, underfill, interposer, substrate and solder balls.",
  path: "/lab/packaging/",
});

/** Packaging lab, built on the existing package models. Hidden unless the lab switch is on. */
export default function PackagingLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Chip packaging lab</h1>
      <PackagingExplorerLoader />
    </div>
  );
}
