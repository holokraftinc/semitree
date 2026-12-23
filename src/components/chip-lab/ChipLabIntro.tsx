"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { PRODUCT } from "@/features/chip-lab/branding";
import { ROUTES } from "@/lib/auth/routes";
import { chipLabSignInUrl } from "./auth/ChipLabAuthGuard";
import { DesktopAppsNotice } from "./DesktopAppsNotice";

// The steps of the chip design flow that Chip Lab has today, in the order a learner meets them. Keep this honest:
// only what works now (no VHDL checks, no area or timing figures, layouts are precomputed pictures of the templates).
const STEPS = [
  { title: "Write Verilog", text: `Describe a circuit in Verilog in the ${PRODUCT.editor}, or start from one of ten starter templates with a step-by-step guide.` },
  { title: "Compile and check", text: `The ${PRODUCT.compiler} checks the code and explains each error in plain words, on its line.` },
  { title: "Test with a testbench", text: "Every design has a testbench tab: Verilog that drives the inputs and checks the outputs." },
  { title: "Simulate", text: `The ${PRODUCT.simulator} runs the testbench and says whether every check passed.` },
  { title: "Read the waveforms", text: "See each signal change over time, straight from the simulation." },
  { title: "Synthesize to gates", text: `The ${PRODUCT.synthesis} turns the design into generic logic gates and flip-flops and counts them.` },
  { title: "Explore the gate diagram", text: `The ${PRODUCT.visualizer} draws the gates; tap one to find the line of code it came from.` },
  { title: "See a real layout", text: "Each template comes with a precomputed picture of its layout in a 130 nm standard-cell library." },
];

/**
 * What a visitor sees at /chip-lab/ before signing in: what chip design is, what Chip Lab lets them do, and a Start
 * Chip Lab button that goes to sign-in and comes back here. None of the workspace (or its code) loads for visitors.
 */
export function ChipLabIntro() {
  const start = chipLabSignInUrl(ROUTES.chipLab);
  return (
    <Container className="space-y-8 py-10" data-testid="chip-lab-intro">
      <section className="max-w-3xl space-y-3">
        <div className="flex items-center gap-2">
          <Badge variant="warning">In development</Badge>
        </div>
        <h1 className="text-3xl font-bold tracking-tight">Chip Lab</h1>
        <p className="text-muted-foreground">
          Every chip starts as code. Designers describe the circuit in a hardware description language such as Verilog, test it in simulation, and then synthesis turns it into the logic gates that are
          finally laid out on silicon. Chip Lab lets you take those first steps yourself, right in your browser.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink href={start} data-testid="chip-lab-start">
            Start Chip Lab
          </ButtonLink>
          <span className="text-sm text-muted-foreground">A free account keeps your designs. Lessons and quizzes stay open without one.</span>
        </div>
      </section>

      <DesktopAppsNotice className="max-w-3xl" />

      <section aria-labelledby="flow-title">
        <h2 id="flow-title" className="text-lg font-semibold">
          What you&apos;ll do
        </h2>
        <ol className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs font-semibold text-muted-foreground">Step {i + 1}</p>
              <h3 className="font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <p className="text-xs text-muted-foreground">
        Chip Lab is still in development. Verilog and SystemVerilog designs can be compiled, simulated and synthesized; VHDL designs can be written and saved only.{" "}
        <Link href={ROUTES.chipLabLicences} className="underline underline-offset-2">
          Licences
        </Link>
      </p>
    </Container>
  );
}
