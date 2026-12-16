"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ROUTES } from "@/lib/auth/routes";
import { LOCATION_DISCLOSURE, captureLocation, getMyLocation, setLocationConsent } from "@/lib/location";
import { useAuth } from "./context";

/**
 * Asks a signed-in student, once, whether Semitree may keep their approximate location. Shown to new students
 * right after they finish signing up, and to students who signed up before this existed on their next visit.
 * Nothing is collected unless they press Allow; "Continue without sharing" is just as prominent and changes
 * nothing else about their account. They can change their mind in Settings.
 */
export function LocationConsentPrompt() {
  const { status, db, profile, notify } = useAuth();
  const pathname = usePathname() ?? "/";
  const ready = status === "signed-in" && !!db && !!profile?.onboarding_completed;
  // Not on the account pages (sign-in, callback, onboarding, settings), which have their own flow.
  const here = !pathname.startsWith("/account/");
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ready || !db) return;
    let live = true;
    // undefined = couldn't read (e.g. the database isn't updated yet): don't ask.
    void getMyLocation(db).then((l) => live && setAsk(l === null));
    return () => {
      live = false;
    };
  }, [ready, db]);

  if (!ready || !here || !ask) return null;

  const choose = async (choice: "granted" | "declined") => {
    if (!db) return;
    setBusy(true);
    const r = await setLocationConsent(db, choice);
    if (!r.ok) {
      setBusy(false);
      return notify("Your choice couldn't be saved. Please try again.");
    }
    setAsk(false);
    setBusy(false);
    if (choice === "declined") return notify("Okay, your location won't be collected. You can change this in Settings.");
    // Sharing on: the server looks up the approximate location. A failed lookup just leaves it empty.
    const c = await captureLocation(db);
    notify(c.stored && c.location?.country ? `Thanks. Saved as ${[c.location.city, c.location.region, c.location.country].filter(Boolean).join(", ")}. You can correct or remove it in Settings.` : "Thanks. Your approximate location couldn't be found this time; you can add it in Settings.");
  };

  return (
    <div className="fixed inset-x-3 bottom-3 z-40 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-md" role="region" aria-labelledby="location-consent-title" data-testid="location-consent">
      <div className="rounded-xl border border-border bg-background p-4 shadow-xl">
        <h2 id="location-consent-title" className="text-sm font-semibold">
          Share your approximate location?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{LOCATION_DISCLOSURE}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          It is worked out once from your internet connection, not GPS, and only you can see it. Read the{" "}
          <Link href="/privacy/" className="text-brand hover:underline">
            privacy notice
          </Link>
          .
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void choose("granted")} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 disabled:opacity-50" data-testid="location-allow">
            Allow approximate location
          </button>
          <button type="button" disabled={busy} onClick={() => void choose("declined")} className="rounded-lg border border-border px-3 py-1.5 text-sm font-semibold hover:bg-muted disabled:opacity-50" data-testid="location-decline">
            Continue without sharing
          </button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          You can change this any time in <Link href={`${ROUTES.settings}#location`} className="text-brand hover:underline">Settings</Link>.
        </p>
      </div>
    </div>
  );
}
