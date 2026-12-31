"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { displayName } from "@/lib/auth/profile";
import { ROUTES, currentPath, withNext } from "@/lib/auth/routes";
import { COLLEGE } from "@/lib/college/routes";
import { ACADEMIC_ENABLED } from "@/lib/features";
import { useAuth } from "./context";
import { Avatar } from "./ProfileFields";

/** Header account control: "Sign in" for visitors, the avatar menu for signed-in users. Nothing while accounts are off. */
export function UserMenu() {
  const { status, profile, signOut } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signInHref, setSignInHref] = useState<string>(ROUTES.signIn);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status === "signed-out") setSignInHref(withNext(ROUTES.signIn, currentPath()));
  }, [status]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (status === "disabled") return null;
  if (status === "loading") return <span className="inline-block h-8 w-16" aria-hidden="true" />;
  if (status === "signed-out")
    return (
      <Link
        href={signInHref}
        onClick={() => setSignInHref(withNext(ROUTES.signIn, currentPath()))}
        className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="header-sign-in"
      >
        Sign in
      </Link>
    );

  const name = displayName(profile);
  const item = "block rounded px-3 py-2 text-sm hover:bg-muted";
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${name}`}
        onClick={() => setOpen((o) => !o)}
        className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="user-menu"
      >
        <Avatar url={profile?.avatar_url} name={name} size={32} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 z-50 w-56 rounded-lg border border-border bg-background p-1 shadow-lg">
          <p className="truncate px-3 py-2 text-xs text-muted-foreground">Signed in as {profile?.username ? `@${profile.username}` : name}</p>
          {!profile?.onboarding_completed && (
            <Link role="menuitem" href={ROUTES.onboarding} className={`${item} font-medium text-brand`} onClick={() => setOpen(false)}>
              Finish your profile
            </Link>
          )}
          <Link role="menuitem" href={ROUTES.dashboard} className={item} onClick={() => setOpen(false)} data-testid="menu-dashboard">
            My dashboard
          </Link>
          <Link role="menuitem" href={ROUTES.notes} className={item} onClick={() => setOpen(false)} data-testid="menu-notes">
            My notes
          </Link>
          {ACADEMIC_ENABLED && (
            <Link role="menuitem" href={COLLEGE.home} className={item} onClick={() => setOpen(false)} data-testid="menu-colleges">
              My colleges
            </Link>
          )}
          {ACADEMIC_ENABLED && (
            <Link role="menuitem" href={COLLEGE.courses} className={item} onClick={() => setOpen(false)} data-testid="menu-courses">
              My courses
            </Link>
          )}
          <Link role="menuitem" href={ROUTES.settings} className={item} onClick={() => setOpen(false)}>
            Account settings
          </Link>
          <button
            role="menuitem"
            type="button"
            className={`${item} w-full text-left`}
            data-testid="menu-sign-out"
            onClick={async () => {
              setOpen(false);
              await signOut("local");
              router.refresh();
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
