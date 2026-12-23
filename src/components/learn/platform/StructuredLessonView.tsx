import Link from "next/link";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { LessonDiagram } from "@/components/semiconductors/LessonDiagram";
import { LearningTopicProgress } from "@/components/learn/LearningTopicProgress";
import { LearningTopicNav } from "@/components/learn/LearningTopicNav";
import { categoryHref, getCategory, getQuiz, glossaryFor, neighbours, quizHref, resolveLesson, sourcesFor } from "@/lib/learn/curriculum";
import { LEVELS, type StructuredLesson } from "@/lib/learn/types";
import { getReference } from "@/lib/learn/curriculum";
import { ReferenceList, TermChips, TypeBadges } from "./parts";
import { ChipLabLessonCta } from "@/components/chip-lab/ChipLabCta";
import { LevelScope } from "./LevelScope";
import { InlineCheck } from "./QuizPlayer";
import { GateSymbol } from "@/components/lab/electronics/LogicSchematics";
import { GATES, truthTable } from "@/lib/lab/logic";
import { BookmarkButton, LessonNotes } from "@/components/auth/LessonTools";

function Section({ id, title, children, minLevel }: { id: string; title: string; children: React.ReactNode; minLevel?: string }) {
  return (
    <section aria-labelledby={`${id}-h`} className="space-y-3" data-min-level={minLevel}>
      <h2 id={`${id}-h`} className="text-xl font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A lesson written for the learning platform: three explanation levels, checks and sources. */
export function StructuredLessonView({ lesson }: { lesson: StructuredLesson }) {
  const ref = `learn:${lesson.slug}`;
  const category = getCategory(lesson.category);
  const resolved = resolveLesson(ref)!;
  const { prev, next } = neighbours(ref);
  const nextLesson = lesson.next ? resolveLesson(lesson.next) : next;
  const prereqs = (lesson.prerequisites ?? []).map(resolveLesson).filter((l): l is NonNullable<typeof l> => !!l);
  const terms = glossaryFor(ref, lesson.keyTerms);
  const quiz = lesson.quiz ? getQuiz(lesson.quiz) : undefined;

  return (
    <article className="space-y-8" data-testid="structured-lesson">
      <LearningTopicProgress topicKey={`semiconductors:${lesson.slug}`} title={lesson.title} eyebrow={category?.title} domain="semiconductors" />
      <header className="space-y-3">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Learn", href: "/learn" },
            { label: "Semiconductors", href: "/semiconductors/learn" },
            ...(category ? [{ label: category.title, href: categoryHref(category.id) }] : []),
            { label: lesson.title },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          {category && (
            <Badge variant="brand">
              {category.letter} · {category.title}
            </Badge>
          )}
          <TypeBadges types={resolved.types} />
        </div>
        <h1 className="text-3xl font-bold tracking-tight">{lesson.title}</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">{lesson.summary}</p>
        <BookmarkButton lessonRef={ref} title={lesson.title} />
        {prereqs.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Before this:{" "}
            {prereqs.map((p, i) => (
              <span key={p.ref}>
                {i > 0 && ", "}
                <Link href={p.href} className="font-medium text-brand hover:underline">
                  {p.title}
                </Link>
              </span>
            ))}
          </p>
        )}
      </header>

      <LevelScope initial="beginner">
        <Section id="explanation" title="Explanation">
          <div className="space-y-6">
            {LEVELS.map((lv) => (
              <div key={lv.id} data-only-level={lv.id} className="space-y-3" data-testid={`explain-${lv.id}`}>
                <p className="text-xs font-semibold uppercase tracking-wide text-brand">{lv.label}</p>
                {lv.id === "beginner" && lesson.analogy && (
                  <Card className="border-brand/30 bg-brand/5 p-4 text-sm leading-relaxed">
                    <span className="font-semibold">Think of it like this: </span>
                    {lesson.analogy}
                  </Card>
                )}
                {lesson.levels[lv.id].map((p, i) => (
                  <p key={i} className="leading-relaxed text-foreground">
                    {p}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </Section>

        {lesson.example && (
          <Section id="example" title="Practical example">
            <Card className="space-y-1 p-4" data-testid="lesson-example">
              <p className="font-semibold">{lesson.example.title}</p>
              <p className="text-sm leading-relaxed text-muted-foreground">{lesson.example.body}</p>
            </Card>
          </Section>
        )}

        {lesson.blocks.map((b, k) => {
          if (b.type === "gate") {
            const rows = truthTable(b.gate);
            const last = rows[rows.length - 1];
            return (
              <figure key={k} className="grid gap-4 rounded-lg border border-border bg-muted/30 p-5 sm:grid-cols-2" data-testid={`gate-${b.gate}`}>
                <GateSymbol type={b.gate} inputs={last.inputs} output={last.output} />
                <div>
                  <table className="w-full max-w-xs border-collapse text-center font-mono text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        {last.inputs.map((_, i) => (
                          <th key={i} scope="col" className="p-2">
                            {String.fromCharCode(65 + i)}
                          </th>
                        ))}
                        <th scope="col" className="border-l border-border p-2">
                          Output
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i} className="border-t border-border">
                          {r.inputs.map((v, j) => (
                            <td key={j} className="p-2">
                              {v}
                            </td>
                          ))}
                          <td className="border-l border-border p-2 font-semibold">{r.output}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <figcaption className="text-center text-sm text-muted-foreground sm:col-span-2">
                  {b.caption} ({GATES[b.gate].name})
                </figcaption>
              </figure>
            );
          }
          if (b.type === "code")
            return (
              <figure key={k} className="space-y-2">
                <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-4 font-mono text-sm leading-relaxed" tabIndex={0}>
                  <code>{b.code}</code>
                </pre>
                <figcaption className="text-xs text-muted-foreground">{b.caption} Illustrative code for learning, not a complete design.</figcaption>
              </figure>
            );
          if (b.type === "diagram")
            return (
              <figure key={k} className="rounded-lg border border-border bg-muted/30 p-5">
                <LessonDiagram visualKey={b.visualKey} />
                <figcaption className="mt-3 text-center text-sm text-muted-foreground">{b.caption}</figcaption>
              </figure>
            );
          // Lab activity blocks opened the 3D labs, removed on 2026-12-15: they are not shown.
          if (b.type === "activity") return null;
          if (b.type === "table") {
            const src = getReference(b.source);
            return (
              <figure key={k} className="space-y-2">
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="bg-muted/50">
                        {b.columns.map((c, i) => (
                          <th key={i} scope="col" className={`p-3 font-semibold ${i ? "border-l border-border" : ""}`}>
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {b.rows.map((row, r) => (
                        <tr key={r} className="border-t border-border align-top">
                          {row.map((cell, c) => (
                            <td key={c} className={`p-3 ${c ? "border-l border-border text-muted-foreground" : "font-medium"}`}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <figcaption className="text-xs text-muted-foreground">
                  {b.caption}
                  {src ? ` Source: ${src.author ?? src.title}${src.year ? ` (${src.year})` : ""}.` : ""}
                </figcaption>
              </figure>
            );
          }
          return (
            <section key={k} aria-label="Knowledge check" className="space-y-3">
              <h2 className="text-lg font-semibold tracking-tight">Check your understanding</h2>
              <p className="text-sm text-muted-foreground">A quick self-check. Nothing is recorded.</p>
              <InlineCheck questions={b.questions} sources={sourcesFor(b.questions)} />
            </section>
          );
        })}

        {terms.length > 0 && (
          <Section id="terms" title="Key terms">
            <TermChips terms={terms} />
          </Section>
        )}

        <Card className="bg-muted/30 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Key takeaways</h2>
          <ul className="ml-5 mt-3 list-disc space-y-1.5 text-sm text-foreground">
            {lesson.takeaways.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Card>

        {quiz && (
          <Link href={quizHref(quiz.id)} className="group block rounded-xl border border-border bg-card p-5 hover:border-brand/50" data-testid="lesson-quiz">
            <p className="text-xs font-semibold uppercase tracking-wide text-info">Quiz · {quiz.questions.length} questions</p>
            <p className="mt-1 font-semibold text-foreground group-hover:text-brand">{quiz.title} →</p>
            <p className="text-sm text-muted-foreground">{quiz.summary}</p>
          </Link>
        )}

        <Section id="references" title="References">
          <ReferenceList ids={lesson.references} />
          <p className="text-xs text-muted-foreground">The diagrams, 3D models and simulations are simplified teaching aids. Proportions, colours and some thicknesses are not to scale.</p>
        </Section>
      </LevelScope>

      <ChipLabLessonCta slug={lesson.slug} />

      <LessonNotes lessonRef={ref} />

      <LearningTopicNav
        topicKey={`semiconductors:${lesson.slug}`}
        title={lesson.title}
        domain="semiconductors"
        prev={prev ? { href: prev.href, title: prev.title, eyebrow: category?.title, description: prev.summary } : undefined}
        next={nextLesson ? { href: nextLesson.href, title: nextLesson.title, eyebrow: category?.title, description: nextLesson.summary } : undefined}
      />
    </article>
  );
}
