import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { Container } from "@/components/ui/Container";
import { Markdown, headings } from "../../lib/markdown";

export const metadata: Metadata = { title: "Help" };

// Read while the app is built, from the repository's root, so the guide is inside the app and works offline.
const read = (name: string) => readFileSync(`docs/mac/${name}.md`, "utf8");

/** The quick start and the user guide, which are also in the repository and beside the installer. */
export default function Help() {
  const [quick, guide] = [read("QUICK_START"), read("USER_GUIDE")];
  return (
    <Container className="grid gap-8 py-6 text-sm leading-relaxed lg:grid-cols-[13rem_1fr]" data-testid="help">
      <nav aria-label="Sections" className="lg:sticky lg:top-6 lg:self-start">
        <ul className="space-y-1">
          {[{ text: "Quick start", id: "quick-start-for-rtl-developers" }, ...headings(guide)].map((h) => (
            <li key={h.id}>
              <a href={`#${h.id}`} className="text-muted-foreground hover:text-foreground hover:underline">
                {h.text}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="max-w-3xl space-y-3">
        <Markdown source={quick} />
        <hr className="!my-8 border-border" />
        <Markdown source={guide} />
      </div>
    </Container>
  );
}
