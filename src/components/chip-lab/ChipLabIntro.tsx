"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { TrackedLink } from "@/components/analytics/TrackedLink";
import { GoogleButton } from "@/components/auth/AuthForms";
import { useAuth } from "@/components/auth/context";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Container } from "@/components/ui/Container";
import { track } from "@/lib/analytics";
import { ROUTES } from "@/lib/auth/routes";
import { trackChipLabSignInStarted } from "@/lib/chip-lab/discovery";
import { chipLabSignInUrl } from "./auth/ChipLabAuthGuard";
import { ChipLabShot } from "./ChipLabShot";
import { DesktopAppsNotice } from "./DesktopAppsNotice";

// Keep all of this honest: something is "Available" only if docs/CHIP_LAB_FEATURE_MATRIX.md lists it as supported,
// which means an automated test runs it on the engine the site serves.
const CAPABILITIES = [
  {
    title: "RTL Studio",
    text: "An editor made for hardware code.",
    points: ["Write and manage Verilog designs", "Work with supported SystemVerilog files", "Organize a design across several source files", "Read each compile error on the line it is about"],
  },
  {
    title: "Simulation Studio",
    text: "Run a testbench and see what your design does.",
    points: ["Compile supported RTL designs", "Run supported simulations with your own testbench", "Inspect the actual compiler and simulator output", "See which of the testbench's checks passed or failed"],
  },
  {
    title: "Project Workspace",
    text: "Everything about a design in one place.",
    points: ["Manage design files, testbenches and include files", "Organize a project in folders, or import one as a ZIP", "Save, reopen and go back to earlier versions", "Keep a history of your simulation runs"],
  },
];

const ALSO = [
  { title: "Waveforms", text: "See each signal change over time, straight from the simulation." },
  { title: "Synthesis to gates", text: "Turn a design into generic logic gates and flip-flops, and explore the gate diagram." },
  { title: "Ten starter templates", text: "From a first logic gate up, each with a step-by-step guide, a testbench and a prepared picture of its layout." },
];

const NOT_YET = [
  { title: "Advanced verification", text: "UVM, concurrent assertions, functional coverage and constrained random tests", status: "Not available yet" },
  { title: "GitHub connection", text: "Linking a design to a repository", status: "In development" },
  { title: "VHDL", text: "VHDL files can be written and saved, but not compiled or simulated", status: "Edit only" },
];

const STEPS = [
  { title: "Sign in with your Google account", text: "Or use a one-time code by email. The first sign-in creates your free Semitree account." },
  { title: "Open Chip Lab", text: "You land in your own workspace, with your saved designs at the top." },
  { title: "Create or open a design", text: "Start empty, from a template, or from files you already have." },
  { title: "Write Verilog or SystemVerilog", text: "Add as many source files as the design needs, and a testbench to check it." },
  { title: "Compile and simulate", text: "Both run in your browser. There is nothing to install." },
  { title: "Save your work", text: "Designs are private to your account until you share one by link." },
];

const H2 = "text-2xl font-bold tracking-tight";

/** Counts a view of the introduction once the visitor is known to be signed out (not while the page is still finding out). */
function useOverviewView() {
  const { status } = useAuth();
  const counted = useRef(false);
  useEffect(() => {
    if (status !== "signed-out" || counted.current) return;
    counted.current = true;
    track("chip_lab_overview_viewed", {});
  }, [status]);
}

/**
 * The public Chip Lab overview: what a visitor sees at /chip-lab/, and what search engines read there. It says what
 * Chip Lab does, how it works and what isn't there yet, and leads to sign-in and back here. None of the workspace (or
 * its code) loads for visitors.
 */
