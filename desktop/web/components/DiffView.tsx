import { cn } from "@/lib/utils/cn";

/** Lines as [kind, old line, new line, text]: "F" a file's name, "@" a place in it, "+", "-" and " ". */
export interface Diff {
  conflict: boolean;
  binary: boolean;
  cut: boolean;
  lines: ["F" | "@" | "+" | "-" | " ", number | null, number | null, string][];
}

export function DiffView({ diff }: { diff: Diff }) {
  const named = diff.lines.filter((l) => l[0] === "F").length > 1;
  return (
    <div className="space-y-2 text-sm">
      {diff.conflict && <p className="text-muted-foreground">Both sides changed this file. The lines between the marks are the ones to choose from.</p>}
      {diff.binary && <p className="text-muted-foreground">Some of this isn&apos;t text, so its lines can&apos;t be shown.</p>}
      {!diff.lines.some((l) => l[0] !== "F") && !diff.binary && <p className="text-muted-foreground">No line is different.</p>}
      <div className="max-h-[60vh] overflow-auto rounded-lg border border-border font-mono text-xs" data-testid="diff-lines">
        <table className="w-full border-collapse">
          <tbody>
            {diff.lines.map(([kind, a, b, text], i) =>
              kind === "F" ? (
                named && (
                  <tr key={i} className="bg-muted font-semibold">
                    <td colSpan={4} className="px-2 py-1">
                      {text}
                    </td>
                  </tr>
                )
              ) : (
                <tr key={i} className={cn(kind === "+" && "bg-success/10", kind === "-" && "bg-danger/10", kind === "@" && "bg-muted/60 text-muted-foreground", diff.conflict && /^(<{7}|={7}|>{7})/.test(text) && "bg-warning/20 font-semibold")}>
                  <td className="w-10 select-none px-1 text-right align-top text-muted-foreground">{a}</td>
                  <td className="w-10 select-none px-1 text-right align-top text-muted-foreground">{b}</td>
                  <td className="w-4 select-none text-center align-top">{kind === "@" ? "" : kind}</td>
                  <td className="whitespace-pre-wrap break-all pr-2">{text}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {diff.cut && <p className="text-muted-foreground">Only the first lines are shown.</p>}
    </div>
  );
}
