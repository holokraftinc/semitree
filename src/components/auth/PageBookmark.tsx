"use client";

import { usePathname } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { classifyPage } from "@/lib/auth/workspace";
import { BookmarkToggle } from "./BookmarkToggle";
import { useAuth } from "./context";

/**
 * One slim "Bookmark this page" bar under the header on labs, quizzes, projects and industry pages.
 * Not shown while accounts are off. Lessons carry their own bookmark button.
 */
export function PageBookmark() {
  const pathname = usePathname();
  const { status } = useAuth();
  const page = classifyPage(pathname ?? "/");
  if (!page || status === "disabled") return null;
  const title = typeof document !== "undefined" ? document.title.replace(/ (?:·|\|) Semitree$/, "") : page.id;
  return (
    <div className="border-b border-border bg-background" data-testid="page-bookmark-bar">
      <Container className="flex justify-end py-1.5">
        <BookmarkToggle type={page.type} id={page.id} title={title} noun={page.noun} compact />
      </Container>
    </div>
  );
}
