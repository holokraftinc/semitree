import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type Inline } from "@/lib/notes/markdown";
import { cn } from "@/lib/utils/cn";

function inline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{n.v}</Fragment>;
      case "code":
        return (
          <code key={i} className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.9em] dark:bg-white/10">
            {n.v}
          </code>
        );
      case "strong":
        return <strong key={i}>{inline(n.c)}</strong>;
      case "em":
        return <em key={i}>{inline(n.c)}</em>;
      case "link":
        return (
          <a key={i} href={n.href} className="underline underline-offset-2" {...(n.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}>
            {inline(n.c)}
          </a>
        );
    }
  });
}

/** Renders a note's Markdown as React elements (never as HTML). */
export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className={cn("space-y-2 break-words text-sm leading-relaxed", className)} data-testid="note-markdown">
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h":
            return b.level === 1 ? (
              <h3 key={i} className="text-base font-semibold">
                {inline(b.c)}
              </h3>
            ) : (
              <h4 key={i} className="text-sm font-semibold">
                {inline(b.c)}
              </h4>
            );
          case "p":
            return <p key={i}>{inline(b.c)}</p>;
          case "ul":
            return (
              <ul key={i} className="list-disc space-y-0.5 pl-5">
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i} className="list-decimal space-y-0.5 pl-5">
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it)}</li>
                ))}
              </ol>
            );
          case "quote":
            return (
              <blockquote key={i} className="border-l-2 border-current/30 pl-3 opacity-80">
                {inline(b.c)}
              </blockquote>
            );
          case "code":
            return (
              <pre key={i} className="overflow-x-auto rounded bg-black/10 p-2 font-mono text-xs dark:bg-white/10">
                {b.v}
              </pre>
            );
        }
      })}
    </div>
  );
}
