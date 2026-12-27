import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import { NOINDEX } from "@/lib/seo";

/*
 * Legal page: third-party software in Chip Lab, its licences and source offers.
 *
 * This is the one student-reachable Chip Lab page that names the third-party programs (with the notice pages it
 * links under /chip-lab/iverilog/, /chip-lab/yosys/, /chip-lab/diagram/ and /chip-lab/layouts/NOTICE.md). Their
 * licences require the copyright notices and, for the GPL programs, an offer of the source, so they must stay. The
 * branding audit (scripts/chip-lab/branding-audit.mjs) allowlists exactly these pages. Everywhere else the
 * interface uses the Semitree names in src/features/chip-lab/branding.ts and doesn't mention licences. The Privacy
 * notice links here; nothing in the product does.
 */
export const metadata: Metadata = { title: "Third-Party Notices", robots: NOINDEX };

/** Written after each build from what the pages contain (scripts/legal/write-notices.mjs). */
const WEBSITE_LIBRARIES = "/chip-lab/licences/libraries.txt";

const MIT_CODE_EDITOR = `MIT License

Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`;

const ITEMS: { part: string; software: string; licence: string; href: string; link: string }[] = [
  {
    part: "Semitree RTL Compiler and Semitree Simulation Engine",
    software: "Icarus Verilog (ivlpp, ivl and vvp), built for the browser (WebAssembly). Copyright Stephen Williams and contributors.",
    licence: "GNU General Public License, version 2 or later",
    href: "/chip-lab/iverilog/",
    link: "Licence text, build script and complete source",
  },
  {
    part: "Semitree Synthesis Engine",
    software: "Yosys, through the YoWASP browser build, with ABC, yosys-slang and slang built in. Copyright Claire Xenia Wolf and contributors.",
    licence: "ISC licence (Yosys, YoWASP, yosys-slang), MIT licence (slang), ABC's own permissive licence",
    href: "/chip-lab/yosys/",
    link: "Licence texts and source",
  },
  {
    part: "Semitree Circuit Visualizer (gate diagram layout)",
    software: "elkjs, the JavaScript build of the Eclipse Layout Kernel (ELK). Copyright Kiel University and others.",
    licence: "Eclipse Public License 2.0",
    href: "/chip-lab/diagram/",
    link: "Licence text and source",
  },
  {
    part: "Specifications (reading text from uploaded PDF files)",
    software: "PDF.js (npm package pdfjs-dist 6.5.438), by Mozilla and contributors.",
    licence: "Apache License 2.0",
    href: "/chip-lab/pdf-text/",
    link: "Licence text and source",
  },
  {
    part: "Template layout pictures",
    software:
      "Pictures drawn from layouts made offline with LibreLane, OpenROAD, Yosys, Magic, KLayout and Netgen (not redistributed), containing SkyWater Sky130 standard-cell geometry. Copyright 2020 The SkyWater PDK Authors.",
    licence: "Apache License 2.0 (SkyWater Sky130 PDK, sky130_fd_sc_hd, open_pdks)",
    href: "/chip-lab/layouts/NOTICE.md",
    link: "Notice and versions",
  },
];

export default function Page() {
  return (
    <Container className="max-w-3xl space-y-6 py-10 text-sm" data-testid="chip-lab-licences">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Third-Party Notices</h1>
        <p className="mt-2 text-muted-foreground">
          Chip Lab is a Semitree product. Some of its engines include software written by others, used under the licences below. This page and the pages it links are the
          licence notices and source offers those licences ask for.
        </p>
      </div>

      <ul className="space-y-3">
        {ITEMS.map((i) => (
          <li key={i.part} className="rounded-xl border border-border bg-card p-4">
            <h2 className="font-semibold">{i.part}</h2>
            <p className="mt-1 text-muted-foreground">{i.software}</p>
            <p className="mt-1">
              <span className="font-medium">Licence:</span> {i.licence}
            </p>
            <p className="mt-1">
              <a className="text-brand underline underline-offset-2" href={i.href}>
                {i.link}
              </a>
            </p>
          </li>
        ))}
        <li className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">Semitree Code Editor</h2>
          <p className="mt-1 text-muted-foreground">
            CodeMirror 6 (@codemirror/state, view, commands, language, search, autocomplete, legacy-modes), Lezer (@lezer/common, @lezer/highlight, @lezer/lr), style-mod, w3c-keyname and crelt, by Marijn
            Haverbeke and others, unmodified.
          </p>
          <p className="mt-1">
            <span className="font-medium">Licence:</span> MIT
          </p>
          <pre className="mt-2 whitespace-pre-wrap rounded-md bg-muted/60 p-3 font-mono text-xs">{MIT_CODE_EDITOR}</pre>
        </li>
        {/* The Mac app lists its own libraries (it has this page in it, but not this file). */}
        {process.env.NEXT_PUBLIC_CHIP_LAB_PLACE !== "mac" && (
          <li className="rounded-xl border border-border bg-card p-4">
            <h2 className="font-semibold">Libraries in the website&apos;s pages</h2>
            <p className="mt-1 text-muted-foreground">React, Next.js, Three.js, the Supabase client and the other libraries that the pages are built with.</p>
            <p className="mt-1">
              <a className="text-brand underline underline-offset-2" href={WEBSITE_LIBRARIES}>
                Every library, with its copyright and licence text
              </a>
            </p>
          </li>
        )}
      </ul>

      <p className="text-muted-foreground">
        Semitree&apos;s own code (the Chip Lab pages, error explanations, test checks, waveform viewer, gate drawing and storage) is a separate program that runs these engines and reads their output.{" "}
        <Link className="text-brand underline underline-offset-2" href={ROUTES.chipLab}>
          Back to Chip Lab
        </Link>
      </p>
    </Container>
  );
}
