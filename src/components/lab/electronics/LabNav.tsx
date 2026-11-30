"use client";

import Link from "next/link";
import { cn } from "@/lib/utils/cn";
import { LessonBanner } from "@/components/learn/LabLaunch";
import { ELECTRONICS_LABS, type ElectronicsLabId } from "./labs";

export interface LabSection {
  title: string;
  hub: string;
  labs: ReadonlyArray<{ id: string; n: number; short: string; href: string }>;
}

export const ELECTRONICS_SECTION: LabSection = { title: "Electronics lab", hub: "/lab/electronics/", labs: ELECTRONICS_LABS };

/** Header strip shared by a group of labs: brand, lab tabs and the educational-model note. */
export function LabNav({ current, note, section = ELECTRONICS_SECTION }: { current: ElectronicsLabId | (string & {}); note?: string; section?: LabSection }) {
  return (
    <>
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-200">
        <Link href={section.hub} className="flex shrink-0 items-baseline gap-1.5 text-sm font-semibold">
          <span>
            Semi<span className="text-teal-400">tree</span>
          </span>
          <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{section.title}</span>
        </Link>
        <nav aria-label={section.title} className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1">
          {section.labs.map((l) => (
            <Link
              key={l.id}
              href={l.href}
              aria-current={l.id === current ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-md px-2 py-1 text-xs",
                l.id === current ? "bg-teal-500/20 font-semibold text-teal-100" : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
              )}
            >
              <span className="mr-1 text-slate-500">{l.n}</span>
              {l.short}
            </Link>
          ))}
        </nav>
        {note && <p className="hidden max-w-xs text-[11px] leading-tight text-amber-200/80 xl:block">{note}</p>}
      </header>
      <LessonBanner />
    </>
  );
}

/** Section heading used in lab side panels. */
export function PanelHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{children}</h2>;
}
