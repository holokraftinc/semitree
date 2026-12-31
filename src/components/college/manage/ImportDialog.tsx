"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Loading";
import { importStudents, mailInvitations, type ImportReport, type MailResult, type ReportRow } from "@/lib/college/api";
import { MAX_BYTES, readClassList, sampleCsv, toCsv, type ImportRow } from "@/lib/college/csv";
import { invitationLink } from "@/lib/college/routes";
import { academicYear } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { Dialog, DownloadButton } from "../ui";

const RESULT: Record<ReportRow["result"], [string, "success" | "warning" | "danger"]> = {
  ready: ["Ready", "success"],
  invited: ["Invited", "success"],
  duplicate: ["Duplicate, left out", "warning"],
  error: ["Error, left out", "danger"],
};
const SHOWN = 100;

/**
 * A class list in three steps: choose the file, look at the preview, confirm. The database checks every row, twice: for the
 * preview and again for the import. Only rows without a problem are invited, always as students, and the report lists every row.
 */
export function ImportDialog({ open, onClose, college }: { open: boolean; onClose: () => void; college: College }) {
  const { db, institution, departments } = college;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [only, setOnly] = useState<"all" | "problems">("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "checking" | "importing">("");
  const [mail, setMail] = useState<{ state: MailResult | "sending"; done: number; sent: string[] } | null>(null);
  // Before the first paint: what is typed into the open form must not be replaced by this.
  useLayoutEffect(() => {
    if (!open) return;
    setRows([]);
    setIgnored([]);
    setReport(null);
    setError(null);
    setBusy("");
    setMail(null);
    setOnly("all");
  }, [open]);

  const choose = async (f: File) => {
    setError(null);
    setReport(null);
    setFile(f.name);
    if (f.size > MAX_BYTES) return setError("This file is larger than 1 MB. Split the list.");
    const list = readClassList(await f.text());
    if (list.error) return setError(list.error);
    setBusy("checking");
    const r = await importStudents(db, institution.id, list.rows, false);
    setBusy("");
    if (r.error !== null) return setError(r.error);
    setRows(list.rows);
    setIgnored(list.ignored);
    setReport(r.data);
    setOnly(r.data.ready < r.data.total ? "problems" : "all");
  };
  const confirm = async () => {
    setError(null);
    setBusy("importing");
    const r = await importStudents(db, institution.id, rows, true);
    setBusy("");
    if (r.error !== null) return setError(`Nobody was invited. ${r.error}`);
    setReport(r.data);
    setOnly("all");
    const tokens = r.data.rows.flatMap((x) => (x.token ? [x.token] : []));
    if (!tokens.length) return;
    setMail({ state: "sending", done: 0, sent: [] });
    const m = await mailInvitations(db, tokens, (done) => setMail({ state: "sending", done, sent: [] }));
    setMail({ state: m.result, done: m.sent.length, sent: m.sent });
  };

  const done = report?.committed;
  const invited = report?.rows.filter((r) => r.result === "invited") ?? [];
  const unsent = invited.filter((r) => !mail?.sent.includes(r.id!));
  const list = report?.rows.filter((r) => only === "all" || r.messages.length) ?? [];
  const n = (x: number) => x.toLocaleString("en-IN");
  const students = (x: number) => `${n(x)} ${x === 1 ? "student" : "students"}`;

  return (
    <Dialog open={open} onClose={() => busy !== "importing" && mail?.state !== "sending" && onClose()} title={done ? "Import report" : report ? "Check the list" : "Import students from a CSV file"} wide testId="import-dialog">
      <div className="space-y-4 text-sm">
        {!report && (
          <>
            <p className="text-muted-foreground">
              Each student gets an invitation and joins with their own account. You see every problem before anybody is invited. Up to 1,000 students in one file.
            </p>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left">
                <caption className="sr-only">Columns of the file</caption>
                <thead className="bg-muted/50">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Column</th>
                    <th scope="col" className="px-3 py-2 font-medium">What to write</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(
                    [
                      ["email", "Required. The address the student signs in with."],
                      ["name", "Required."],
                      ["roll_number", "Optional. Each one only once."],
                      ["department", `${college.whole ? "Optional" : "Required"}. The code${departments.length ? `, such as ${departments[0].code}` : ""}.`],
                      ["academic_year", "Optional, like 2026-27."],
                    ] as const
                  ).map(([c, t]) => (
                    <tr key={c}>
                      <th scope="row" className="px-3 py-2 font-mono text-xs font-normal">{c}</th>
                      <td className="px-3 py-2 text-muted-foreground">{t}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {busy === "checking" && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner label="Checking" /> Checking {file}…
          </p>
        )}
        {error && (
          <Alert variant="danger" title={report ? undefined : `${file || "The file"} can't be imported`} data-testid="import-error">
            {error}
          </Alert>
        )}

        {report && (
          <div className="space-y-4" data-testid="import-report" data-committed={report.committed}>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {(
                [
                  [done ? "Invited" : "Ready to invite", report.ready, "text-success"],
                  ["Duplicates", report.duplicates, "text-warning"],
                  ["Errors", report.errors, "text-danger"],
                ] as const
              ).map(([label, count, tone]) => (
                <div key={label} className="rounded-lg border border-border p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={`text-xl font-bold tabular-nums ${tone}`}>{n(count)}</dd>
                </div>
              ))}
            </dl>
            {done ? (
              <Alert variant={report.ready === report.total ? "success" : "warning"}>
                {report.ready === 0 ? "Nobody was invited." : `${students(report.ready)} invited.`}
                {report.ready < report.total && ` ${students(report.total - report.ready)} left out: the reasons are below. Correct those rows and import them again; those already invited are recognised.`}
              </Alert>
            ) : (
              report.ready < report.total && (
                <Alert variant="warning">
                  {report.ready ? `If you go on, ${students(report.ready)} will be invited and ${students(report.total - report.ready)} left out. Or correct the file and choose it again.` : "No row can be invited. Correct the file and choose it again."}
                </Alert>
              )
            )}
            {ignored.length > 0 && !done && (
              <Alert variant="neutral">
                Not used: {ignored.map((c) => `“${c}”`).join(", ")}. Everybody in the file is invited as a student, whatever a column says.
              </Alert>
            )}
            {mail && (
              <div data-testid="import-mail" data-state={mail.state}>
                {mail.state === "sending" && (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Spinner label="Sending" /> Emailing the invitations: {n(mail.done)} of {n(invited.length)}. Keep this window open.
                  </p>
                )}
                {mail.state === "sent" && <Alert variant="success">All {n(invited.length)} invitations were emailed.</Alert>}
                {(mail.state === "not_set_up" || mail.state === "failed") && (
                  <Alert variant="warning" title={mail.state === "failed" ? `${n(unsent.length)} invitations couldn't be emailed` : "Email isn't set up on Semitree yet"}>
                    <p>The invitations are open. Download the links now and send each student their own: they can&apos;t be shown again. A link works only for the address beside it.</p>
                    <div className="mt-3">
                      <DownloadButton name="invitation-links.csv" testId="download-links" variant="primary" text={() => toCsv([["email", "name", "roll_number", "invitation_link"], ...unsent.map((r) => [r.email, r.name, r.roll_number, invitationLink(window.location.origin, r.token!)])])}>
                        Download the links
                      </DownloadButton>
                    </div>
                  </Alert>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Rows to show" className="flex gap-1.5">
                {(["all", "problems"] as const).map((k) => (
                  <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)} className={`rounded-full border px-3 py-1 ${only === k ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted"}`}>
                    {k === "all" ? `All rows (${n(report.total)})` : `Left out (${n(report.total - report.ready)})`}
                  </button>
                ))}
              </div>
              <DownloadButton
                name={done ? "import-report.csv" : "import-preview.csv"}
                testId="download-report"
                text={() => toCsv([["row", "email", "name", "roll_number", "department", "academic_year", "result", "reason"], ...report.rows.map((r) => [r.line, r.email, r.name, r.roll_number, r.department, r.academic_year, RESULT[r.result][0], r.messages.join(" ")])])}
              >
                Download the report
              </DownloadButton>
            </div>
            <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border" tabIndex={0} aria-label="Rows of the file">
              {list.length === 0 && <li className="p-3 text-muted-foreground">No row was left out.</li>}
              {list.slice(0, SHOWN).map((r) => (
                <li key={r.line} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 p-3" data-testid="import-row" data-result={r.result}>
                  <div className="min-w-0">
                    <p className="break-words">
                      <span className="text-muted-foreground">Row {r.line}</span> <span className="font-medium">{r.name || "No name"}</span> <span className="break-all text-muted-foreground">{r.email}</span>
                    </p>
                    {r.messages.map((m) => (
                      <p key={m} className="text-muted-foreground">
                        {m}
                      </p>
                    ))}
                  </div>
                  <Badge variant={RESULT[r.result][1]}>{RESULT[r.result][0]}</Badge>
                </li>
              ))}
              {list.length > SHOWN && <li className="p-3 text-muted-foreground">And {n(list.length - SHOWN)} more. Download the report to see every row.</li>}
            </ul>
          </div>
        )}

        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="CSV file"
          data-testid="csv-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void choose(f);
          }}
        />
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {!done && report && report.ready > 0 && (
            <Button onClick={() => void confirm()} disabled={busy !== ""} data-testid="confirm-import">
              {busy === "importing" ? "Inviting…" : `Invite ${students(report.ready)}`}
            </Button>
          )}
          {!done && (
            <Button variant={report ? "outline" : "primary"} disabled={busy !== ""} onClick={() => input.current?.click()}>
              {report ? "Choose another file" : "Choose the file"}
            </Button>
          )}
          {!report && (
            <DownloadButton name="students-sample.csv" testId="download-sample" text={() => sampleCsv(departments.filter((d) => d.status === "active").map((d) => d.code), academicYear())}>
              Download a sample
            </DownloadButton>
          )}
          {done && (
            <Button disabled={mail?.state === "sending"} onClick={onClose} data-testid="import-done">
              Done
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
