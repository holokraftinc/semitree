"use client";

/**
 * The current viewer for the access policy: the auth context plus the administrator flag from
 * public.my_access_level() (checked by the database, so it cannot be faked by editing the page).
 * Also notices a session that ends while the page is open, so protected screens can stop and ask
 * the visitor to sign in again.
 */
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { viewerFrom } from "./access-guard";
import type { Viewer } from "./access-types";

export function useViewer(): Viewer {
  const { status, profile, db, user } = useAuth();
  const [isAdmin, setIsAdmin] = useState<boolean | undefined>(undefined);
  const wasSignedIn = useRef(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (status === "signed-in") {
      wasSignedIn.current = true;
      setExpired(false);
    } else if (status === "signed-out" && wasSignedIn.current) {
      setExpired(true);
    }
  }, [status]);

  useEffect(() => {
    let live = true;
    setIsAdmin(undefined);
    if (status !== "signed-in" || !db) return;
    void db.rpc("my_access_level").then(({ data }) => {
      if (live) setIsAdmin(data === "admin");
    });
    return () => {
      live = false;
    };
  }, [status, db, user?.id]);

  // While we do not yet know whether a signed-in user is an admin, they count as a student.
  return viewerFrom({ status, onboarded: profile?.onboarding_completed ?? undefined, isAdmin: !!isAdmin, expired });
}
