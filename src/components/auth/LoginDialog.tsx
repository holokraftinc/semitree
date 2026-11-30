"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import { samePage } from "@/lib/auth/pending";
import { GoogleButton, OrDivider, SignInForm } from "./AuthForms";

/**
 * Shown when a visitor tries something that needs an account. Signing in here
 * keeps them on the page, and the action they started then runs. Google
 * sign-in and sign-up leave the page and come back to it afterwards.
 */
export function LoginDialog({ reason, alternative, onClose }: { reason?: string; alternative?: { label: string; run: () => void }; onClose: () => void }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const here = currentPath();

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && ref.current) {
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select, textarea"));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="login-dialog-title" className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-xl" data-testid="login-dialog">
        <div className="flex items-start justify-between gap-4">
          <h2 id="login-dialog-title" className="text-lg font-semibold">
            Sign in to continue
          </h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Close">
            ✕
          </button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{reason ?? "This needs a free Semitree account."} You&apos;ll come back to this page afterwards.</p>
        <div className="mt-5 space-y-4">
          <GoogleButton next={here} />
          <OrDivider />
          <SignInForm
            next={here}
            onSignedIn={(dest) => {
              // Onboarding first for an unfinished profile; otherwise stay here and let the action run.
              if (!samePage(dest, here)) router.push(dest);
            }}
          />
          {alternative && (
            <button type="button" onClick={alternative.run} className="w-full rounded-md px-3 py-2 text-sm text-muted-foreground underline-offset-2 hover:bg-muted hover:underline" data-testid="login-alternative">
              {alternative.label}
            </button>
          )}
          <p className="text-center text-sm text-muted-foreground">
            New to Semitree?{" "}
            <Link href={withNext(ROUTES.signUp, here)} className="font-medium text-brand hover:underline" onClick={onClose}>
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
