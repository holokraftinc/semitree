"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import type { ChipExploration } from "@/components/lab/chip/persistence";

const loading = () => (
  <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center text-sm text-slate-400" role="status">
    Loading the chip explorer…
  </div>
);

// three.js only loads on this route, in the browser.
const ChipExplorer = dynamic(() => import("@/components/lab/chip/ChipExplorer").then((m) => m.ChipExplorer), { ssr: false, loading });

type Start = { exploration?: ChipExploration; note?: string } | null;

/**
 * With accounts on, ?saved=<id> opens one of your saved explorations and
 * ?share=<slug> opens a shared one (no sign-in needed). Both are fetched
 * before the explorer starts, so it opens straight at that view.
 */
export function ChipExplorerLoader() {
  const { status, db } = useAuth();
  const [start, setStart] = useState<Start | undefined>(undefined);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const saved = q.get("saved");
    const share = q.get("share");
    if (status === "disabled" || (!saved && !share)) {
      setStart(null);
      return;
    }
    if (status === "loading" || !db) return;
    let live = true;
    void (async () => {
      const m = await import("@/components/lab/chip/accountPersistence");
      if (saved && status === "signed-out") {
        if (live) setStart({ note: "Sign in to open your saved exploration." });
        return;
      }
      const r = share ? await m.openShared(db, share) : await m.openSaved(db, saved!);
      if (!live) return;
      setStart(
        r.ok
          ? { exploration: r.exploration, note: share ? `Shared exploration: "${r.title}"${r.author ? ` by ${r.author}` : ""}.` : `Opened "${r.title}".` }
          : { note: r.error },
      );
    })();
    return () => {
      live = false;
    };
  }, [status, db]);

  if (start === undefined) return loading();
  // Remount when an exploration arrives later (e.g. after signing in from the header).
  return <ChipExplorer key={start?.exploration ? "opened" : "default"} start={start?.exploration} startNote={start?.note} />;
}
