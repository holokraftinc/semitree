"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/context";
import { PageSpinner } from "@/components/auth/pages/shared";
import { Container } from "@/components/ui/Container";
import { track } from "@/lib/analytics";
import { ensureChipLabProfile } from "@/lib/chip-lab/designs";
import { isFirstVisit } from "@/lib/chip-lab/discovery";
import type { SignInReason } from "@/lib/chip-lab/session";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import type { Tables } from "@/lib/supabase/database.types";
import { useChipLabSession } from "./ChipLabSession";

export type ChipLabProfile = Tables<"chip_lab_profiles">;

const ChipLabProfileContext = createContext<ChipLabProfile | null>(null);
export const useChipLabProfile = () => useContext(ChipLabProfileContext);

/** Set just before signing out from Chip Lab, so the guard goes home instead of to the sign-in page. */
let leaving = false;
export function leaveChipLab(): void {
  leaving = true;
  setTimeout(() => (leaving = false), 5000);
}

/** useLayoutEffect in the browser; nothing on the server, where React would warn about it. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** This browser holds a session (perhaps an old one). The same test as public/security/chip-lab-member.js. */
const hasSessionCookie = () => /(^|;\s*)sb-[^=;]+-auth-token(\.\d+)?=/.test(document.cookie);

export function chipLabSignInUrl(next: string, reason: SignInReason = "required"): string {
  const url = withNext(ROUTES.chipLabSignIn, next);
  return reason === "required" ? url : `${url}${url.includes("?") ? "&" : "?"}reason=${reason}`;
}

/**
 * Every Chip Lab page is wrapped in this guard. It renders nothing of the workspace (editor, compiler, simulator,
 * synthesis, saved designs) until the user is signed in, has finished the site profile, and the database has
 * opened their Chip Lab profile. A signed-out visitor is sent to the Chip Lab sign-in page and comes back to the
 * page they asked for.
 *
 * With `signedOut` (the Chip Lab home page), a visitor who wasn't signed in sees that instead (the public
 * introduction) and is not redirected. A session that ends while the page is open still goes to sign-in. The same
 * introduction is rendered while the sign-in state is still unknown, so it is in the exported HTML that visitors and
 * search engines get; a browser that holds a session shows "Opening Chip Lab" instead.
 *
 * This only shapes what the browser shows. The data is protected by the database: every Chip Lab table and
 * function refuses visitors and limits each user to their own rows (migration 14), whatever runs in the browser.
 */
export function ChipLabAuthGuard({ children, signedOut }: { children: ReactNode; signedOut?: ReactNode }) {
  const { status, profile, db, signOut, refreshProfile } = useAuth();
  const router = useRouter();
  const { expired, verified } = useChipLabSession();
  const [chipProfile, setChipProfile] = useState<ChipLabProfile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const wasSignedIn = useRef(false);
  const hasIntro = signedOut !== undefined;
  // Only a profile that loaded and isn't finished means onboarding. A missing profile may just be a session that
  // ended (the read was refused), so wait for the session check below instead of guessing.
  const needsOnboarding = status === "signed-in" && !!profile && !profile.onboarding_completed;
  const profilePending = status === "signed-in" && !profile;

  if (status === "signed-in") wasSignedIn.current = true;

  // False on the server and in the first render (they must match), then corrected before anything is painted.
  const [mayBeSignedIn, setMayBeSignedIn] = useState(false);
  useBeforePaint(() => setMayBeSignedIn(hasSessionCookie()), []);
  useEffect(() => {
    if (status !== "loading") document.documentElement.classList.remove("chip-lab-opening");
  }, [status]);

  // Signed out (or the session ended): sign in again, then come back here.
  useEffect(() => {
    if (status !== "signed-out") return;
    if (leaving) {
      router.replace("/");
      return;
    }
    // A visitor on a page with a public introduction stays on it (it has its own sign-in buttons).
    if (hasIntro && !wasSignedIn.current) return;
    // Signed in a moment ago and now not, without the user pressing Sign out here (leaving is handled above):
    // the session ended. The auth client reports a failed refresh as a sign-out, which can arrive before our own
    // expiry check, so both paths must say "expired".
    router.replace(chipLabSignInUrl(currentPath(), wasSignedIn.current ? "expired" : "required"));
  }, [status, router, hasIntro]);

  // The session can't be refreshed or was ended elsewhere: clear it here and ask for a fresh sign-in.
  useEffect(() => {
    if (!expired) return;
    const here = currentPath();
    void signOut("local").finally(() => router.replace(chipLabSignInUrl(here, "expired")));
  }, [expired, signOut, router]);

  // The session is confirmed but the profile didn't load: try once more.
  useEffect(() => {
    if (verified && profilePending) void refreshProfile();
  }, [verified, profilePending, refreshProfile]);

  useEffect(() => {
    if (needsOnboarding) router.replace(withNext(ROUTES.onboarding, currentPath()));
  }, [needsOnboarding, router]);

  // The Chip Lab profile, linked to the signed-in identity, is created on the first visit.
  useEffect(() => {
  if (status !== "signed-in" || needsOnboarding || profilePending || !verified || !db || chipProfile) return;
    let live = true;
    void ensureChipLabProfile(db).then(({ data, error }) => {
      if (data && isFirstVisit(data as ChipLabProfile)) track("chip_lab_first_opened", {});
      if (!live) return;
      if (error || !data) setProfileError(true);
      else setChipProfile(data as ChipLabProfile);
    });
    return () => {
      live = false;
    };
  }, [status, needsOnboarding, profilePending, verified, db, chipProfile]);

  if (status === "disabled")
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-sm" data-testid="chip-lab-unavailable">
          <h1 className="text-xl font-semibold">Chip Lab is not available</h1>
          <p className="mt-2 text-muted-foreground">Chip Lab needs an account, and sign-in is switched off on this version of the site.</p>
        </div>
      </Container>
    );
  if (profileError)
    return (
      <Container className="py-16">
        <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-sm" role="alert" data-testid="chip-lab-profile-error">
          <h1 className="text-xl font-semibold">Chip Lab couldn&apos;t open</h1>
          <p className="mt-2 text-muted-foreground">Your Chip Lab space couldn&apos;t be loaded. Check your connection and reload the page.</p>
        </div>
      </Container>
    );
  if (signedOut && !wasSignedIn.current && !leaving && (status === "signed-out" || (status === "loading" && !mayBeSignedIn))) return <>{signedOut}</>;
  if (status !== "signed-in" || needsOnboarding || profilePending || expired || !chipProfile) return <PageSpinner label={status === "signed-in" ? "Opening Chip Lab" : "Checking your sign-in"} />;
  return <ChipLabProfileContext.Provider value={chipProfile}>{children}</ChipLabProfileContext.Provider>;
}
