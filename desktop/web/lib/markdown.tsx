import type { ReactNode } from "react";

/** The part of Markdown that docs/mac/*.md use: headings, paragraphs, lists, tables, code, bold, and links. */

export const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

export const headings = (source: string) => [...source.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^## (.+)$/gm)].map(([, text]) => ({ text, id: slug(text) }));

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  for (let rest = text; rest; ) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index) out.push(rest.slice(0, m.index));
    const key = out.length;
    if (m[1] !== undefined) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={key}>{inline(m[2])}</strong>);
    else out.push(<a key={key} href={m[4]} className="text-brand underline underline-offset-2">{inline(m[3])}</a>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const cells = (row: string) => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const SPECIAL = /^(#{1,3} |```|\||- |\d+\. )/;

export function Markdown({ source }: { source: string }) {
  const lines = source.split("\n");
  const out: ReactNode[] = [];
  const take = (test: (line: string) => boolean) => {
    const got: string[] = [];
    while (lines.length && test(lines[0])) got.push(lines.shift()!);
    return got;
  };
  while (lines.length) {
    const line = lines[0];
    const key = out.length;
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    if (!line.trim()) lines.shift();
    else if (heading) {
      lines.shift();
      const [, level, text] = heading;
      const id = slug(text);
      if (level.length === 1) out.push(<h1 key={key} id={id} className="text-2xl font-bold tracking-tight">{inline(text)}</h1>);
      else if (level.length === 2) out.push(<h2 key={key} id={id} className="scroll-mt-4 pt-6 text-xl font-semibold tracking-tight">{inline(text)}</h2>);
      else out.push(<h3 key={key} id={id} className="scroll-mt-4 pt-2 font-semibold">{inline(text)}</h3>);
    } else if (line.startsWith("```")) {
      lines.shift();
      const body = take((l) => !l.startsWith("```"));
      lines.shift();
      out.push(<pre key={key} className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">{body.join("\n")}</pre>);
    } else if (line.startsWith("|")) {
      const [head, , ...rows] = take((l) => l.startsWith("|")).map(cells);
      out.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            {head.some(Boolean) && (
              <thead>
                <tr>{head.map((c, i) => <th key={i} className="border-b border-border px-2 py-1.5 align-top font-semibold">{inline(c)}</th>)}</tr>
              </thead>
            )}
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>{r.map((c, i) => <td key={i} className="border-b border-border px-2 py-1.5 align-top">{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^(- |\d+\. )/.test(line)) {
      const numbered = !line.startsWith("- ");
      const items = take((l) => (numbered ? /^\d+\. / : /^- /).test(l)).map((l, i) => <li key={i}>{inline(l.replace(/^(- |\d+\. )/, ""))}</li>);
      out.push(numbered ? <ol key={key} className="list-decimal space-y-1 pl-6">{items}</ol> : <ul key={key} className="list-disc space-y-1 pl-6">{items}</ul>);
    } else out.push(<p key={key}>{inline([lines.shift()!, ...take((l) => !!l.trim() && !SPECIAL.test(l))].join(" "))}</p>);
  }
  return <>{out}</>;
}
