"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { takePending } from "@/lib/auth/pending";
import { currentPath } from "@/lib/auth/routes";
import type { User } from "@supabase/supabase-js";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import type { ProfileRow } from "@/lib/auth/profile";

export interface RequireAuthOptions {
  payload?: unknown;
  /** Why an account is needed, shown in the dialog. */
  reason?: string;
  /** A way to go on without an account, offered in the dialog (e.g. "Save in this browser only"). */
  alternative?: { label: string; run: () => void };
}

export type AuthStatus = "disabled" | "loading" | "signed-out" | "signed-in";

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  profile: ProfileRow | null;
  db: SemitreeSupabase | null;
  /** Reload the profile after an edit. */
  refreshProfile(): Promise<ProfileRow | null>;
  signOut(scope?: "local" | "global"): Promise<void>;
  /**
   * Gate a protected action. Returns true when the user is signed in, so the
   * caller goes ahead. Otherwise remembers the action (to run after sign-in on
   * this page) and opens the sign-in dialog, and returns false. With accounts
   * switched off it returns false without a dialog.
   */
  requireAuth(action: string, opts?: RequireAuthOptions): boolean;
  /** A short message at the bottom of the screen, e.g. "Saved to your account." */
  notify(message: string): void;
}

export const disabled: AuthContextValue = {
  status: "disabled",
  user: null,
  profile: null,
  db: null,
  refreshProfile: async () => null,
  signOut: async () => {},
  requireAuth: () => false,
  notify: () => {},
};

/** True once somebody signed out themselves: then a page doesn't keep what was open (see RequireAccount). */
export const signedOutOnPurpose = { current: false };

export const AuthContext = createContext<AuthContextValue>(disabled);
export const useAuth = () => useContext(AuthContext);


/**
 * Run a protected action that a visitor started before signing in, once they
 * are signed in (and onboarded) and back on the same page. Runs at most once.
 */
export function usePendingAction(action: string, run: (payload: unknown) => void | Promise<void>) {
  const { status, profile } = useAuth();
  // Also re-check after a client-side navigation (the hook may live in a component that stays mounted).
  const pathname = usePathname();
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (status !== "signed-in" || !profile?.onboarding_completed) return;
    const p = takePending(action, currentPath());
    if (p) void runRef.current(p.payload);
  }, [status, profile?.onboarding_completed, action, pathname]);
}

