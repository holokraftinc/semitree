"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { SearchInput } from "@/components/ui/SearchInput";

export interface GlossaryItem {
  id: string;
  term: string;
  definition: string;
  beginner: string;
  technical: string;
  related: Array<{ id: string; term: string }>;
  lessons: Array<{ title: string; href: string }>;
  components: Array<{ label: string; href: string; lab: string }>;
  references: string[];
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Searchable glossary. Every entry is in the HTML; the search only hides entries. */
export function GlossarySearch({ items }: { items: GlossaryItem[] }) {
  const [q, setQ] = useState("");
  const index = useMemo(() => items.map((g) => ({ id: g.id, term: norm(g.term), text: norm([g.term, g.definition, g.beginner, g.technical, ...g.related.map((r) => r.term)].join(" ")) })), [items]);
  const query = norm(q.trim());
  const visible = useMemo(() => {
    if (!query) return null;
    const words = query.split(/\s+/);
    const hits = index.filter((g) => words.every((w) => g.text.includes(w)));
    // Matches in the term first.
    hits.sort((a, b) => Number(!a.term.includes(query)) - Number(!b.term.includes(query)));
    return new Set(hits.map((h) => h.id));
  }, [index, query]);

  // Opening /glossary/#term: highlight it.
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setTarget(decodeURIComponent(window.location.hash.slice(1)) || null);
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const letters = [...new Set(items.map((g) => g.term[0].toUpperCase()))];
  const count = visible ? visible.size : items.length;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <SearchInput id="glossary-search" label="Search the glossary" placeholder="Search terms, e.g. lithography, FinFET, yield" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} data-testid="glossary-search" />
        <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="glossary-count">
          {visible ? `${count} ${count === 1 ? "term matches" : "terms match"} “${q.trim()}”.` : `${items.length} terms.`}
        </p>
        {!visible && (
          <nav aria-label="Jump to a letter" className="flex flex-wrap gap-1 text-sm">
            {letters.map((l) => (
              <a key={l} href={`#letter-${l}`} className="rounded px-1.5 py-0.5 text-brand hover:bg-brand/10">
                {l}
              </a>
            ))}
          </nav>
        )}
      </div>
      <dl className="space-y-3">
        {items.map((g, k) => {
          const first = k === 0 || items[k - 1].term[0].toUpperCase() !== g.term[0].toUpperCase();
          const hidden = visible ? !visible.has(g.id) : false;
          return (
            <div key={g.id} id={g.id} hidden={hidden} className={`scroll-mt-24 rounded-xl border bg-card p-5 ${target === g.id ? "border-brand ring-2 ring-brand/30" : "border-border"}`} data-testid="glossary-entry">
              {first && !visible && <span id={`letter-${g.term[0].toUpperCase()}`} className="block scroll-mt-24" />}
              <dt className="text-lg font-semibold text-foreground">{g.term}</dt>
              <dd className="mt-1 space-y-2 text-sm">
                <p className="text-foreground">{g.definition}</p>
                <p className="text-muted-foreground">
                  <span className="font-semibold text-foreground">In simple terms: </span>
                  {g.beginner}
                </p>
                <p className="text-muted-foreground">
                  <span className="font-semibold text-foreground">Technically: </span>
                  {g.technical}
                </p>
                {(g.components.length > 0 || g.lessons.length > 0 || g.related.length > 0) && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                    {g.components.map((c) => (
                      <Link key={c.href} href={c.href} className="font-medium text-brand hover:underline" data-testid="glossary-3d">
                        See it in 3D: {c.label} →
                      </Link>
                    ))}
                    {g.lessons.map((l) => (
                      <Link key={l.href} href={l.href} className="text-brand hover:underline">
                        Lesson: {l.title}
                      </Link>
                    ))}
                    {g.related.length > 0 && (
                      <span className="text-muted-foreground">
                        Related:{" "}
                        {g.related.map((r, i) => (
                          <span key={r.id}>
                            {i > 0 && ", "}
                            <a href={`#${r.id}`} className="text-brand hover:underline" onClick={() => setQ("")}>
                              {r.term}
                            </a>
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                )}
                {g.references.length > 0 && <p className="text-xs text-muted-foreground">Sources: {g.references.join("; ")}</p>}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
