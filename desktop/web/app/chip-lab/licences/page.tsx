import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import SiteLicences from "@/app/chip-lab/licences/page";
import packages from "./rust-packages.json";

export const metadata: Metadata = { title: "Third-party licences" };

/** The website's notices, then the libraries built into the Mac app itself. */
export default function Page() {
  return (
    <>
      <SiteLicences />
      <Container className="max-w-3xl space-y-3 pb-10 text-sm">
        <h2 className="text-lg font-semibold">Libraries in the Mac app</h2>
        <p className="text-muted-foreground">
          The app&apos;s frame is built with Tauri and the {packages.length} Rust libraries below, unmodified.{" "}
          <a href="/licences/libraries.txt" className="text-brand underline underline-offset-2">
            The licence text of every library
          </a>{" "}
          is in the app.
        </p>
        <p className="text-muted-foreground" data-testid="libgit2-licence">
          Git support is libgit2 1.9.8, © the libgit2 contributors, unmodified and linked into the app. It is under the GNU General Public License version 2 with a linking exception, which allows that. Its{" "}
          <a href="/licences/libgit2.txt" className="text-brand underline underline-offset-2">
            licence, with those of the parts inside it
          </a>
          , is in the app, and its source code is at{" "}
          <a href="https://github.com/libgit2/libgit2/tree/v1.9.8" className="text-brand underline underline-offset-2">
            github.com/libgit2/libgit2
          </a>
          .
        </p>
        <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2" data-testid="rust-licences">
          {packages.map((p) => (
            <li key={`${p.name} ${p.version}`}>
              {p.name} {p.version} <span className="text-muted-foreground">· {p.license}</span>
            </li>
          ))}
        </ul>
      </Container>
    </>
  );
}
