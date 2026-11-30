"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";

export { useAuth, usePendingAction, type AuthStatus, type AuthContextValue } from "./context";

/**
 * Accounts for the whole site: session, sign-in dialog, quiz recorder and
 * progress sync (see AccountsProvider and docs/ACCOUNTS.md).
 *
 * The switch is read straight from the build-time variable so the bundler can
 * drop the Supabase code entirely when accounts are off: then this renders
 * only its children, `useAuth().status` is "disabled", and every page works as
 * a guest without loading any Supabase JavaScript. (ACCOUNTS_ENABLED in
 * features.ts also needs the URL and key; AccountsProvider falls back to
 * signed-out when they are missing.)
 */
const Accounts =
  process.env.NEXT_PUBLIC_ACCOUNTS_ENABLED === "true" && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ? dynamic(() => import("./AccountsProvider").then((m) => m.AccountsProvider))
    : null;

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!Accounts) return <>{children}</>;
  return <Accounts>{children}</Accounts>;
}
