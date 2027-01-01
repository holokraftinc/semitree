"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { PAGE } from "@/lib/college/api";
import { categoryName, categoriesName, exportGradebook, getGradebook, gradebookSheets, gradeHistory, n2, percent, stateWords, studentName, type Cell, type Column, type Gradebook, type HistoryLine, type Row } from "@/lib/college/grades";
import { cn } from "@/lib/utils/cn";
import { FilterSelect, Pager, Panel, SearchBox, useLoad } from "../ui";
import type { CourseProps } from "../courses/shared";
import { CellDialog } from "./CellDialog";
import { ColumnDialog } from "./ColumnDialog";
import { ResultsPanel } from "./ResultsPanel";
import { RulesPanel } from "./RulesPanel";
import { ExportButtons, HistoryList } from "./shared";

const VIEWS = [
  ["marks", "Marks"],
  ["results", "Final results"],
  ["rules", "Grading rules"],
  ["history", "History"],
] as const;
type View = (typeof VIEWS)[number][0];

/** The gradebook of a course: everybody's marks in one table, the rules, the final results and what happened to them. */
export function GradebookTab({ db, course, sections }: CourseProps) {
  const [view, setView] = useState<View>("marks");
  const [section, setSection] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const { data, error, loading, reload } = useLoad(() => getGradebook(db, course.id, { section, search }, page), `${course.id}:${section}:${search}:${page}`);
  const active = sections.filter((s) => s.status === "active");
  const again = () => void reload();
  if (!data) return error ? <ErrorState title="The gradebook couldn't be loaded" description={error} onRetry={again} /> : <LoadingState label="Loading the gradebook…" />;
  return (
    <div className="space-y-6" data-testid="gradebook">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Gradebook" className="flex flex-wrap gap-1.5">
          {VIEWS.map(([id, label]) => (
            <Button key={id} size="sm" variant={id === view ? "secondary" : "ghost"} aria-current={id === view ? "page" : undefined} onClick={() => setView(id)} data-testid={`gradebook-${id}`}>
              {label}
            </Button>
          ))}
        </nav>
        {(view === "marks" || view === "results") && <ExportButtons name={`${course.code} gradebook`} load={() => exportGradebook(db, course.id, section)} sheets={gradebookSheets} />}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {(view === "marks" || view === "results") && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox
            label="Search by name or roll number"
            onSearch={(q) => {
              setPage(0);
              setSearch(q);
            }}
          />
          {active.length > 1 && (
            <FilterSelect
              label="Section"
              value={section}
              onChange={(v) => {
                setPage(0);
                setSection(v);
              }}
              options={active.map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
          {loading && <span className="text-sm text-muted-foreground">Loading…</span>}
        </div>
      )}
      {view === "marks" && <Marks db={db} book={data} course={course} sections={active} done={again} />}
      {view === "results" && <ResultsPanel db={db} course={course.id} book={data} filter={{ section, search }} done={again} />}
      {(view === "marks" || view === "results") && <Pager page={page} total={data.total} onPage={setPage} />}
      {view === "rules" && <RulesPanel key={JSON.stringify(data.rules)} db={db} course={course.id} rules={data.rules} edit={data.can_rules} released={data.rows.some((r) => r.result)} done={again} />}
      {view === "history" && <History db={db} course={course.id} />}
    </div>
  );
}

const TONE: Partial<Record<Cell["s"], string>> = { missing: "text-danger", pending: "text-info", returned: "text-warning" };
function Mark({ cell }: { cell: Cell | undefined }) {
  if (!cell) return <span className="text-muted-foreground">–</span>;
  if (cell.s === "final")
    return (
      <>
        <span className="font-medium">{n2(cell.m!)}</span>
        {cell.new && <span className="block text-xs text-info">new version</span>}
      </>
    );
  return (
    <span className={cn("text-xs", TONE[cell.s] ?? "text-muted-foreground")}>
      {cell.m !== undefined && <span className="text-sm">{n2(cell.m)} </span>}
      {cell.s === "pending" ? "to mark" : stateWords(cell.s).toLowerCase()}
    </span>
  );
}

function Marks({ db, book, course, sections, done }: { db: CourseProps["db"]; book: Gradebook; course: CourseProps["course"]; sections: CourseProps["sections"]; done: () => void }) {
  const [cell, setCell] = useState<{ row: Row; column: Column } | null>(null);
  const [column, setColumn] = useState<Column | "new" | null>(null);
  const weighted = book.rules.method === "weighted";
  const kinds = (["assignment", "quiz", "practical", "exam", "internal", "bonus"] as const).filter((k) => book.items.some((i) => i.category === k));
  const cellBox = "whitespace-nowrap px-3 py-2 text-right align-top tabular-nums";
  const after = () => {
    setCell(null);
    setColumn(null);
    done();
  };
  return (
    <Panel
      title="Marks"
      testId="marks-table"
      intro="Select a mark to change it or to see its history, or a heading to release its marks. Totals leave out work that isn't marked yet."
      action={
        (book.can_add || book.can_columns.length > 0) && (
          <Button size="sm" variant="outline" onClick={() => setColumn("new")} data-testid="add-column">
            Add a column
          </Button>
        )
      }
    >
      {book.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No students here.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5" tabIndex={0} role="region" aria-label="Marks of every student">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left align-bottom [&>th]:border-b [&>th]:border-border">
                <th scope="col" className="sticky left-0 z-10 bg-card py-2 pl-4 pr-3 font-medium sm:pl-5">
                  Student
                </th>
                {book.items.map((c) => (
                  <th key={c.id} scope="col" className="px-3 py-2 text-right font-normal">
                    <button type="button" onClick={() => setColumn(c)} className="ml-auto block max-w-36 rounded text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="column">
                      <span className="block truncate font-medium hover:underline" title={c.title}>
                        {c.title}
                      </span>
                      <span className="block whitespace-nowrap text-xs text-muted-foreground">
                        {categoryName(c.category)}, of {n2(c.max)}
                        {c.weight !== 1 && c.category !== "bonus" && (c.weight === 0 ? ", doesn't count" : `, × ${n2(c.weight)}`)}
                      </span>
                      <span className={cn("block whitespace-nowrap text-xs", c.released ? "text-success" : "text-muted-foreground")}>{c.released ? "Released" : "Not released"}</span>
                    </button>
                  </th>
                ))}
                {kinds.map((k) => (
                  <th key={k} scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                    {categoriesName(k)}
                    <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">{weighted && k !== "bonus" ? `raw, and of ${n2(book.rules.weights[k])}%` : "raw marks"}</span>
                  </th>
                ))}
                <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                  Coding
                  <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">in all work</span>
                </th>
                <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                  By hand
                  <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">in all work</span>
                </th>
                <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                  Raw marks
                </th>
                <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                  Total
                  <span className="block whitespace-nowrap text-xs font-normal text-muted-foreground">of {n2(book.rules.total_marks)}</span>
                </th>
                <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                  Percent
                </th>
                {book.rules.boundaries.length > 0 && (
                  <th scope="col" className="bg-muted/40 px-3 py-2 text-right font-medium">
                    Grade
                  </th>
                )}
                <th scope="col" className="bg-muted/40 px-3 py-2 pr-4 text-right font-medium sm:pr-5">
                  Still waits
                </th>
              </tr>
            </thead>
            <tbody>
              {book.rows.map((r) => (
                <tr key={r.id} className="[&>*]:border-b [&>*]:border-border last:[&>*]:border-b-0" data-testid="gradebook-row">
                  <th scope="row" className="sticky left-0 z-10 min-w-32 max-w-36 bg-card py-2 pl-4 pr-3 text-left align-top font-medium sm:min-w-44 sm:max-w-56 sm:pl-5">
                    <span className="block break-words">{studentName(r)}</span>
                    <span className="block text-xs font-normal text-muted-foreground">{[r.name && r.roll_number, r.section && `Section ${r.section}`].filter(Boolean).join(", ")}</span>
                  </th>
                  {book.items.map((c) => (
                    <td key={c.id} className={cn(cellBox, "p-0")}>
                      {r.cells[c.id] ? (
                        <button
                          type="button"
                          onClick={() => setCell({ row: r, column: c })}
                          aria-label={`${studentName(r)}, ${c.title}: ${r.cells[c.id].m !== undefined ? `${n2(r.cells[c.id].m!)} marks, ` : ""}${stateWords(r.cells[c.id].s).toLowerCase()}`}
                          className="min-h-9 w-full rounded px-3 py-2 text-right hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          data-testid="cell"
                        >
                          <Mark cell={r.cells[c.id]} />
                        </button>
                      ) : (
                        <span className="block px-3 py-2">
                          <Mark cell={undefined} />
                        </span>
                      )}
                    </td>
                  ))}
                  {kinds.map((k) => {
                    const s = r.categories[k];
                    return (
                      <td key={k} className={cn(cellBox, "bg-muted/40")}>
                        {s && (s.counted > 0 || s.marks > 0) ? `${n2(s.marks)}/${n2(s.max)}` : "–"}
                        {weighted && k !== "bonus" && s?.weighted != null && <span className="block text-xs text-muted-foreground">{n2(s.weighted)}%</span>}
                      </td>
                    );
                  })}
                  <td className={cn(cellBox, "bg-muted/40")}>{r.coding ? `${n2(r.coding.marks)}/${n2(r.coding.max)}` : "–"}</td>
                  <td className={cn(cellBox, "bg-muted/40")}>{r.by_hand === null ? "–" : n2(r.by_hand)}</td>
                  <td className={cn(cellBox, "bg-muted/40")}>{r.max > 0 ? `${n2(r.marks)}/${n2(r.max)}` : "–"}</td>
                  <td className={cn(cellBox, "bg-muted/40 font-semibold")} data-testid="row-total">
                    {r.total === null ? "–" : n2(r.total)}
                    {r.bonus > 0 && <span className="block text-xs font-normal text-muted-foreground">with {n2(r.bonus)} bonus</span>}
                  </td>
                  <td className={cn(cellBox, "bg-muted/40")} data-testid="row-percent">
                    {percent(r.percent)}
                    {!r.complete && r.percent !== null && <span className="block text-xs text-muted-foreground">so far</span>}
                  </td>
                  {book.rules.boundaries.length > 0 && (
                    <td className={cn(cellBox, "bg-muted/40")}>
                      {r.grade ?? "–"}
                      {r.passed === false && <span className="block text-xs text-danger">below the pass mark</span>}
                    </td>
                  )}
                  <td className={cn(cellBox, "bg-muted/40 pr-4 text-xs text-muted-foreground sm:pr-5")}>
                    {[r.pending > 0 && `${r.pending} to mark`, r.returned > 0 && `${r.returned} returned`, r.open > 0 && `${r.open} open`, r.missing > 0 && `${r.missing} missing`].filter(Boolean).map((t) => (
                      <span key={t as string} className="block">
                        {t}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {book.total > PAGE && <p className="mt-3 text-xs text-muted-foreground">An export has all {book.total.toLocaleString("en-IN")} students.</p>}
      {cell && <CellDialog db={db} course={course.id} row={cell.row} column={cell.column} onClose={() => setCell(null)} done={after} />}
      {column && <ColumnDialog db={db} course={course} book={book} column={column === "new" ? null : column} sections={sections} onClose={() => setColumn(null)} done={after} />}
    </Panel>
  );
}

function History({ db, course }: { db: CourseProps["db"]; course: string }) {
  const [lines, setLines] = useState<HistoryLine[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async (before?: number) => {
    setBusy(true);
    const r = await gradeHistory(db, course, { before });
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return;
    setLines((old) => (before ? [...(old ?? []), ...r.data] : r.data));
    setMore(r.data.length === PAGE);
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per course
  }, [course]);
  return (
    <Panel title="History" intro="Every mark, change, release, correction and export. Nobody can edit or delete these lines." testId="history">
      {error && <Alert variant="danger">{error}</Alert>}
      {!lines && !error && <LoadingState label="Loading the history…" />}
      {lines?.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet.</p>}
      {!!lines?.length && <HistoryList lines={lines} where />}
      {more && (
        <Button size="sm" variant="outline" className="mt-4" disabled={busy} onClick={() => void load(lines?.at(-1)?.id)}>
          {busy ? "Loading…" : "Show older"}
        </Button>
      )}
    </Panel>
  );
}
