"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { getSemiLesson } from "@/lib/knowledge/semi-lessons";
import { recordRecent } from "@/lib/continue-learning";

/**
 * Records the current lesson page to local history so the homepage
 * can offer "Continue where you left off". Mounted once in the root layout;
 * no per-page wiring. Login-free (localStorage only).
 */
export function ContinueLearningTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);

    // Semiconductor lessons: /semiconductors/learn/<slug>
    if (parts.length === 3 && parts[0] === "semiconductors" && parts[1] === "learn") {
      const sl = getSemiLesson(parts[2]);
      if (sl) {
        recordRecent({
          type: "lesson",
          slug: parts[2],
          title: sl.title,
          href: `/semiconductors/learn/${parts[2]}`,
        });
      }
      return;
    }

    // Microfluidics tool/lesson/concept pages were removed on 2026-12-13; only semiconductor lessons are tracked.
  }, [pathname]);

  return null;
}
