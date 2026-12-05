"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import type { ChipExploration } from "@/components/lab/chip/persistence";
import type { SavedMeta } from "@/components/lab/chip/accountPersistence";

const loading = () => (
  <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center text-sm text-muted-foreground" role="status">
    Loading Inside a Chip…
  </div>
);

// three.js only loads on this route, in the browser.
const ChipExplorer = dynamic(() => import("@/components/lab/chip/ChipExplorer").then((m) => m.ChipExplorer), { ssr: false, loading });

type Start = { exploration?: ChipExploration; note?: string; saved?: SavedMeta } | null;

/**
 * With accounts on, ?saved=<id> opens one of your saved explorations and
 * ?share=<slug> opens a shared one (no sign-in needed). Both are fetched
 * before the explorer starts, so it opens straight at that view.
 */
export function ChipExplorerLoader({ guideOnStart = false }: { guideOnStart?: boolean } = {}) {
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
      const [m, restore] = await Promise.all([import("@/components/lab/chip/accountPersistence"), import("@/components/lab/chip/restore")]);
      if (saved && status === "signed-out") {
        if (live) setStart({ note: "Sign in to open your saved exploration." });
        return;
      }
      const r = share ? await m.openShared(db, share) : await m.openSaved(db, saved!);
      if (!live) return;
      if (!r.ok) {
        setStart({ note: r.error });
        return;
      }
      // Check the saved view against today's models, migrate it if a model changed, and say what differs.
      const c = restore.checkCompatibility(r.exploration);
      const opened = share ? `Shared exploration: "${r.title}"${r.author ? ` by ${r.author}` : ""}.` : `Opened "${r.title}".`;
      if (!c.exploration) {
        setStart({ note: c.warnings.join(" ") });
        return;
      }
      setStart({ exploration: c.exploration, saved: r.saved, note: [opened, ...c.warnings].join(" ") });
    })();
    return () => {
      live = false;
    };
  }, [status, db]);

  if (start === undefined) return loading();
  // Remount when an exploration arrives later (e.g. after signing in from the header).
  return <ChipExplorer key={start?.exploration ? "opened" : "default"} start={start?.exploration} startNote={start?.note} startSaved={start?.saved} guideOnStart={guideOnStart} />;
}
