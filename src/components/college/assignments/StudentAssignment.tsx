"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { LoadingState } from "@/components/ui/Loading";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { getDesign } from "@/features/chip-lab/projects/DesignRepository";
import { loadWorkspaceDraft, sameFileMap, workspaceDraftKey } from "@/features/chip-lab/workspace/workspace-storage";
import type { Db } from "@/lib/college/api";
import { asFiles, handedIn, handIn, lateBy, missingFiles, readVersion, span, startAssignment, stateOf, type Files, type MyAssignment, type MyVersion, type Version } from "@/lib/college/assignments";
import { courseHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { FeedbackTag } from "../grades/shared";
import { Dialog, Panel } from "../ui";
import { count, Textarea } from "../courses/shared";
import { MyEvaluations } from "./MyEvaluations";
import { Brief, Facts, FileViewer, Practice, rules, StateBadge, useServerNow } from "./shared";

/** The written answer, kept in this browser until it is handed in. */
const answerKey = (user: string, id: string) => `semitree.college.answer.${user}.${id}`;
const stored = {
  read: (k: string) => {
    try {
      return localStorage.getItem(k) ?? "";
    } catch {
      return "";
    }
  },
  write: (k: string, v: string) => {
    try {
      if (v) localStorage.setItem(k, v);
      else localStorage.removeItem(k);
    } catch {
      /* storage blocked: the answer lives as long as the page */
    }
  },
};

export function StudentAssignment({ db, userId, data, reload }: { db: Db; userId: string; data: MyAssignment; reload: () => Promise<void> }) {
  const { assignment: a, course, workspace, submission } = data;
  const now = useServerNow(data.now);
  const files = a.submission_format !== "text";
  const key = answerKey(userId, a.id);
  const [answer, setAnswer] = useState(() => stored.read(key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<{ version_number: number; submitted_at: string; is_late: boolean } | null>(null);
  const [viewing, setViewing] = useState<MyVersion | null>(null);
  useEffect(() => {
    // "Hand in" in Chip Lab leads here with the question already open.
    const q = new URLSearchParams(window.location.search);
    if (q.get("view") === "submit") {
      setAsking(true);
      q.delete("view");
      window.history.replaceState(window.history.state, "", `${window.location.pathname}?${q}`);
    }
  }, []);
  const closes = data.closes_at ? Date.parse(data.closes_at) : Infinity;
  const open = data.open && now <= closes;
  const late = !!a.due_at && now > Date.parse(a.due_at);
  const allowed = submission?.allowed ?? a.max_versions;
  const used = submission?.versions ?? 0;
  const left = Math.max(0, allowed - used);
  const state = stateOf({ versions: used, submission: submission?.status ?? null, started: !!workspace });
  const start = async () => {
    setBusy(true);
    setError(null);
    const r = await startAssignment(db, a.id);
    if (r.error !== null) {
      setBusy(false);
      return setError(r.error);
    }
    window.location.assign(designHref(r.data.design_id));
  };
  const startButton = files && (open || workspace) && (
    <Button className="w-full" variant={workspace && open && left > 0 ? "outline" : "primary"} disabled={busy} onClick={() => void start()} data-testid="start-assignment">
      {busy ? "Opening Chip Lab…" : workspace ? "Open in Chip Lab" : "Start Assignment"}
    </Button>
  );
  const canSubmit = open && left > 0 && (!files || !!workspace);
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="student-assignment" data-state={state}>
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={courseHref(course.id, "assignments")} className="hover:text-foreground hover:underline" data-testid="back-to-course">
            {course.code} {course.title}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{a.title}</h1>
          <StateBadge state={state} late={submission?.is_late} />
        </div>
        <p className="text-sm text-muted-foreground">{[data.type, data.topic].filter(Boolean).join(" · ")}</p>
      </div>
      {done && (
        <Alert variant="success" data-testid="handed-in">
          Version {done.version_number} is handed in, {moment(done.submitted_at)}
          {done.is_late ? ", marked as late" : ""}. Later changes to your code don&apos;t change it.
        </Alert>
      )}
      {submission?.status === "returned" && (
        <Alert variant="warning" data-testid="returned">
          <p className="font-medium">Your teacher asks for changes.</p>
          <p className="mt-1 whitespace-pre-line break-words">{submission.return_note}</p>
          <p className="mt-1">{open ? "Change your work and hand it in again." : "The last date is over. Ask your teacher to extend it."}</p>
        </Alert>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6 lg:order-2">
          <Panel title="Your work" testId="your-work">
            <div className="space-y-4">
              <p className="text-sm font-medium" data-testid="time-left">
                {!data.open
                  ? "This assignment is closed."
                  : !open
                    ? "The time is over."
                    : !a.due_at
                      ? "There is no due date."
                      : late
                        ? `The due date is over. Late work is accepted for another ${span(closes - now)}.`
                        : `${span(Date.parse(a.due_at) - now)} left`}
              </p>
              <Facts rows={rules(a, allowed)} />
              <p className="text-sm text-muted-foreground" data-testid="attempts-left">
                {used === 0 ? "You haven't handed in anything yet." : left === 0 ? "You have used all your attempts." : `${count(left, "attempt")} left.`}
              </p>
              <div className="space-y-2">
                {startButton}
                {canSubmit && (
                  <Button className="w-full" onClick={() => setAsking(true)} data-testid="submit-assignment">
                    {used > 0 ? "Submit a new version" : "Submit"}
                  </Button>
                )}
              </div>
              {files && (
                <p className="text-xs text-muted-foreground">
                  {workspace ? `Your working copy was saved ${moment(workspace.saved_at)}. It is kept apart from your saved designs.` : "It opens in Chip Lab as your own working copy, apart from your saved designs."}
                </p>
              )}
            </div>
          </Panel>
          <MyEvaluations db={db} assignment={a.id} versions={data.versions.length} />
          <Panel title="Marks and feedback" testId="results">
            {!data.released ? (
              <p className="text-sm text-muted-foreground">{used > 0 ? "Not released yet." : "You see them here once your teacher releases them."}</p>
            ) : (
              <div className="space-y-4">
                <p className="text-2xl font-bold tabular-nums" data-testid="marks">
                  {data.marks === null ? <span className="text-base font-normal text-muted-foreground">No marks for you</span> : `${Number(data.marks)} of ${Number(a.max_marks)}`}
                </p>
                {data.feedback.map((f) => {
                  const v = data.versions.find((x) => x.id === f.version_id);
                  return (
                    <div key={f.id} className="text-sm" data-testid="feedback">
                      <FeedbackTag f={f} />
                      <p className="whitespace-pre-line break-words">{f.body}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {moment(f.at)}
                        {v ? `, about version ${v.version_number}` : ""}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
          <Panel title="Handed in" testId="history">
            {data.versions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet. Every version you hand in is listed here.</p>
            ) : (
              <ul className="divide-y divide-border">
                {data.versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0" data-testid="version">
                    <div>
                      <p className="font-medium">
                        Version {v.version_number}
                        {v.is_late && <span className="font-normal text-warning"> late</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">{moment(v.submitted_at)}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setViewing(v)}>
                      View
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="min-w-0 space-y-6">
          <Brief a={a} />
          {a.submission_format !== "files" && (
            <Panel title="Your answer" testId="answer">
              <Textarea
                label="Written answer"
                rows={8}
                maxLength={100000}
                value={answer}
                disabled={!open || left === 0}
                help="Kept in this browser until you hand it in."
                onChange={(e) => {
                  setAnswer(e.target.value);
                  stored.write(key, e.target.value);
                }}
              />
            </Panel>
          )}
        </div>
      </div>
      <Dialog open={asking && canSubmit} onClose={() => setAsking(false)} title={`Submit version ${used + 1}?`} testId="submit-dialog">
        <SubmitQuestion
          db={db}
          userId={userId}
          data={data}
          answer={a.submission_format === "files" ? "" : answer}
          late={late}
          now={now}
          left={left}
          onClose={() => setAsking(false)}
          onDone={(r) => {
            setAsking(false);
            setDone(r);
            stored.write(key, "");
            setAnswer("");
            void reload();
            window.scrollTo({ top: 0 });
          }}
        />
      </Dialog>
      <Dialog open={viewing !== null} onClose={() => setViewing(null)} title={`Version ${viewing?.version_number ?? ""}`} wide testId="version-dialog">
        {viewing && <VersionView db={db} v={viewing} name={a.title} />}
      </Dialog>
    </Container>
  );
}

/** Shows exactly what is about to be handed in, read again from the account at this moment. */
function SubmitQuestion({ db, userId, data, answer, late, now, left, onClose, onDone }: { db: Db; userId: string; data: MyAssignment; answer: string; late: boolean; now: number; left: number; onClose: () => void; onDone: (r: { version_number: number; submitted_at: string; is_late: boolean }) => void }) {
  const { assignment: a, workspace } = data;
  const wantsFiles = a.submission_format !== "text";
  const design = workspace?.design_id;
  const [work, setWork] = useState<{ files: Files; revision: number; savedAt: string; unsaved: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!wantsFiles || !design) return;
    let live = true;
    void (async () => {
      const [{ data: d }, draft] = await Promise.all([getDesign(db, design), loadWorkspaceDraft(workspaceDraftKey(userId, design)).catch(() => null)]);
      if (!live) return;
      if (!d) return setError("Your working copy couldn't be read. Close this and try again.");
      const files = asFiles(d.files);
      setWork({ files, revision: d.revision, savedAt: d.updated_at, unsaved: !!draft && !sameFileMap(draft.files, files) });
    })();
    return () => {
      live = false;
    };
  }, [db, userId, wantsFiles, design]);
  if (wantsFiles && !work && !error) return <LoadingState label="Reading your working copy…" />;
  const missing = work ? missingFiles(a.submission_files, work.files) : [];
  const going = work ? handedIn(a.submission_files, Object.keys(work.files)).sort() : [];
  const staying = work ? Object.keys(work.files).filter((f) => !going.includes(f)) : [];
  const same = !!work && sameFileMap(work.files, asFiles(a.starter_files));
  const noAnswer = a.submission_format !== "files" && !answer.trim();
  const off = lateBy(a.due_at, new Date(now).toISOString(), Number(a.late_penalty), Number(a.max_marks));
  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await handIn(db, a.id, work?.revision ?? null, answer);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    onDone(r.data);
  };
  return (
    <div className="space-y-4 text-sm">
      {work?.unsaved && design && (
        <Alert variant="warning" data-testid="unsaved">
          <p>This browser has changes that aren&apos;t saved to your account yet. They would be left out.</p>
          <ButtonLink size="sm" variant="outline" className="mt-2" href={designHref(design)}>
            Open Chip Lab and save
          </ButtonLink>
        </Alert>
      )}
      {missing.length > 0 && <Alert variant="danger" data-testid="missing">Missing or empty: {missing.join(", ")}. This assignment asks for {missing.length === 1 ? "this file" : "these files"} by name.</Alert>}
      {noAnswer && <Alert variant="danger">Write your answer on the page first.</Alert>}
      {same && <Alert variant="warning">Your files are the same as the starter files.</Alert>}
      {late && (
        <Alert variant="warning">
          The due date is over, so this is marked as late.{off.off > 0 && ` The rule takes off ${off.off} of ${Number(a.max_marks)} marks.`}
        </Alert>
      )}
      {work && (
        <div>
          <p className="font-medium">These files are handed in, as saved {moment(work.savedAt)}:</p>
          <ul className="mt-1 space-y-0.5 font-mono text-xs" data-testid="going">
            {going.map((f) => (
              <li key={f}>
                {f} <span className="text-muted-foreground">{f === "chiplab.project.json" ? "(project settings)" : count(work.files[f].split("\n").length, "line")}</span>
              </li>
            ))}
          </ul>
          {staying.length > 0 && <p className="mt-2 text-muted-foreground">Not handed in: {staying.join(", ")}</p>}
        </div>
      )}
      {answer.trim() && <p className="line-clamp-6 whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3">{answer}</p>}
      <p className="text-muted-foreground">
        You can&apos;t change or take back a version. {left === 1 ? "This is your last attempt." : `After this one, ${count(left - 1, "attempt")} left.`}
      </p>
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Go back
        </Button>
        <Button disabled={busy || missing.length > 0 || noAnswer || (wantsFiles && !work)} onClick={() => void send()} data-testid="confirm-submit">
          {busy ? "Submitting…" : "Submit now"}
        </Button>
      </div>
    </div>
  );
}

function VersionView({ db, v, name }: { db: Db; v: MyVersion; name: string }) {
  const [full, setFull] = useState<Version | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readVersion(db, v.id).then((r) => {
      if (!live) return;
      setFull(r.data);
      setError(r.error ?? (r.data ? null : "This version couldn't be found."));
    });
    return () => {
      live = false;
    };
  }, [db, v.id]);
  if (error) return <Alert variant="danger">{error}</Alert>;
  if (!full) return <LoadingState label="Loading the version…" />;
  const files = asFiles(full.files);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Handed in {moment(full.submitted_at)}
        {full.is_late ? ", late" : ""}. It can&apos;t be changed.
      </p>
      {full.answer_text && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-sm">{full.answer_text}</p>}
      {Object.keys(files).length > 0 && <FileViewer files={files} name={`${name} version ${full.version_number}`} testId="version-files" />}
      {v.practice_run && (
        <div>
          <p className="text-sm font-medium">Your last simulation before that</p>
          <Practice run={v.practice_run} />
        </div>
      )}
    </div>
  );
}
