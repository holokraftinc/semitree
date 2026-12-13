"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/auth/routes";
import { getDesign, HDL_LABEL, MAX_SOURCE_CHARS, moduleName, nameError, saveDesign, type DesignRow } from "@/lib/chip-lab/designs";
import { ChipLabEditor } from "./editor/ChipLabEditor";
import { editorLanguage, mergeDesignFiles, splitDesignFiles } from "./editor/design-files";
import { draftKey } from "./editor/editor-storage";
import type { EditorFiles } from "./editor/editor-types";
import { ChipLabHeader } from "./ChipLabWorkspace";

/**
 * One saved design (/chip-lab/design/?id=…), edited in the Verilog editor (./editor, Chip Lab Phase 2). The
 * compiler, simulator and synthesis arrive in later phases. The id in the link is not a key: the database returns the
 * design only to its owner, so another user's link shows "not found".
 */
export function ChipLabDesign() {
  const { db, user } = useAuth();
  const id = useQueryParam("id");
  const [row, setRow] = useState<DesignRow | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db || id === undefined) return;
    if (!id) return setRow(null);
    void getDesign(db, id).then(({ data }) => {
      setRow(data ?? null);
      if (data) {
        setName(data.name);
        setSavedName(data.name);
      }
    });
  }, [db, id]);

  const rowId = row?.id;
  const lang = editorLanguage(row?.language);
  const top = row?.top_module || moduleName(row?.name ?? "design");
  // The editor's baseline, worked out once per design: the editor keeps its own state after that.
  const savedFiles = useMemo(() => (row ? splitDesignFiles(row.files, lang, top) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowId]);

  /** Save from the editor: the name and both files, in one write. */
  const saveFromEditor = useCallback(
    async (files: EditorFiles): Promise<boolean> => {
      if (!db || !row) return false;
      const bad = nameError(name);
      if (bad) {
        setMsg({ ok: false, text: bad });
        return false;
      }
      if (files.design.text.length > MAX_SOURCE_CHARS || files.testbench.text.length > MAX_SOURCE_CHARS) {
        setMsg({ ok: false, text: "A file is too long to save (200,000 characters at most)." });
        return false;
      }
      setMsg(null);
      const merged = mergeDesignFiles(row.files, files);
      const { data, error } = await saveDesign(db, row.id, { name, files: merged });
      if (error) {
        setMsg({ ok: false, text: "Couldn't save. Your changes are still kept as a draft in this browser. Check your connection and try again." });
        return false;
      }
      if (!data) {
        setMsg({ ok: false, text: "A newer version of this design was saved from another device, so this one wasn't saved. Your changes are kept as a draft in this browser." });
        return false;
      }
      setRow({ ...row, name: name.trim(), files: merged, revision: data.revision, updated_at: data.updated_at });
      setSavedName(name);
      setMsg({ ok: true, text: "Saved to your account." });
      return true;
    },
    [db, row, name],
  );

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

  const isCircuit = row.kind === "logic-circuit";

  const save = async () => {
    if (!db) return;
    const bad = nameError(name);
    if (bad) return setMsg({ ok: false, text: bad });
    setBusy(true);
    setMsg(null);
    const { data, error } = await saveDesign(db, row.id, { name });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: "Couldn't save. Check your connection and try again." });
    if (!data) return setMsg({ ok: false, text: "A newer version of this design was saved from another device, so this one wasn't saved. Reload to see it." });
    setSavedName(name);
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
            {/* HDL designs save from the editor toolbar (name and files together). */}
            {isCircuit && (
              <Button onClick={() => void save()} disabled={busy} data-testid="design-save">
                {busy ? "Saving…" : "Save"}
              </Button>
            )}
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
          savedFiles &&
          user && (
            <ChipLabEditor
              storageKey={draftKey(user.id, row.id)}
              saved={savedFiles}
              savedAt={row.updated_at}
              language={lang}
              top={top}
              externalDirty={name !== savedName}
              onSave={saveFromEditor}
            />
          )
        )}
      </Container>
    </>
  );
}
