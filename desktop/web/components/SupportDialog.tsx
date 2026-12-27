"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { call, messageOf } from "../lib/bridge";

interface Job {
  job: string;
  kind: string;
  startedAt: string;
  end: string;
}

/** A report for Semitree's support. It is shown whole, and only saved in a file after the person has said that they read it. */
export function SupportDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (text: string) => void }) {
  const [steps, setSteps] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [job, setJob] = useState("");
  const [report, setReport] = useState<string | null>(null);
  const [read, setRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void call<{ recent: Job[] }>("engine_jobs").then((j) => setJobs(j.recent), () => {}), []);
  const fail = (e: unknown) => setError(messageOf(e));
  const change = (f: () => void) => (f(), setReport(null), setRead(false));
  return (
    <Dialog open onClose={onClose} title="Report a problem" wide testId="support">
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          This makes a text file about the app and this Mac that you can send to Semitree. It has no source code, results, project or file names, addresses, passwords or tokens. Chip Lab doesn&apos;t send it anywhere: you see all of it first, and then choose where to save it.
        </p>
        {error && <Alert variant="danger">{error}</Alert>}
        <label className="block">
          <span className="font-medium">What did you do, and what happened?</span> <span className="text-muted-foreground">(You can leave this empty. It goes in as you write it, so leave out names you want to keep private.)</span>
          <textarea rows={4} maxLength={4000} value={steps} onChange={(e) => change(() => setSteps(e.target.value))} className="mt-1 w-full rounded-lg border border-input bg-background p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="support-steps" />
        </label>
        {jobs.length > 0 && (
          <label className="block">
            <span className="font-medium">Is it about one of these runs?</span>
            <select value={job} onChange={(e) => change(() => setJob(e.target.value))} className="mt-1 block w-full rounded-md border border-input bg-background px-2 py-1" data-testid="support-job">
              <option value="">No, or I don&apos;t know</option>
              {jobs.map((j) => (
                <option key={j.job} value={j.job}>
                  {new Date(j.startedAt).toLocaleTimeString("en-IN", { timeStyle: "medium" })}: {j.kind}, {j.end}
                </option>
              ))}
            </select>
          </label>
        )}
        {report === null ? (
          <Button size="sm" onClick={() => void call<string>("diagnostics_preview", { steps, job: job || null }).then((r) => (setReport(r), setError(null)), fail)} data-testid="support-preview">
            Show me the report
          </Button>
        ) : (
          <>
            <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs" data-testid="support-report">
              {report}
            </pre>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" data-testid="support-read" />I have read the report, and it may be saved in a file.
            </label>
            <Button size="sm" disabled={!read} onClick={() => void call<boolean>("diagnostics_save").then((saved) => saved && (onSaved("The report is saved. Nothing was sent."), onClose()), fail)} data-testid="support-save">
              Save the report…
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}
