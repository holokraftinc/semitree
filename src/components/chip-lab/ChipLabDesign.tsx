"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/auth/routes";
import { getDesign, HDL_LABEL, mainFile, MAX_SOURCE_CHARS, nameError, saveDesign, type DesignRow } from "@/lib/chip-lab/designs";
import { ChipLabHeader } from "./ChipLabWorkspace";

/**
 * One saved design (/chip-lab/design/?id=…). For now the source is a plain text box; the full editor, compiler,
 * simulator and synthesis arrive in later phases. The id in the link is not a key: the database returns the
 * design only to its owner, so another user's link shows "not found".
 */
export function ChipLabDesign() {
  const { db } = useAuth();
  const id = useQueryParam("id");
  const [row, setRow] = useState<DesignRow | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db || id === undefined) return;
    if (!id) return setRow(null);
    void getDesign(db, id).then(({ data }) => {
      setRow(data ?? null);
      if (data) {
        setName(data.name);
        setText(mainFile(data)?.text ?? "");
      }
    });
  }, [db, id]);

  if (row === undefined)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10 text-sm text-muted-foreground">Loading the design…</Container>
      </>
    );
  if (row === null)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10">
          <Alert variant="warning" data-testid="design-not-found">
            This design doesn&apos;t exist, or it isn&apos;t yours.
          </Alert>
          <ButtonLink href={ROUTES.chipLab} variant="outline" className="mt-4">
            Back to Chip Lab
          </ButtonLink>
        </Container>
      </>
    );

  const file = mainFile(row);
  const isCircuit = row.kind === "logic-circuit";

  const save = async () => {
    if (!db) return;
    const bad = nameError(name);
    if (bad) return setMsg({ ok: false, text: bad });
    if (text.length > MAX_SOURCE_CHARS) return setMsg({ ok: false, text: "This file is too long to save." });
    setBusy(true);
    setMsg(null);
    const { data, error } = await saveDesign(db, row.id, { name, files: !isCircuit && file ? { ...(row.files as Record<string, string>), [file.path]: text } : undefined });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: "Couldn't save. Check your connection and try again." });
    if (!data) return setMsg({ ok: false, text: "A newer version of this design was saved from another device, so this one wasn't saved. Reload to see it." });
    setMsg({ ok: true, text: "Saved to your account." });
  };

  return (
    <>
      <ChipLabHeader />
      <Container className="space-y-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-full max-w-md">
            <Input label="Design name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="design-name" />
          </div>
          <div className="flex gap-2">
            <ButtonLink href={ROUTES.chipLab} variant="outline">
              All designs
            </ButtonLink>
            <Button onClick={() => void save()} disabled={busy} data-testid="design-save">
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {HDL_LABEL[row.language] ?? row.language}
          {row.origin === "browser-import" ? " · imported from work saved in this browser" : ""}
        </p>
        {msg && (
          <Alert variant={msg.ok ? "success" : "danger"} data-testid="design-status">
            {msg.text}
          </Alert>
        )}
        {isCircuit ? (
          <Alert variant="info">This is a logic circuit from the circuit builder. It is kept safely in your account; opening it in Chip Lab arrives with the editor in a later phase.</Alert>
        ) : (
          <div>
            <label htmlFor="design-source" className="mb-1 block text-sm font-medium">
              {file?.path ?? "Source"}
            </label>
            <textarea
              id="design-source"
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              className="h-[50vh] w-full rounded-md border border-input bg-background p-3 font-mono text-sm"
              data-testid="design-source"
            />
            <p className="mt-1 text-xs text-muted-foreground">A plain text box for now. Syntax highlighting, checks and the compiler come with the editor in the next phase.</p>
          </div>
        )}
      </Container>
    </>
  );
}
