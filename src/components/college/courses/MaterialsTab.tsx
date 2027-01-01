"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import type { Answer, Db } from "@/lib/college/api";
import { CATEGORIES, categoryLabel, deleteMaterial } from "@/lib/college/course-files";
import { can, canSomewhere, deleteTopic, listMaterials, listTopics, orderTopics, saveMaterial, saveTopic, type Material, type Topic } from "@/lib/college/courses";
import { ConfirmDialog, Dialog, FilterSelect, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { MaterialBody, matches } from "./MaterialBody";
import { MaterialForm } from "./MaterialForm";
import { Check, SectionBadge, Textarea, type CourseProps } from "./shared";

export interface Contents {
  topics: Topic[];
  materials: Material[];
}
export async function loadContents(db: Db, course: string): Promise<Answer<Contents>> {
  const [t, m] = await Promise.all([listTopics(db, course), listMaterials(db, course)]);
  if (t.error !== null) return t;
  if (m.error !== null) return m;
  return { data: { topics: t.data, materials: m.data }, error: null };
}

export function MaterialsTab(props: CourseProps) {
  const { db, course, sections, rights } = props;
  const { notify } = useAuth();
  const { data, error, reload } = useLoad(() => loadContents(db, course.id), course.id);
  const manage = canSomewhere(rights, "manage_resources");
  const topicsMine = rights.course.includes("manage_resources");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [topic, setTopic] = useState<Topic | "new" | null>(null);
  const [material, setMaterial] = useState<{ edit: Material | null; topic: string } | null>(null);
  const [gone, setGone] = useState<{ topic?: Topic; material?: Material } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!data) return error ? <ErrorState title="The materials couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading materials…" />;
  const { topics, materials } = data;
  const act = async (work: () => Promise<{ error: string | null }>, said?: string) => {
    setBusy(true);
    setProblem(null);
    const r = await work();
    if (r.error !== null) setProblem(r.error);
    else if (said) notify(said);
    await reload();
    setBusy(false);
  };
  const move = (i: number, by: number) => {
    const ids = topics.map((t) => t.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    void act(() => orderTopics(db, course.id, ids));
  };
  const filtered = !!(q || type || status);
  const shown = materials.filter((m) => matches(m, q) && (!type || m.category === type || (m.category === null && m.kind === type)) && (!status || m.status === status));
  const groups: Array<{ topic: Topic | null; items: Material[] }> = [
    ...topics.map((t) => ({ topic: t, items: shown.filter((m) => m.topic_id === t.id) })),
    { topic: null, items: shown.filter((m) => !m.topic_id) },
  ].filter((g) => (filtered ? g.items.length > 0 : g.topic || g.items.length > 0));

  return (
    <Panel
      title="Topics and materials"
      intro="Students see a material once it is published, and once its topic is."
      testId="materials"
      action={
        manage && (
          <div className="flex flex-wrap gap-2">
            {topicsMine && (
              <Button size="sm" variant="outline" onClick={() => setTopic("new")} data-testid="add-topic">
                Add a topic
              </Button>
            )}
            <Button size="sm" onClick={() => setMaterial({ edit: null, topic: "" })} data-testid="add-material">
              Add a material
            </Button>
          </div>
        )
      }
    >
      {problem && (
        <Alert variant="danger" className="mb-4">
          {problem}
        </Alert>
      )}
      {topics.length === 0 && materials.length === 0 ? (
        <EmptyState title="No materials yet" description={manage ? "Add topics, such as Week 1 or Combinational circuits, and put notes, files, links and code in them." : "Nothing has been added yet."} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            <SearchBox label="Search materials" onSearch={setQ} />
            <FilterSelect label="Type" value={type} onChange={setType} options={CATEGORIES} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "published", label: "Published" }, { value: "draft", label: "Draft" }]} />
          </div>
          {groups.length === 0 && <EmptyState title="No materials match" description="Change the search or the filters to see others." />}
          <div className="space-y-5">
            {groups.map(({ topic: t, items }) => {
              const i = t ? topics.indexOf(t) : -1;
              return (
                <section key={t?.id ?? "none"} className="rounded-lg border border-border" data-testid="topic" aria-label={t?.title ?? "Without a topic"}>
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border bg-muted/30 px-4 py-3">
                    <div className="min-w-0">
                      <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                        {t?.title ?? "Without a topic"} {t && <StatusBadge status={t.status} />}
                      </h3>
                      {t?.description && <p className="mt-0.5 whitespace-pre-line break-words text-sm text-muted-foreground">{t.description}</p>}
                    </div>
                    {t && topicsMine && (
                      <div className="flex flex-wrap gap-1.5">
                        {!filtered && (
                          <>
                            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label={`Move ${t.title} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}>
                              ↑
                            </Button>
                            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label={`Move ${t.title} down`} disabled={busy || i === topics.length - 1} onClick={() => move(i, 1)}>
                              ↓
                            </Button>
                          </>
                        )}
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => saveTopic(db, course, t.id, { status: t.status === "published" ? "draft" : "published" }), t.status === "published" ? "The topic is hidden from students." : "The topic is published.")} data-testid="toggle-topic">
                          {t.status === "published" ? "Unpublish" : "Publish"}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setTopic(t)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setGone({ topic: t })}>
                          Delete
                        </Button>
                      </div>
                    )}
                  </div>
                  <ul className="divide-y divide-border">
                    {items.map((m) => {
                      const mine = can(rights, "manage_resources", m.section_id);
                      return (
                        <li key={m.id} className="space-y-2 px-4 py-3 text-sm" data-testid="material">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="min-w-0 break-words font-medium">{m.title}</span>
                            <Badge>{categoryLabel(m)}</Badge>
                            {m.section_id && <SectionBadge name={sections.find((s) => s.id === m.section_id)?.name} />}
                            <StatusBadge status={m.status} />
                          </div>
                          <MaterialBody db={db} material={m}>
                            {mine && (
                              <>
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => saveMaterial(db, course, m.id, { status: m.status === "published" ? "draft" : "published" }), m.status === "published" ? "Students don't see it any more." : "The material is published.")} data-testid="toggle-material">
                                  {m.status === "published" ? "Unpublish" : "Publish"}
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => setMaterial({ edit: m, topic: "" })}>
                                  Edit
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setGone({ material: m })}>
                                  Delete
                                </Button>
                              </>
                            )}
                          </MaterialBody>
                        </li>
                      );
                    })}
                    {t && !filtered && (
                      <li className="px-4 py-2.5 text-sm">
                        {items.length === 0 && <span className="mr-3 text-muted-foreground">Nothing in this topic yet.</span>}
                        {manage && (
                          <button type="button" className="font-medium text-brand hover:underline" onClick={() => setMaterial({ edit: null, topic: t.id })}>
                            Add a material here
                          </button>
                        )}
                      </li>
                    )}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
      <Dialog open={topic !== null} onClose={() => setTopic(null)} title={topic === "new" ? "Add a topic" : "Edit the topic"} testId="topic-dialog">
        {topic && (
          <TopicForm
            {...props}
            topic={topic === "new" ? null : topic}
            position={Math.max(0, ...topics.map((t) => t.position)) + 1}
            done={() => {
              setTopic(null);
              notify("Saved.");
              void reload();
            }}
          />
        )}
      </Dialog>
      <Dialog open={material !== null} onClose={() => setMaterial(null)} title={material?.edit ? "Edit the material" : "Add a material"} wide testId="material-dialog">
        {material && (
          <MaterialForm
            {...props}
            topics={topics}
            material={material.edit}
            topic={material.topic}
            done={() => {
              setMaterial(null);
              notify("Saved.");
              void reload();
            }}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={gone !== null}
        onClose={() => setGone(null)}
        title={gone?.topic ? `Delete the topic ${gone.topic.title}?` : `Delete ${gone?.material?.title ?? ""}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const e = gone?.topic ? (await deleteTopic(db, gone.topic.id)).error : await deleteMaterial(db, gone!.material!);
          if (e === null) void reload();
          return e;
        }}
      >
        {gone?.topic ? "Its materials stay in the course, without a topic." : "Students lose it, and its file is deleted. This can't be undone. To hide it for now, unpublish it."}
      </ConfirmDialog>
    </Panel>
  );
}

function TopicForm({ db, course, topic, position, done }: CourseProps & { topic: Topic | null; position: number; done: () => void }) {
  const [title, setTitle] = useState(topic?.title ?? "");
  const [text, setText] = useState(topic?.description ?? "");
  const [open, setOpen] = useState(topic ? topic.status === "published" : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return setError("Enter the name of the topic.");
        setBusy(true);
        const r = await saveTopic(db, course, topic?.id ?? null, { title: title.trim(), description: text.trim() || null, status: open ? "published" : "draft", ...(!topic && { position }) });
        setBusy(false);
        if (r.error !== null) return setError(r.error);
        done();
      }}
    >
      <Input label="Topic" name="title" required maxLength={200} placeholder="Combinational circuits" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea label="Description" name="description" rows={3} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} help="Optional." />
      <Check label="Students can see it" help="Switched off, everything in the topic is hidden too." checked={open} onChange={(e) => setOpen(e.target.checked)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-topic">
        {busy ? "Saving…" : "Save the topic"}
      </Button>
    </form>
  );
}
