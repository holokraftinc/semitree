import { TrackedLink } from "@/components/analytics/TrackedLink";
import type { ChipLabCtaPlacement } from "@/lib/analytics";
import { ROUTES } from "@/lib/auth/routes";
import { CHIP_LAB_ENABLED } from "@/lib/features";
import { cn } from "@/lib/utils/cn";

/**
 * Lessons about the work Chip Lab does (logic, RTL, Verilog, simulation, synthesis), with what a reader could try next.
 * Only what Chip Lab really does today. Lessons on devices, fabs, packaging or layout are left out on purpose.
 */
export const CHIP_LAB_LESSONS: Record<string, string> = {
  "digital-electronics": "Describe a small digital circuit in Verilog and watch its signals change.",
  "boolean-algebra": "Write an expression in Verilog and test every input combination.",
  "logic-gates-from-transistors": "Build a circuit from gates in Verilog and simulate it.",
  "combinational-circuits": "Write an adder or a multiplexer and check it with a testbench.",
  "sequential-circuits": "Write a counter or a state machine and see it step with the clock.",
  "flip-flops": "Write a flip-flop in Verilog and see when it captures its input.",
  "verilog-introduction": "Write your first module, compile it and simulate it with a testbench.",
  rtl: "Write RTL in Verilog or SystemVerilog, compile it and simulate it.",
  logic: "Turn a truth table into Verilog and test it.",
  synthesis: "Turn a small design into logic gates and see how they connect.",
  verification: "Write a self-checking testbench and see which checks pass.",
};

/** A quiet link from a related page to the public Chip Lab introduction. Renders nothing while Chip Lab is off. */
export function ChipLabCta({ placement, text, className }: { placement: ChipLabCtaPlacement; text?: string; className?: string }) {
  if (!CHIP_LAB_ENABLED) return null;
  return (
    <TrackedLink
      href={ROUTES.chipLab}
      event="chip_lab_explore_clicked"
      payload={{ placement }}
      data-testid="chip-lab-cta"
      className={cn(
        "group block rounded-xl border border-brand/30 bg-brand/5 p-5 transition-colors hover:border-brand/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="block font-semibold text-foreground group-hover:text-brand">Ready to explore chip design? Try Semitree Chip Lab →</span>
      <span className="mt-1 block text-sm text-muted-foreground">{text ?? "Write, compile and simulate Verilog in your browser."}</span>
    </TrackedLink>
  );
}

/** The same link under a lesson, if the lesson is about something Chip Lab does. */
export function ChipLabLessonCta({ slug }: { slug: string }) {
  const text = Object.hasOwn(CHIP_LAB_LESSONS, slug) ? CHIP_LAB_LESSONS[slug] : undefined;
  return text ? <ChipLabCta placement="lesson" text={text} /> : null;
}
