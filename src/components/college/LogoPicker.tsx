"use client";

import { useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { Db, Institution } from "@/lib/college/api";
import { removeLogo, uploadLogo } from "@/lib/college/logo";
import { CollegeLogo } from "./ui";

export function LogoPicker({ db, institution, onSaved }: { db: Db; institution: Pick<Institution, "id" | "name" | "logo_path">; onSaved: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const e = await work();
    setBusy(false);
    if (e) setError(e);
    else onSaved();
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        <CollegeLogo db={db} path={institution.logo_path} name={institution.name} size={72} />
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-label="Logo file"
            data-testid="logo-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void run(async () => (await uploadLogo(db, institution.id, file, institution.logo_path)).error);
            }}
          />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Saving…" : institution.logo_path ? "Change the logo" : "Add a logo"}
          </Button>
          {institution.logo_path && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => removeLogo(db, institution.id, institution.logo_path!))}>
              Remove
            </Button>
          )}
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
