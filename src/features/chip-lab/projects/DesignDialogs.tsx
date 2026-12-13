"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { nameError } from "@/lib/chip-lab/designs";
import { Dialog } from "./Dialog";

export const MAX_DESCRIPTION = 2000;

/** A plain multi-line field styled like the site's inputs. */
export function TextArea({ label, value, onChange, maxLength, testId, help }: { label: string; value: string; onChange: (v: string) => void; maxLength: number; testId?: string; help?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLength}
        rows={3}
        data-testid={testId}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {help && <span className="block text-xs text-muted-foreground">{help}</span>}
    </label>
  );
}

/** Name + description form, used for Rename and Save As. */
function NameForm({
  initialName,
  initialDescription,
  submitLabel,
  busyLabel,
  onSubmit,
  onCancel,
  testId,
  note,
}: {
  initialName: string;
  initialDescription: string;
  submitLabel: string;
  busyLabel: string;
  onSubmit: (name: string, description: string) => Promise<string | null>;
  onCancel: () => void;
  testId: string;
  note?: string;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setName(initialName);
    setDescription(initialDescription);
    setError(null);
  }, [initialName, initialDescription]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = nameError(name);
    if (bad) return setError(bad);
    setBusy(true);
    setError(null);
    const err = await onSubmit(name.trim(), description);
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid={`${testId}-name`} autoFocus />
      <TextArea label="Description (optional)" value={description} onChange={setDescription} maxLength={MAX_DESCRIPTION} testId={`${testId}-description`} help="Only you see this, unless you choose to include it in a share link." />
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy} data-testid={`${testId}-submit`}>
          {busy ? busyLabel : submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function RenameDialog({ open, name, description, onClose, onRename }: { open: boolean; name: string; description: string; onClose: () => void; onRename: (name: string, description: string) => Promise<string | null> }) {
  return (
    <Dialog open={open} onClose={onClose} title="Rename design" testId="rename-dialog">
      <NameForm initialName={name} initialDescription={description} submitLabel="Rename" busyLabel="Renaming…" onSubmit={onRename} onCancel={onClose} testId="rename" />
    </Dialog>
  );
}

export function SaveAsDialog({ open, name, description, onClose, onSaveAs }: { open: boolean; name: string; description: string; onClose: () => void; onSaveAs: (name: string, description: string) => Promise<string | null> }) {
  return (
    <Dialog open={open} onClose={onClose} title="Save as a new design" testId="save-as-dialog">
      <NameForm
        initialName={name}
        initialDescription={description}
        submitLabel="Save as new design"
        busyLabel="Saving…"
        onSubmit={onSaveAs}
        onCancel={onClose}
        testId="save-as"
        note="Saves what is in the editor now as a separate design and opens it. This design stays as it was last saved."
      />
    </Dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger = false,
  onClose,
  onConfirm,
  testId,
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  testId: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onClose={onClose} title={title} testId={testId}>
      <div className="space-y-4 text-sm">
        <div className="text-muted-foreground">{body}</div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={busy}
            data-testid={`${testId}-confirm`}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
