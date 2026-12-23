"use client";

import { useAuth } from "@/components/auth/context";
import { TrackedLink } from "@/components/analytics/TrackedLink";
import { ChipLabShot } from "@/components/chip-lab/ChipLabShot";
import { buttonClasses } from "@/components/ui/Button";
import { ROUTES, withNext } from "@/lib/auth/routes";

/**
 * Chip Lab in the homepage hero. Visitors can read about it or sign in; someone already signed in gets one button
 * straight to their workspace (/chip-lab/ shows it to them), never a sign-in page.
 */
export function ChipLabFeature() {
  const { status } = useAuth();
  return (
    <section aria-labelledby="home-chip-lab-h" className="overflow-hidden rounded-2xl border border-brand/30 bg-card shadow-card-hover" data-testid="home-chip-lab">
      <div className="border-b border-border bg-muted/40 p-3">
        <ChipLabShot name="rtl-studio" eager />
      </div>
      <div className="p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Semitree Chip Lab</p>
        <h2 id="home-chip-lab-h" className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">
          Explore Semiconductor Design and Verification with Chip Lab
        </h2>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          Design, compile and simulate hardware using Semitree Chip Lab. Explore the engineering workspace and experience semiconductor design workflows in your browser.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          {status === "signed-in" ? (
            <TrackedLink href={ROUTES.chipLab} event="chip_lab_explore_clicked" payload={{ placement: "home" }} className={buttonClasses("primary")} data-testid="home-chip-lab-open">
              Open Chip Lab
            </TrackedLink>
          ) : (
            <>
              <TrackedLink href={ROUTES.chipLab} event="chip_lab_explore_clicked" payload={{ placement: "home" }} className={buttonClasses("primary")} data-testid="home-chip-lab-explore">
                Explore Chip Lab
              </TrackedLink>
              <TrackedLink
                href={withNext(ROUTES.chipLabSignIn, ROUTES.chipLab)}
                event="chip_lab_sign_in_clicked"
                payload={{ placement: "home" }}
                className={buttonClasses("outline")}
                data-testid="home-chip-lab-sign-in"
              >
                Sign in to Chip Lab
              </TrackedLink>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
