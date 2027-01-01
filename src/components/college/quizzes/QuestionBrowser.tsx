"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import type { Db } from "@/lib/college/api";
import { DIFFICULTIES } from "@/lib/college/assignments";
import { kindLabel, KINDS, listQuestions, SUBJECTS, subjectLabel, type ListedBank, type ListedQuestion, type QuestionFilter, type QuestionList } from "@/lib/college/quizzes";
import { statusLabel } from "@/lib/college/text";
import { FilterSelect, Pager, SearchBox, useLoad } from "../ui";
import { count } from "../courses/shared";
import { number } from "./shared";

export const bankLabel = (b: Pick<ListedBank, "name" | "course">) => `${b.name} (${b.course ?? "whole college"})`;

/** Questions of all banks the person may use, with every way to narrow them down. `pick`: with a box to choose them for a quiz. */
export function QuestionBrowser({
  db,
  institution,
  bank = "",
  pick,
  href,
  head,
}: {
  db: Db;
  institution: string;
  bank?: string;
  pick?: { has: (id: string) => boolean; toggle: (q: ListedQuestion) => void };
  href?: (q: ListedQuestion) => string;
  head?: (list: QuestionList, filter: QuestionFilter, reload: () => void) => ReactNode;
}) {
  const [f, setF] = useState<QuestionFilter>({ bank });
  const [page, setPage] = useState(0);
  const { data, error, loading, reload } = useLoad(() => listQuestions(db, institution, pick ? { ...f, status: "active" } : f, page), JSON.stringify([institution, f, page]));
  if (!data) return error ? <ErrorState title="The questions couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading questions…" />;
  const filter = (v: QuestionFilter) => {
    setF({ ...f, ...v });
    setPage(0);
  };
  const narrowed = Object.values(f).some(Boolean);
  const plain = (list: string[]) => list.map((v) => ({ value: v, label: v }));
  return (
    <div data-testid="question-browser">
      {head?.(data, f, () => void reload())}
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox label="Search questions" onSearch={(search) => filter({ search })} />
        <FilterSelect label="Bank" value={f.bank ?? ""} onChange={(v) => filter({ bank: v })} options={data.banks.map((b) => ({ value: b.id, label: bankLabel(b) }))} />
        <FilterSelect label="Subject" value={f.subject ?? ""} onChange={(subject) => filter({ subject })} options={SUBJECTS} />
        {data.topics.length > 0 && <FilterSelect label="Topic" value={f.topic ?? ""} onChange={(topic) => filter({ topic })} options={plain(data.topics)} />}
        <FilterSelect label="Type" value={f.kind ?? ""} onChange={(kind) => filter({ kind })} options={KINDS} />
        <FilterSelect label="Difficulty" value={f.difficulty ?? ""} onChange={(difficulty) => filter({ difficulty })} options={DIFFICULTIES} />
        {data.tags.length > 0 && <FilterSelect label="Tag" value={f.tag ?? ""} onChange={(tag) => filter({ tag })} options={plain(data.tags)} />}
        {!pick && <FilterSelect label="Status" value={f.status ?? ""} onChange={(status) => filter({ status })} options={["active", "draft", "retired"].map((s) => ({ value: s, label: s === "active" ? "In use" : statusLabel(s).label }))} />}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {data.rows.length === 0 ? (
        <EmptyState title={narrowed ? "No questions match" : "No questions yet"} description={narrowed ? undefined : "Write the first one. You can use it in any number of quizzes."} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border" aria-busy={loading}>
          {data.rows.map((q) => {
            const text = (
              <>
                <span className="line-clamp-2 break-words font-medium">{q.prompt}</span>
                <span className="mt-0.5 block text-muted-foreground">
                  {[kindLabel(q.kind), subjectLabel(q.subject), q.topic, DIFFICULTIES.find((d) => d.value === q.difficulty)?.label, count(number(q.marks) === "1" ? 1 : Number(q.marks), "mark"), q.author && `by ${q.author}`, q.version > 1 && `version ${q.version}`].filter(Boolean).join(" · ")}
                </span>
              </>
            );
            return (
              <li key={q.id} className="relative flex items-start gap-3 p-3 text-sm focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring hover:bg-muted/40 sm:px-4" data-testid="bank-question">
                {pick && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--brand))]" checked={pick.has(q.id)} onChange={() => pick.toggle(q)} id={`pick-${q.id}`} data-testid="pick-question" />}
                <div className="min-w-0 flex-1">
                  {pick ? (
                    <label htmlFor={`pick-${q.id}`} className="block cursor-pointer after:absolute after:inset-0">
                      {text}
                    </label>
                  ) : (
                    <Link href={href!(q)} className="block after:absolute after:inset-0 focus-visible:outline-none">
                      {text}
                    </Link>
                  )}
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {q.status !== "active" && <Badge variant={statusLabel(q.status).tone}>{statusLabel(q.status).label}</Badge>}
                    <Badge>{q.bank}</Badge>
                    {q.has_code && <Badge>Code</Badge>}
                    {q.has_image && <Badge>Picture</Badge>}
                    {q.tags.map((t) => (
                      <Badge key={t} variant="info">
                        {t}
                      </Badge>
                    ))}
                  </span>
                </div>
                {!pick && q.quizzes > 0 && <span className="shrink-0 text-xs text-muted-foreground">In {count(q.quizzes, "quiz", "quizzes")}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={page} total={data.total} onPage={setPage} />
    </div>
  );
}
