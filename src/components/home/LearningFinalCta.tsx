import Link from "next/link";
import { ButtonLink } from "@/components/ui/Button";
import { LAB_ENABLED } from "@/lib/features";

/** Closing call to action for the learning platform (same band as the previous FinalCta). */
export function LearningFinalCta() {
  return (
    <section aria-labelledby="final-cta-h" className="bg-foreground text-background">
      <div className="mx-auto max-w-4xl px-4 py-20 text-center sm:py-24">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-background/70">Semitree</p>
        <h2 id="final-cta-h" className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
          Start with one lesson. It takes ten minutes.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-background/75">Free, in your browser, no sign-up needed. Sign in only if you want to save your progress.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/semiconductors/learn" size="lg" variant="primary">
            Start Learning →
          </ButtonLink>
          {/* Outline button for a dark band (Button's outline variant sets text-foreground, which would be invisible here). */}
          <Link
            href={LAB_ENABLED ? "/lab" : "/projects"}
            className="inline-flex h-11 items-center justify-center rounded-md border border-background/30 px-6 text-base font-medium text-background transition-colors hover:bg-background/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-foreground"
          >
            {LAB_ENABLED ? "Explore 3D Labs" : "Build Projects"}
          </Link>
        </div>
      </div>
    </section>
  );
}
