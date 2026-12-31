"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { ACCEPT, CATEGORIES, fileError, guessCategory, saveWithFile, sizeText, tidyName } from "@/lib/college/course-files";
import type { Material, Topic } from "@/lib/college/courses";
import { cn } from "@/lib/utils/cn";
import { Check, sectionOptions, Textarea, type CourseProps } from "./shared";

const KINDS = [
  { id: "file", label: "Upload a file" },
  { id: "link", label: "Link to a page" },
  { id: "code", label: "Paste code" },
  { id: "note", label: "Write a note" },
] as const;
const FIRST: Record<string, string> = { file: "lecture_notes", link: "reading", code: "code_example", note: "lecture_notes" };

export function MaterialForm({ topics, material: m, topic, done, ...course }: CourseProps & { topics: Topic[]; material: Material | null; topic: string; done: () => void }) {
  const [kind, setKind] = useState<string>(m?.kind ?? "file");
  const [v, setV] = useState({
    title: m?.title ?? "",
    description: m?.description ?? "",
    category: m?.category ?? FIRST[m?.kind ?? "file"] ?? "other",
    topic: m?.topic_id ?? topic,
    body: m?.body ?? "",
    url: m?.url ?? "",
    file_name: m?.kind === "code" ? (m.file_name ?? "") : "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState(m ? m.status === "published" : true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options = sectionOptions(course, "manage_resources", "Everybody in the course");
  // An archived section keeps its materials.
  if (m?.section_id && !options.some((o) => o.value === m.section_id)) options.push({ value: m.section_id, label: `Section ${course.sections.find((s) => s.id === m.section_id)?.name ?? ""}` });
  const [section, setSection] = useState(m ? (m.section_id ?? "") : (options[0]?.value ?? ""));
  const field = (k: keyof typeof v) => ({ name: k, value: v[k], onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }) });
  const hidden = topics.find((t) => t.id === v.topic)?.status === "draft";

  const pick = (f: File | null) => {
    setFile(f);
    setError(f ? fileError(f) : null);
    if (f) setV({ ...v, title: v.title || f.name.replace(/\.[^.]+$/, "").replace(/_/g, " "), category: m ? v.category : guessCategory(f.name) });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const url = kind === "link" && v.url.trim() && !/^[a-z][a-z0-9+.-]*:/i.test(v.url.trim()) ? `https://${v.url.trim()}` : v.url.trim();
    if (kind === "file" && !file && !m) return setError("Choose a file.");
    if (file && fileError(file)) return setError(fileError(file));
    if (!v.title.trim()) return setError("Enter a title.");
    if (kind === "link" && !/^https?:\/\/[^\s]+$/i.test(url)) return setError("Enter the address of a page, such as https://example.org/notes.");
    if ((kind === "note" || kind === "code") && !v.body.trim()) return setError(kind === "note" ? "Write the note." : "Paste the code.");
    const name = tidyName(v.file_name.trim() || (v.category === "testbench" ? "testbench.v" : "example.v"));
    setBusy(true);
    setError(null);
    const r = await saveWithFile(
      course.db,
      course.course,
      m,
      {
        ...(!m && { kind }),
        title: v.title.trim(),
        description: v.description.trim() || null,
        category: v.category,
        topic_id: v.topic || null,
        section_id: section || null,
        status: open ? "published" : "draft",
        ...(kind === "link" && { url }),
        ...((kind === "note" || kind === "code") && { body: v.body }),
        ...(kind === "code" && { file_name: name }),
      },
      file,
    );
    setBusy(false);
    if (r) return setError(r);
    done();
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {!m && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="What to add">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={kind === k.id}
              data-testid={`kind-${k.id}`}
              onClick={() => {
                setKind(k.id);
                setFile(null);
                setError(null);
                setV({ ...v, category: FIRST[k.id] });
              }}
              className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", kind === k.id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
      {kind === "file" && (
        <Input
          label={m ? `Replace ${m.file_name}` : "File"}
          name="file"
          type="file"
          accept={ACCEPT}
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
          help={file ? `${file.name}, ${sizeText(file.size)}` : "PDF, images, presentations, documents, spreadsheets, Verilog and VHDL files, or ZIP. Up to 25 MB."}
        />
      )}
      {kind === "link" && <Input label="Address" type="url" maxLength={1000} placeholder="https://" {...field("url")} />}
      <Input label="Title" required maxLength={200} {...field("title")} />
      {kind === "code" && (
        <>
          <Input label="File name" maxLength={200} placeholder="half_adder.v" {...field("file_name")} />
          <Textarea label="Code" rows={12} maxLength={50000} spellCheck={false} className="font-mono text-xs" {...field("body")} />
        </>
      )}
      {kind === "note" && <Textarea label="Note" rows={8} maxLength={50000} {...field("body")} />}
      {kind !== "note" && <Textarea label="Description" rows={2} maxLength={5000} help="What it is, and what to do with it. Optional." {...field("description")} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Type" options={CATEGORIES} {...field("category")} />
        <Select label="Topic" options={[{ value: "", label: "Without a topic" }, ...topics.map((t) => ({ value: t.id, label: t.title }))]} {...field("topic")} />
        {(course.sections.length > 0 || options.length > 1) && <Select label="For" name="section" value={section} options={options} onChange={(e) => setSection(e.target.value)} />}
      </div>
      <Check label="Publish it" help={hidden ? "This topic is still a draft, so students see the material only when the topic is published." : "Students see it straight away. Switched off, it stays a draft."} checked={open} onChange={(e) => setOpen(e.target.checked)} name="publish" />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-material">
        {busy ? (file ? "Uploading…" : "Saving…") : "Save the material"}
      </Button>
    </form>
  );
}
