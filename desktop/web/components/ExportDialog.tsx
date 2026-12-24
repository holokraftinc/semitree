"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { saveBlob, saveOpenWork } from "@/features/chip-lab/platform/device";
import { PROJECT_FILE } from "@/features/chip-lab/workspace/project-files";
import type { RunListRow } from "@/features/chip-lab/workspace/run-history";
import { call, messageOf } from "../lib/bridge";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** A project out as an ordinary ZIP, or one of its files. */
export function ExportDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (text: string) => void }) {
  const [paths, setPaths] = useState<Record<string, string> | null>(null);
  const [runs, setRuns] = useState<RunListRow[]>([]);
  const [others, setOthers] = useState(0);
  const [choices, setChoices] = useState({ config: true, others: true, results: [] as string[] });
  const [one, setOne] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void (async () => {
      try {
        // What is on the screen is what goes out.
        if (!(await saveOpenWork())) setError("Your latest edits couldn't be saved, so the export has the last saved copy.");
        setPaths((await call<{ files: Record<string, string> }>("get_project", { id })).files);
        setRuns((await call<RunListRow[]>("list_runs", { project: id, limit: 20 })).filter((r) => r.log_path));
        setOthers((await call<unknown[]>("other_files", { id })).length);
      } catch (e) {
        setError(messageOf(e));
      }
    })();
  }, [id]);
  const box = "h-4 w-4 accent-[rgb(var(--brand))]";
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await call<boolean>("export_project", { id, choices })) {
        onDone("Exported the project.");
        onClose();
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const list = Object.keys(paths ?? {}).filter((p) => p !== PROJECT_FILE);
  return (
    <Dialog open onClose={onClose} title="Export" testId="mac-export">
      <div className="space-y-4 text-sm">
        {error && <Alert variant="danger">{error}</Alert>}
        <section className="space-y-2">
          <h3 className="font-semibold">The whole project, as a ZIP</h3>
          <p className="text-muted-foreground">All its source files in their folders, with a readable list of what is inside (semitree-export.json). Any computer can open it, and Chip Lab can import it again. A Git repository is not put in it.</p>
          {paths && PROJECT_FILE in paths && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className={box} checked={choices.config} onChange={(e) => setChoices({ ...choices, config: e.target.checked })} data-testid="export-config" />
              Chip Lab&apos;s settings ({PROJECT_FILE})
            </label>
          )}
          {others > 0 && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className={box} checked={choices.others} onChange={(e) => setChoices({ ...choices, others: e.target.checked })} data-testid="export-others" />
              Other files in the folder ({others})
            </label>
          )}
          {runs.length > 0 && (
            <details data-testid="export-results">
              <summary className="cursor-pointer">Results to include ({choices.results.length})</summary>
              <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto pl-4">
                {runs.map((r) => (
                  <li key={r.id}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className={box}
                        data-testid="export-result"
                        checked={choices.results.includes(r.id)}
                        onChange={(e) => setChoices({ ...choices, results: e.target.checked ? [...choices.results, r.id] : choices.results.filter((x) => x !== r.id) })}
                      />
                      {r.kind === "simulate" ? "Simulation" : "Compile"} of {when(r.created_at)}, {r.status}
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <Button onClick={() => void save()} disabled={!paths || busy} data-testid="export-go">
            Export ZIP…
          </Button>
        </section>
        {list.length > 0 && (
          <section className="space-y-2 border-t border-border pt-4">
            <h3 className="font-semibold">One file</h3>
            <div className="flex gap-2">
              <select value={one || list[0]} onChange={(e) => setOne(e.target.value)} aria-label="File to save" className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm">
                {list.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <Button
                variant="outline"
                onClick={() => {
                  const p = one || list[0];
                  saveBlob(p.split("/").pop()!, new Blob([paths![p]], { type: "text/plain" }));
                }}
                data-testid="export-one"
              >
                Save file…
              </Button>
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
