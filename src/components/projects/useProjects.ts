"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { pullProjects, pushProject, removeProject } from "@/lib/supabase/projects";
import { PROJECT_EVENT, PROJECT_STORE_KEY, emptyStore, mergeStores, parseStore, type ProjectStore } from "@/lib/projects/progress";

function readLocal(): ProjectStore {
  try {
    return parseStore(window.localStorage.getItem(PROJECT_STORE_KEY));
  } catch {
    return emptyStore();
  }
}

export interface ProjectsApi {
  /** null until the browser's copy has been read. */
  store: ProjectStore | null;
  /** Apply a change. The browser keeps it at once; a signed-in learner's account follows. */
  change(next: (s: ProjectStore) => ProjectStore): void;
  signedIn: boolean;
  /** "saved to your account", "this browser only", or a problem. */
  sync: "local" | "syncing" | "synced" | "error";
}

/**
 * The learner's project copies. Local first: every change is written to this
 * browser straight away. For a signed-in learner the account's copies are
 * merged in (newer copy wins) and each copy changed while signed in is sent to
 * the account. Earlier browser-only copies wait for the import prompt.
 */
export function useProjects(): ProjectsApi {
  const { db, status } = useAuth();
  const [store, setStore] = useState<ProjectStore | null>(null);
  const [sync, setSync] = useState<ProjectsApi["sync"]>("local");
  const ref = useRef<ProjectStore | null>(null);
  const timers = useRef(new Map<string, number>());
  const signedIn = status === "signed-in" && !!db;

  const commit = useCallback((s: ProjectStore) => {
    ref.current = s;
    setStore(s);
    try {
      window.localStorage.setItem(PROJECT_STORE_KEY, JSON.stringify(s));
    } catch {
      /* storage full or blocked: the change stays in memory for this visit */
    }
    window.dispatchEvent(new CustomEvent(PROJECT_EVENT));
  }, []);

  useEffect(() => {
    commit(readLocal());
    const onStorage = (e: StorageEvent) => {
      if (e.key === PROJECT_STORE_KEY) {
        ref.current = readLocal();
        setStore(ref.current);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit]);

  // On sign-in: bring the account's copies in, then send up anything newer here.
  useEffect(() => {
    if (!signedIn || !db) {
      setSync("local");
      return;
    }
    let live = true;
    setSync("syncing");
    void (async () => {
      const remote = await pullProjects(db);
      if (!live) return;
      if (remote.error) return setSync("error");
      const local = ref.current ?? readLocal();
      const merged = mergeStores(local, { version: 1, copies: remote.copies });
      commit(merged);
      // Copies made (or changed) in this browser before signing in are not sent automatically (decision of
      // 2026-12-13): the import prompt offers them and sends only what the user confirms. Edits made while
      // signed in are still saved to the account as they happen (see change()).
      // Switched off:
      // let ok = true;
      // for (const c of merged.copies) if ((byId.get(c.copyId) ?? "") < c.updatedAt) ok = (await pushProject(db, c)) && ok;
      const byId = new Map(remote.copies.map((c) => [c.copyId, c.updatedAt]));
      const waiting = merged.copies.some((c) => (byId.get(c.copyId) ?? "") < c.updatedAt);
      // "local" while some copy is only in this browser, so the page doesn't claim it is saved to the account.
      if (live) setSync(waiting ? "local" : "synced");
    })();
    return () => {
      live = false;
    };
  }, [signedIn, db, commit]);

  const change = useCallback(
    (next: (s: ProjectStore) => ProjectStore) => {
      const prev = ref.current ?? emptyStore();
      const s = next(prev);
      if (s === prev) return;
      commit(s);
      if (!signedIn || !db) return;
      const before = new Map(prev.copies.map((c) => [c.copyId, c]));
      for (const c of s.copies) {
        if (before.get(c.copyId) === c) continue;
        window.clearTimeout(timers.current.get(c.copyId));
        setSync("syncing");
        timers.current.set(
          c.copyId,
          window.setTimeout(() => void pushProject(db, c).then((ok) => setSync(ok ? "synced" : "error")), 800),
        );
      }
      const after = new Set(s.copies.map((c) => c.copyId));
      for (const id of before.keys()) if (!after.has(id)) void removeProject(db, id).then((ok) => setSync(ok ? "synced" : "error"));
    },
    [db, signedIn, commit],
  );

  return useMemo(() => ({ store, change, signedIn, sync }), [store, change, signedIn, sync]);
}
