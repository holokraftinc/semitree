"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabase, type SemitreeSupabase } from "@/lib/supabase/client";
import { supabaseRecorder } from "@/lib/supabase/recorder";
import type { ProfileRow } from "@/lib/auth/profile";
import { currentPath } from "@/lib/auth/routes";
import { trackChipLabSignedIn } from "@/lib/chip-lab/discovery";
import { clearPending, setPending } from "@/lib/auth/pending";
import type { LearningRecorder } from "@/lib/learn/recorder";
import { LearningRecorderProvider } from "@/components/learn/platform/QuizPlayer";
import { AuthContext, signedOutOnPurpose, useAuth, usePendingAction, type AuthContextValue, type AuthStatus, type RequireAuthOptions } from "./context";
import { LoginDialog } from "./LoginDialog";
import { ProgressSync } from "./ProgressSync";
import { ImportPrompt } from "./ImportWork";
import { LocationConsentPrompt } from "./LocationConsent";

/**
 * Accounts for the whole site.
 *
 * The site is a static export, so the session lives in the browser:
 * @supabase/ssr's browser client stores it in cookies on this site, uses PKCE
 * for Google and email links, and refreshes it in the background, so a
 * session persists across visits until the user signs out. Every database
 * read and write is limited to the signed-in user by Row Level Security; the
 * client never sends a user id the database trusts.
 *
 * With accounts switched off (ACCOUNTS_ENABLED false) this renders only its
 * children and `status` is "disabled": every page works as a guest.
 */

async function fetchProfile(db: SemitreeSupabase, id: string): Promise<ProfileRow | null> {
  const { data } = await db.from("profiles").select("*").eq("id", id).maybeSingle();
  return data ?? null;
}

export function AccountsProvider({ children }: { children: ReactNode }) {
  const [db] = useState(() => getSupabase());
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [dialog, setDialog] = useState<Pick<RequireAuthOptions, "reason" | "alternative"> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const userId = useRef<string | null>(null);

  useEffect(() => {
    if (!db) {
      setStatus("signed-out");
      return;
    }
    let live = true;
    const apply = async (u: User | null) => {
      if (!live) return;
      if (!u) {
        userId.current = null;
        setUser(null);
        setProfile(null);
        setStatus("signed-out");
        return;
      }
      signedOutOnPurpose.current = false;
      setUser(u);
      if (userId.current !== u.id) {
        userId.current = u.id;
        const p = await fetchProfile(db, u.id);
        if (!live) return;
        setProfile(p);
      }
      setStatus("signed-in");
    };
    // getSession() waits for the client to finish starting up, including a ?code= exchange on the callback page.
    void db.auth.getSession().then(({ data }) => apply(data.session?.user ?? null));
    const { data: sub } = db.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      // Defer: the auth client must not be called from inside its own callback.
      setTimeout(() => void apply(session?.user ?? null), 0);
    });
    return () => {
      live = false;
      sub.subscription.unsubscribe();
    };
  }, [db]);

  // Close the dialog once signed in. If the sign-in was started from Chip Lab, count it (once).
  useEffect(() => {
    if (status !== "signed-in") return;
    setDialog(null);
    trackChipLabSignedIn();
  }, [status]);

  const refreshProfile = useCallback(async () => {
    if (!db || !userId.current) return null;
    const p = await fetchProfile(db, userId.current);
    setProfile(p);
    return p;
  }, [db]);

  const signOut = useCallback(
    async (scope: "local" | "global" = "local") => {
      if (!db) return;
      signedOutOnPurpose.current = true;
      await db.auth.signOut({ scope });
      userId.current = null;
      setUser(null);
      setProfile(null);
      setStatus("signed-out");
    },
    [db],
  );

  const requireAuth = useCallback(
    (action: string, opts?: RequireAuthOptions) => {
      if (status === "signed-in") return true;
      setPending(action, currentPath(), opts?.payload);
      setDialog({ reason: opts?.reason, alternative: opts?.alternative });
      return false;
    },
    [status],
  );

  const notify = useCallback((message: string) => setNotice(message), []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, profile, db, refreshProfile, signOut, requireAuth, notify }),
    [status, user, profile, db, refreshProfile, signOut, requireAuth, notify],
  );

  const recorder = useMemo<LearningRecorder>(() => {
    if (status === "signed-in" && db) return supabaseRecorder(db);
    return {
      canSave: false,
      async saveAttempt() {
        return { saved: false, note: "You're not signed in, so this result isn't saved." };
      },
      requestSave(attempt) {
        requireAuth("quiz:save", { payload: attempt, reason: "Sign in to save your quiz result and track your progress." });
      },
    };
  }, [status, db, requireAuth]);

  return (
    <AuthContext.Provider value={value}>
      <LearningRecorderProvider recorder={recorder}>
        {children}
        {status === "signed-in" && db && <ProgressSync db={db} />}
        {status === "signed-in" && db && <PendingQuizSave db={db} />}
        {status === "signed-in" && db && <ImportPrompt />}
        {status === "signed-in" && db && <LocationConsentPrompt />}
        {notice && (
          <div role="status" aria-live="polite" className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-lg border border-border bg-background px-4 py-3 text-sm shadow-lg" data-testid="auth-notice">
            {notice}
          </div>
        )}
        {dialog && status !== "signed-in" && <LoginDialog
            reason={dialog.reason}
            alternative={
              dialog.alternative && {
                label: dialog.alternative.label,
                run: () => {
                  clearPending();
                  setDialog(null);
                  dialog.alternative?.run();
                },
              }
            }
            onClose={() => setDialog(null)}
          />}
      </LearningRecorderProvider>
    </AuthContext.Provider>
  );
}

/** A quiz result a visitor asked to save before signing in. */
function PendingQuizSave({ db }: { db: SemitreeSupabase }) {
  const { notify } = useAuth();
  usePendingAction("quiz:save", async (payload) => {
    const a = payload as Parameters<LearningRecorder["saveAttempt"]>[0] | null;
    if (!a || typeof a.quizId !== "string" || !Array.isArray(a.answers)) return;
    const r = await supabaseRecorder(db).saveAttempt(a);
    notify(r.saved ? `Your quiz result (${a.score} of ${a.total}) is saved to your account.` : r.note);
  });
  return null;
}
