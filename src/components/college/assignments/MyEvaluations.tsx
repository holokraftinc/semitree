"use client";

import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/Badge";
import type { Db } from "@/lib/college/api";
import { myEvaluations, nextLook, testStatus } from "@/lib/college/evaluation";
import { moment } from "@/lib/college/text";
import { Panel, useLoad } from "../ui";

/** Looks again while something is waiting or running, less and less often. */
export function useLookAgain(waiting: boolean, key: string, reload: () => Promise<void>) {
  const n = useRef(0);
  const fn = useRef(reload);
  fn.current = reload;
  useEffect(() => {
    n.current = 0;
    if (!waiting) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const ms = nextLook(n.current++);
      if (ms !== null) timer = setTimeout(() => void (document.hidden ? Promise.resolve() : fn.current()).then(look), ms);
    };
    look();
    return () => clearTimeout(timer);
  }, [waiting, key]);
}

/** What a student may know about the automatic tests of their own work. What isn't for them isn't in the answer of the database either. */
export function MyEvaluations({ db, assignment, versions }: { db: Db; assignment: string; versions: number }) {
  const { data, reload } = useLoad(versions > 0 ? () => myEvaluations(db, assignment) : null, `${assignment}:${versions}`);
  const list = data ?? [];
  const e = list[0];
  useLookAgain(!!e && (e.state === "queued" || e.state === "running"), `${assignment}:${versions}`, reload);
  if (!e) return null;
  return (
    <Panel title="Automatic check" testId="my-evaluation">
      <div className="space-y-3 text-sm" aria-live="polite" data-state={e.state}>
        <p className="text-muted-foreground">
          Version {e.version_number}
          {e.at && e.state === "done" ? `, checked ${moment(e.at)}` : ""}
        </p>
        {e.state === "queued" && <p>Your work is in the queue. You can leave this page.</p>}
        {e.state === "running" && <p>Your work is being compiled and tested now.</p>}
        {e.state === "delayed" && <p>The check couldn&apos;t be finished. That isn&apos;t a fault in your work, and it costs you no marks. Your teacher can start it again.</p>}
        {e.state === "done" && (
          <>
            {e.compiled === null ? (
              <p>Your work was checked.</p>
            ) : (
              <p className="flex items-center gap-2" data-testid="my-compile">
                <Badge variant={e.compiled ? "success" : "danger"}>{e.compiled ? "Compiled" : "Doesn't compile"}</Badge>
              </p>
            )}
            {e.message && (
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs" tabIndex={0} aria-label="What the compiler says">
                {e.message}
              </pre>
            )}
            {e.score !== null && (
              <p data-testid="my-score">
                <span className="text-lg font-bold tabular-nums">
                  {Number(e.score)} of {Number(e.out_of)}
                </span>{" "}
                <span className="text-muted-foreground">from the automatic tests</span>
              </p>
            )}
            {e.tests && e.tests.length > 0 && (
              <ul className="divide-y divide-border">
                {e.tests.map((t) => (
                  <li key={t.name} className="flex items-center justify-between gap-3 py-2" data-testid="my-test">
                    <span className="min-w-0 break-words">{t.name}</span>
                    <span className="flex shrink-0 items-center gap-2 tabular-nums">
                      <Badge variant={testStatus(t.status).tone}>{testStatus(t.status).label}</Badge>
                      {Number(t.marks)} of {Number(t.max)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {e.score === null && e.compiled !== false && <p className="text-muted-foreground">Results are shown when your teacher releases them.</p>}
          </>
        )}
      </div>
    </Panel>
  );
}
