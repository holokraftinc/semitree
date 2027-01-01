"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { createCode, listCodes, revokeCode, showCode, type JoinCode } from "@/lib/college/courses";
import { joinLink } from "@/lib/college/routes";
import { day } from "@/lib/college/text";
import { ConfirmDialog, CopyButton, Dialog, Panel, useLoad } from "../ui";
import { Check, count, sectionOptions, type CourseProps } from "./shared";

export function CodesPanel(props: CourseProps) {
  const { db, course, sections, institution } = props;
  const { notify } = useAuth();
  const { data, error, reload } = useLoad(() => listCodes(db, course.id), course.id);
  const [making, setMaking] = useState(false);
  const [ending, setEnding] = useState<JoinCode | null>(null);
  const closed = institution?.join_codes_enabled === false;
  const who = institution?.email_domain ? `Students of your college, and anyone with an address at @${institution.email_domain}, can use one.` : "Students who already belong to your college can use one. Others are asked to get an invitation from the college first.";
  return (
    <Panel
      title="Joining codes"
      intro={closed ? undefined : who}
      testId="codes"
      action={
        !closed && (
          <Button size="sm" variant="outline" onClick={() => setMaking(true)} data-testid="new-code">
            Make a code
          </Button>
        )
      }
    >
      {closed ? (
        <p className="text-sm text-muted-foreground">Your college has switched joining codes off. Add your students from the college&apos;s list instead.</p>
      ) : (
        <>
          {course.status === "draft" && <p className="mb-3 text-sm text-muted-foreground">Codes start to work when the course is published.</p>}
          {error && <Alert variant="danger">{error}</Alert>}
          {data?.length === 0 && <p className="text-sm text-muted-foreground">No code is open.</p>}
          <ul className="divide-y divide-border">
            {data?.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0" data-testid="code-row">
                <div>
                  <p className="font-mono text-lg font-semibold tracking-wider" data-testid="code">
                    {showCode(c.code)}
                  </p>
                  <p className="text-muted-foreground">
                    {c.section_id ? `Section ${sections.find((s) => s.id === c.section_id)?.name ?? ""}` : "Whole course"}, until {day(c.expires_at)}. {c.max_uses ? `Used ${c.uses} of ${count(c.max_uses, "time")}.` : `Used ${count(c.uses, "time")}.`}
                    {c.requires_approval && " You accept each student."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={showCode(c.code)} label="Copy code" />
                  <CopyButton text={joinLink(window.location.origin, c.code)} />
                  <Button size="sm" variant="ghost" onClick={() => setEnding(c)}>
                    Switch off
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <Dialog open={making} onClose={() => setMaking(false)} title="Make a joining code" testId="code-dialog">
        <NewCode
          {...props}
          done={() => {
            setMaking(false);
            notify("The code is ready.");
            void reload();
          }}
        />
      </Dialog>
      <ConfirmDialog
        open={ending !== null}
        onClose={() => setEnding(null)}
        title={`Switch off ${ending ? showCode(ending.code) : ""}?`}
        confirm="Switch it off"
        run={async () => {
          const r = await revokeCode(db, ending!.id);
          if (r.error === null) void reload();
          return r.error;
        }}
      >
        Nobody can join with it any more. Students who already joined stay in the course.
      </ConfirmDialog>
    </Panel>
  );
}

function NewCode({ done, ...props }: CourseProps & { done: () => void }) {
  const options = sectionOptions(props, "manage_enrolments", "The whole course, without a section");
  const [section, setSection] = useState(options.find((o) => o.value)?.value ?? "");
  const [days, setDays] = useState("30");
  const [approval, setApproval] = useState(true);
  const [uses, setUses] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const n = uses ? Number(uses) : null;
        if (n !== null && (!Number.isInteger(n) || n < 1 || n > 5000)) return setError("How many students: a number from 1 to 5,000, or nothing.");
        setBusy(true);
        const r = await createCode(props.db, props.course.id, { section: section || null, days: Number(days), approval, uses: n });
        setBusy(false);
        if (r.error !== null) return setError(r.error);
        done();
      }}
    >
      <Select label="For" name="section" value={section} options={options} onChange={(e) => setSection(e.target.value)} />
      <Select label="Works for" name="days" value={days} options={[["1", "1 day"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["180", "180 days"]].map(([value, label]) => ({ value, label }))} onChange={(e) => setDays(e.target.value)} />
      <Input label="For how many students" name="uses" type="number" min={1} max={5000} value={uses} help="Leave it empty for no limit." onChange={(e) => setUses(e.target.value)} />
      <Check label="I accept each student myself" help="Otherwise whoever has the code is in the course straight away." checked={approval} onChange={(e) => setApproval(e.target.checked)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-code">
        {busy ? "Making it…" : "Make the code"}
      </Button>
    </form>
  );
}
