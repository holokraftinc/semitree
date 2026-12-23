import { cn } from "@/lib/utils/cn";

/**
 * Pictures of the real Chip Lab, taken from the running site by scripts/chip-lab/overview-screenshots.cjs (which also
 * makes the closer crops that phones get). Never edit or draw these: take them again when the screens change.
 */
const SHOTS = {
  "rtl-studio": {
    alt: "RTL Studio in Semitree Chip Lab: the project's files on the left, a Verilog counter open in the editor, and the message that it compiled successfully.",
  },
  "simulation-studio": {
    alt: "Simulation Studio in Semitree Chip Lab after a run: the simulation completed, all six checks of the testbench passed, and the simulator's output is listed below.",
  },
} as const;

export type ChipLabShotName = keyof typeof SHOTS;

export const SHOT_SIZE = { width: 1600, height: 1000 };
const PHONE_SIZE = { width: 900, height: 720 };

export function ChipLabShot({ name, caption, eager = false, className }: { name: ChipLabShotName; caption?: string; eager?: boolean; className?: string }) {
  return (
    <figure className={className}>
      <picture>
        <source media="(max-width: 639px)" srcSet={`/chip-lab/overview/${name}-phone.webp`} width={PHONE_SIZE.width} height={PHONE_SIZE.height} />
        <img
          src={`/chip-lab/overview/${name}.webp`}
          alt={SHOTS[name].alt}
          {...SHOT_SIZE}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className={cn("h-auto w-full rounded-xl border border-border bg-card shadow-card-hover")}
        />
      </picture>
      {caption && <figcaption className="mt-2 text-xs text-muted-foreground">{caption}</figcaption>}
    </figure>
  );
}
