"use client";

import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/Button";
import type { Db } from "@/lib/college/api";
import { categoryLabel, sizeText } from "@/lib/college/course-files";
import type { Material } from "@/lib/college/courses";
import { CopyButton, DownloadButton } from "../ui";
import { FileButtons } from "./shared";

export const matches = (m: Material, q: string) => !q || [m.title, m.description, m.file_name, m.kind === "note" ? m.body : "", categoryLabel(m)].join(" ").toLowerCase().includes(q.toLowerCase());

/** What a material holds, and the buttons that belong to it. The same for teachers and students. */
export function MaterialBody({ db, material: m, children }: { db: Db; material: Material; children?: ReactNode }) {
  const code = m.kind === "code";
  return (
    <>
      {m.description && <p className="whitespace-pre-line break-words text-muted-foreground">{m.description}</p>}
      {m.kind === "note" && <p className="whitespace-pre-line break-words">{m.body}</p>}
      {m.kind === "file" && (
        <p className="break-all text-muted-foreground">
          {m.file_name}
          {m.file_size !== null && `, ${sizeText(m.file_size)}`}
        </p>
      )}
      {m.kind === "link" && <p className="break-all text-muted-foreground">{m.url}</p>}
      {code && (
        <details className="rounded-md border border-border">
          <summary className="cursor-pointer px-3 py-1.5 font-mono text-xs">{m.file_name}</summary>
          <pre className="max-h-96 overflow-auto border-t border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed" tabIndex={0} aria-label={`Code of ${m.title}`}>
            {m.body}
          </pre>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {m.kind === "file" && <FileButtons db={db} material={m} />}
        {m.kind === "link" && m.url && (
          <a href={m.url} target="_blank" rel="noopener noreferrer" className={buttonClasses("outline", "sm")}>
            Open the link
          </a>
        )}
        {m.kind === "lesson" && (
          <a href={`/semiconductors/learn/${m.lesson_id}/`} className={buttonClasses("outline", "sm")}>
            Open the lesson
          </a>
        )}
        {code && (
          <>
            <CopyButton text={m.body ?? ""} label="Copy the code" />
            <DownloadButton name={m.file_name ?? "code.v"} text={() => m.body ?? ""}>
              Download
            </DownloadButton>
          </>
        )}
        {children}
      </div>
    </>
  );
}