export function ChipLabIntro() {
  useOverviewView();
  const start = chipLabSignInUrl(ROUTES.chipLab);
  return (
    <div data-testid="chip-lab-intro">
      <section className="border-b border-border bg-muted/20">
        <Container className="grid items-center gap-10 py-14 sm:py-16 lg:grid-cols-[5fr_6fr]">
          <div>
            <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
              Semitree <span className="text-brand">Chip Lab</span>
            </h1>
            <p className="mt-4 text-xl font-medium">Your workspace for semiconductor RTL design and simulation.</p>
            <p className="mt-4 text-muted-foreground">
              Explore a browser-based environment for writing Verilog and SystemVerilog, managing hardware designs, compiling RTL and running supported simulations.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <TrackedLink href="#capabilities" event="chip_lab_explore_clicked" payload={{ placement: "overview_hero" }} className={buttonClasses("primary", "lg")} data-testid="chip-lab-explore">
                Explore Chip Lab
              </TrackedLink>
              <TrackedLink href={start} event="chip_lab_sign_in_clicked" payload={{ placement: "overview_hero" }} className={buttonClasses("outline", "lg")} data-testid="chip-lab-start">
                Sign in to Get Started
              </TrackedLink>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Free with a Semitree account. Lessons stay open without one.</p>
          </div>
          <ChipLabShot name="rtl-studio" eager caption="RTL Studio with a compiled Verilog counter." />
        </Container>
      </section>

      <Container className="space-y-16 py-14 sm:py-16">
        <section id="capabilities" aria-labelledby="capabilities-h" className="scroll-mt-24">
          <h2 id="capabilities-h" className={H2}>
            What you can do in Chip Lab
          </h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Every chip starts as code. Designers describe the circuit, test it in simulation, and turn it into logic gates. Chip Lab lets you take those steps yourself.
          </p>
          <ul className="mt-6 grid gap-4 lg:grid-cols-3">
            {CAPABILITIES.map((c) => (
              <li key={c.title}>
                <Card className="h-full p-6">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold tracking-tight">{c.title}</h3>
                    <Badge variant="success">Available</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{c.text}</p>
                  <ul className="mt-4 space-y-2 text-sm">
                    {c.points.map((p) => (
                      <li key={p} className="flex gap-2">
                        <span aria-hidden="true" className="text-brand">
                          ✓
                        </span>
                        {p}
                      </li>
                    ))}
                  </ul>
                </Card>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="more-h" className="grid items-center gap-10 lg:grid-cols-[6fr_5fr]">
          <ChipLabShot name="simulation-studio" caption="Simulation Studio after a run in which all six checks passed." />
          <div>
            <h2 id="more-h" className={H2}>
              See what your design really does
            </h2>
            <p className="mt-2 text-muted-foreground">The results come from running your code, not from a prepared demo.</p>
            <dl className="mt-5 space-y-4">
              {ALSO.map((a) => (
                <div key={a.title} className="border-l-2 border-brand/40 pl-4">
                  <dt className="font-semibold">{a.title}</dt>
                  <dd className="mt-0.5 text-sm text-muted-foreground">{a.text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-labelledby="how-h">
          <h2 id="how-h" className={H2}>
            How it works
          </h2>
          <ol className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4">
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/10 font-mono text-sm font-semibold text-brand">
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="not-yet-h" data-testid="chip-lab-not-yet">
          <h2 id="not-yet-h" className="text-lg font-semibold tracking-tight">
            Not there yet
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Chip Lab is still in development. It supports Verilog and the part of SystemVerilog used for design code, not all of it.</p>
          <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
            {NOT_YET.map((n) => (
              <li key={n.title} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-sm">
                <span>
                  <strong className="font-semibold">{n.title}</strong>
                  <span className="block text-muted-foreground">{n.text}</span>
                </span>
                <Badge variant="neutral">{n.status}</Badge>
              </li>
            ))}
          </ul>
        </section>

        <DesktopAppsNotice large />

        <section aria-labelledby="ready-h" className="rounded-2xl border border-brand/30 bg-brand/5 px-6 py-10 text-center">
          <h2 id="ready-h" className={H2}>
            Ready to explore Chip Lab?
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-muted-foreground">Sign in with your existing Semitree account and access your Chip Lab workspace.</p>
          <div className="mx-auto mt-6 max-w-xs">
            <GoogleButton
              next={ROUTES.chipLab}
              label="Sign in with Google"
              className="!h-11 !border-brand/40 !bg-background !text-base shadow-card"
              testId="overview-google-sign-in"
              onStart={() => {
                track("chip_lab_sign_in_clicked", { placement: "overview_final" });
                trackChipLabSignInStarted("google");
              }}
            />
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            New here? This creates your free account.{" "}
            <Link href={start} className="font-medium text-brand hover:underline">
              Other ways to sign in
            </Link>
          </p>
        </section>

        <p className="text-xs text-muted-foreground">
          Chip Lab uses third-party software.{" "}
          <Link href={ROUTES.chipLabLicences} className="underline underline-offset-2">
            Licences
          </Link>
        </p>
      </Container>
    </div>
  );
}
