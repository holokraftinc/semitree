import { ButtonLink } from "@/components/ui/Button";
import { LAB_ENABLED } from "@/lib/features";

/**
 * Homepage hero for the learning platform (Phase 1, 2026-12-05). Same layout,
 * type scale and node-grid texture as the previous EcosystemHero (kept in this
 * folder); the message and actions now lead with learning.
 */
export function LearningHero() {
  const pillars = [
    { label: "Learn", text: "Short lessons that start from zero." },
    { label: "Explore", text: "3D labs you can rotate and take apart." },
    { label: "Build", text: "Hands-on projects, from first switch to adder." },
    { label: "Discover India", text: "The companies, fabs and jobs near you." },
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
      <div className="relative mx-auto max-w-5xl px-4 py-20 sm:py-28">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">Semitree</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl md:text-6xl">Explore the World of Semiconductors.</h1>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground sm:text-xl">
          Learn how chips work, experiment with semiconductor technology and discover India&rsquo;s growing semiconductor ecosystem.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <ButtonLink href="/semiconductors/learn" size="lg" variant="primary">
            Start Learning
          </ButtonLink>
          {LAB_ENABLED && (
            <ButtonLink href="/lab" size="lg" variant="outline">
              Explore 3D Labs
            </ButtonLink>
          )}
          <ButtonLink href="/projects" size="lg" variant="outline">
            Build Projects
          </ButtonLink>
        </div>
        <dl className="mt-14 grid max-w-4xl gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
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
