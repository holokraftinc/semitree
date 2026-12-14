"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { isSessionGone, sessionHealth, shouldRevalidate, TICK_MS } from "@/lib/chip-lab/session";

/**
 * Watches the signed-in session while Chip Lab is open (rules in src/lib/chip-lab/session.ts):
 *  - refreshes the access token when it is about to run out (or already has, e.g. after the laptop slept);
 *  - when the tab comes back into view, asks the auth server whether the session is still valid, at most every
 *    few minutes, so a session ended elsewhere is noticed before the user loses an edit;
 *  - reports `expired` when the session can't be refreshed or was ended. The guard then signs out locally and
 *    sends the user to sign in again, returning to the same page.
 * A network error is not treated as expiry: the check runs again on the next tick.
 */
export function useChipLabSession(): { expired: boolean; verified: boolean } {
  const { db, status } = useAuth();
  const [expired, setExpired] = useState(false);
  // True once the auth server has confirmed the session (not just the copy kept in this browser).
  const [verified, setVerified] = useState(false);
  const lastCheck = useRef<number | null>(null);

  useEffect(() => {
    if (!db || status !== "signed-in") return;
    let live = true;
    let running = false;
    const check = async (force = false) => {
      if (running) return;
      running = true;
      try {
        const { data } = await db.auth.getSession();
        const health = sessionHealth(data.session?.expires_at, Date.now());
        if (health === "none") return; // already signed out: the auth state change handles it
        if (health !== "ok") {
          const { error } = await db.auth.refreshSession();
          if (error && isSessionGone(error)) {
            if (live) setExpired(true);
            return;
          }
        }
        if (force || shouldRevalidate(lastCheck.current, Date.now())) {
          lastCheck.current = Date.now();
          const { error } = await db.auth.getUser();
          if (error && isSessionGone(error) && live) setExpired(true);
          else if (!error && live) setVerified(true);
        }
      } finally {
        running = false;
      }
    };
    void check(true);
    const onReturn = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    const timer = window.setInterval(() => void check(), TICK_MS);
    return () => {
      live = false;
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.clearInterval(timer);
    };
  }, [db, status]);

  useEffect(() => {
    if (status === "signed-out") {
      setExpired(false);
      setVerified(false);
    }
  }, [status]);

  return { expired, verified };
}
