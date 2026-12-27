import type { Metadata } from "next";
import { existsSync, readFileSync } from "node:fs";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Container } from "@/components/ui/Container";
import { CHIP_LAB_MAC_CHANNEL } from "@/lib/features";
import { NOINDEX } from "@/lib/seo";

export const metadata: Metadata = { title: "Chip Lab for Mac", robots: NOINDEX };

interface Release {
  version: string;
  notes: string;
  pub_date: string;
  installers: Record<"apple-silicon" | "intel", { url: string; bytes: number; sha256: string }>;
}
const CHIPS = [
  { id: "apple-silicon", name: "Apple silicon", which: "M1 or later" },
  { id: "intel", name: "Intel", which: "Macs with an Intel processor" },
] as const;
const NEEDS = [
  ["macOS", "14 (Sonoma) or later"],
  ["Mac", "Apple silicon or Intel. Each has an installer of its own"],
  ["Memory", "8 GB"],
  ["Free space", "1 GB, and more for large waveforms"],
  ["Anything else", "Nothing. No Xcode, compiler, Git or account is needed"],
];

/** The same list that installed apps ask for (desktop/release-list.mjs), read when the site is built. */
function newest(): Release | null {
  const file = `public/downloads/chip-lab-mac/${CHIP_LAB_MAC_CHANNEL}/latest.json`;
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Release) : null;
}

export default function Page() {
  if (!CHIP_LAB_MAC_CHANNEL) notFound();
  const release = newest();
  return (
    <Container className="max-w-3xl space-y-8 py-10">
      <div className="space-y-3">
        <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold tracking-tight">
          Semitree Chip Lab for Mac {CHIP_LAB_MAC_CHANNEL === "beta" && <Badge variant="warning">Beta</Badge>}
        </h1>
        <p className="text-muted-foreground">
          Edit, compile and simulate Verilog, and the part of SystemVerilog used for design, on your Mac and offline. Work in your own folders and Git repositories, and sync the projects you choose with your Semitree account.
        </p>
      </div>
      {release ? (
        <section aria-labelledby="installers" className="space-y-3">
          <h2 id="installers" className="text-xl font-semibold">
            Version {release.version}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {CHIPS.map((c) => {
              const i = release.installers[c.id];
              return (
                <li key={c.id} className="space-y-2 rounded-xl border border-border bg-card p-5">
                  <a href={i.url} className="font-semibold text-brand underline underline-offset-4">
                    Download for {c.name}
                  </a>
                  <p className="text-sm text-muted-foreground">
                    {c.which}, {Math.round(i.bytes / 1e6)} MB
                  </p>
                  <p className="break-all font-mono text-[11px] text-muted-foreground">SHA-256 {i.sha256}</p>
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-muted-foreground">Not sure which Mac you have? Choose About This Mac in the Apple menu.</p>
          <p className="whitespace-pre-line text-sm">{release.notes}</p>
        </section>
      ) : (
        <p className="rounded-xl border border-border p-5">There is no version to download yet.</p>
      )}
      <section aria-labelledby="needs" className="space-y-3">
        <h2 id="needs" className="text-xl font-semibold">
          What your Mac needs
        </h2>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
          {NEEDS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-medium">{k}</dt>
              <dd className="text-muted-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="install" className="space-y-3 text-sm">
        <h2 id="install" className="text-xl font-semibold">
          Installing and removing
        </h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Open the downloaded disk image and drag Semitree Chip Lab onto Applications.</li>
          <li>Eject the disk image, and open the app from Applications.</li>
        </ol>
        <p>To update by hand, do the same and choose Replace. Your projects aren&apos;t inside the app, so they stay. To remove the app, drag it to the Trash; its Help says where the projects are, should you want to delete those too.</p>
        <p className="text-muted-foreground">Not supported: UVM, concurrent assertions, coverage groups, constrained random, formal verification, and timing or physical design.</p>
      </section>
    </Container>
  );
}
