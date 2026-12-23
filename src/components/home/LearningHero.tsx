import { ButtonLink } from "@/components/ui/Button";
import { CHIP_LAB_ENABLED } from "@/lib/features";
import { cn } from "@/lib/utils/cn";
import { ChipLabFeature } from "./ChipLabFeature";

/**
 * Homepage hero for the learning platform (Phase 1, 2026-12-05). Same layout,
 * type scale and node-grid texture as the previous EcosystemHero (kept in this
 * folder); the message and actions now lead with learning. Chip Lab, when it is on, sits beside them (below on
 * phones and tablets) with its own actions, so it has no button among the learning ones.
 */
export function LearningHero() {
  const pillars = [
    { label: "Learn", text: "Short lessons that start from zero." },
    { label: "Understand", text: "Guides to design, manufacturing, packaging and testing." },
    { label: "Look up", text: "A glossary of the terms you will meet." },
    { label: "Test", text: "Quick quizzes, with every answer explained." },
  ];
  return (
    <section className="relative overflow-hidden border-b border-border">
      {/* Faint node-grid accent, the same as the previous hero. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.06]">
        <div
          className="h-full w-full"
          style={{
            backgroundImage: "radial-gradient(currentColor 1px, transparent 1px)",
            backgroundSize: "28px 28px",
            color: "rgb(var(--brand))",
          }}
        />
      </div>
      <div className={cn("relative mx-auto px-4", CHIP_LAB_ENABLED ? "max-w-content py-14 sm:px-6 sm:py-20" : "max-w-5xl py-20 sm:py-28")}>
        <div className={CHIP_LAB_ENABLED ? "grid items-center gap-12 lg:grid-cols-[6fr_5fr]" : undefined}>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">Semitree</p>
            <h1 className="mt-3 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl xl:text-6xl">Explore the World of Semiconductors.</h1>
            <p className="mt-6 max-w-2xl text-lg text-muted-foreground sm:text-xl">
              Learn how chips work, from first principles to manufacturing and design, one step at a time.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <ButtonLink href="/semiconductors/learn" size="lg" variant="primary">
                Start Learning
              </ButtonLink>
              <ButtonLink href="/quizzes" size="lg" variant="outline">
                Take a Quiz
              </ButtonLink>
            </div>
          </div>
          {CHIP_LAB_ENABLED && <ChipLabFeature />}
        </div>
        <dl className="mt-14 grid max-w-5xl gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((p) => (
            <div key={p.label} className="border-l-2 border-brand/40 pl-3">
              <dt className="text-sm font-semibold">{p.label}</dt>
              <dd className="mt-0.5 text-sm text-muted-foreground">{p.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
