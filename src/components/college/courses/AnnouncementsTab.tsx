"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { can, canSomewhere, deleteAnnouncement, listAnnouncements, saveAnnouncement, type Announcement } from "@/lib/college/courses";
import { moment } from "@/lib/college/text";
import { ConfirmDialog, Dialog, FilterSelect, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { Check, SectionBadge, sectionOptions, Textarea, type CourseProps } from "./shared";

export function AnnouncementsTab(props: CourseProps) {
  const { db, course, sections, rights } = props;
  const { notify } = useAuth();
  const { data, error, reload } = useLoad(() => listAnnouncements(db, course.id), course.id);
  const manage = canSomewhere(rights, "manage_announcements");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [section, setSection] = useState("");
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const [deleting, setDeleting] = useState<Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!data) return error ? <ErrorState title="The announcements couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading announcements…" />;
  const shown = data.filter((a) => (status ? a.status === status : a.status !== "archived" || !!q) && (!section || a.section_id === section) && `${a.title} ${a.body}`.toLowerCase().includes(q.toLowerCase()));
  const to = async (a: Announcement, s: string, said: string) => {
    setBusy(true);
    const r = await saveAnnouncement(db, course, a.id, { status: s });
    setBusy(false);
    setProblem(r.error);
    if (r.error === null) notify(said);
    void reload();
  };
  return (
    <Panel
      title="Announcements"
      testId="announcements"
      action={
        manage && (
          <Button size="sm" onClick={() => setEditing("new")} data-testid="add-announcement">
            Write an announcement
          </Button>
        )
      }
    >
      {problem && (
        <Alert variant="danger" className="mb-4">
          {problem}
        </Alert>
      )}
      {data.length === 0 ? (
        <EmptyState title="No announcements yet" description={manage ? "Tell your students about a changed room, a test or new materials." : undefined} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            <SearchBox label="Search announcements" onSearch={setQ} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={["published", "draft", "archived"].map((s) => ({ value: s, label: { published: "Published", draft: "Draft", archived: "Archived" }[s]! }))} />
            {sections.length > 0 && <FilterSelect label="Section" value={section} onChange={setSection} options={sections.map((s) => ({ value: s.id, label: s.name }))} />}
          </div>
          {shown.length === 0 && <EmptyState title="No announcements match" description="Archived ones are under Status: Archived." />}
          <ul className="space-y-3">
            {shown.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-4 text-sm" data-testid="announcement">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="min-w-0 break-words text-base font-semibold">{a.title}</h3>
                  {a.section_id && <SectionBadge name={sections.find((s) => s.id === a.section_id)?.name} />}
                  {a.status !== "published" && <StatusBadge status={a.status} />}
                </div>
                <p className="text-xs text-muted-foreground">{a.published_at && a.status !== "draft" ? `Published ${moment(a.published_at)}` : `Written ${moment(a.created_at)}`}</p>
                {a.body && <p className="mt-2 whitespace-pre-line break-words">{a.body}</p>}
                {can(rights, "manage_announcements", a.section_id) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {a.status !== "published" && (
                      <Button size="sm" disabled={busy} onClick={() => void to(a, "published", "The announcement is published.")}>
                        Publish
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setEditing(a)}>
                      Edit
                    </Button>
                    {a.status === "published" && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void to(a, "archived", "The announcement is archived. Students don't see it any more.")} data-testid="archive">
                        Archive
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(a)}>
                      Delete
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Write an announcement" : "Edit the announcement"} testId="announcement-dialog">
        {editing && (
          <AnnouncementForm
            {...props}
            announcement={editing === "new" ? null : editing}
            done={() => {
              setEditing(null);
              notify("Saved.");
              void reload();
            }}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.title ?? ""}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteAnnouncement(db, deleting!.id);
          if (r.error === null) void reload();
          return r.error;
        }}
      >
        This can&apos;t be undone. To keep it for yourself, archive it instead.
      </ConfirmDialog>
    </Panel>
  );
}

function AnnouncementForm({ announcement: a, done, ...props }: CourseProps & { announcement: Announcement | null; done: () => void }) {
  const options = sectionOptions(props, "manage_announcements", "Everybody in the course");
  if (a?.section_id && !options.some((o) => o.value === a.section_id)) options.push({ value: a.section_id, label: `Section ${props.sections.find((s) => s.id === a.section_id)?.name ?? ""}` });
  const [title, setTitle] = useState(a?.title ?? "");
  const [body, setBody] = useState(a?.body ?? "");
  const [section, setSection] = useState(a ? (a.section_id ?? "") : (options[0]?.value ?? ""));
  const [open, setOpen] = useState(a ? a.status === "published" : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return setError("Enter a title.");
        setBusy(true);
        // Editing an archived announcement leaves it archived, unless it is to be published again.
        const status = open ? "published" : a?.status === "archived" ? "archived" : "draft";
        const r = await saveAnnouncement(props.db, props.course, a?.id ?? null, { title: title.trim(), body: body.trim(), section_id: section || null, status });
        setBusy(false);
        if (r.error !== null) return setError(r.error);
        done();
      }}
    >
      <Input label="Title" name="title" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea label="Text" name="body" rows={6} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
      {(props.sections.length > 0 || options.length > 1) && <Select label="For" name="section" value={section} options={options} onChange={(e) => setSection(e.target.value)} />}
      <Check label="Publish it" help="Its students see it straight away, on their dashboard and in the course." checked={open} onChange={(e) => setOpen(e.target.checked)} name="publish" />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-announcement">
        {busy ? "Saving…" : "Save the announcement"}
      </Button>
    </form>
  );
}
