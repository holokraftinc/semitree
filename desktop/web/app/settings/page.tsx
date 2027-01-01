"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { autosavePreference, setAutosavePreference } from "@/features/chip-lab/projects/DesignStorage";
import { PreferencesPanel } from "@/features/chip-lab/workspace/StudioPanels";
import { loadPreferences, savePreferences, type StudioPreferences } from "@/features/chip-lab/workspace/studio-preferences";
import { ROUTES } from "@/lib/auth/routes";
import { AccountSection } from "../../components/AccountSection";
import { call, type AppInfo } from "../../lib/bridge";

const card = "space-y-3 rounded-xl border border-border bg-card p-4";

export default function Settings() {
  const [prefs, setPrefs] = useState<StudioPreferences | null>(null);
  const [autosave, setAutosave] = useState(true);
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    setPrefs(loadPreferences());
    setAutosave(autosavePreference());
    void call<AppInfo>("app_info").then(setInfo).catch(() => {});
  }, []);
  return (
    <Container className="max-w-2xl space-y-6 py-6">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      <AccountSection />
      <section className={card} data-testid="settings-saving">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[rgb(var(--brand))]"
            checked={autosave}
            onChange={(e) => {
              setAutosave(e.target.checked);
              setAutosavePreference(e.target.checked);
            }}
          />
          Autosave
        </label>
        <p className="text-sm text-muted-foreground">With autosave off, work you haven&apos;t saved stays as a draft in this app and comes back when you open the project again.</p>
      </section>
      {prefs && (
        <section className={card}>
          <PreferencesPanel
            prefs={prefs}
            autosave={autosave}
            onChange={(p) => {
              const next = { ...loadPreferences(), ...p };
              savePreferences(next);
              setPrefs(next);
            }}
          />
        </section>
      )}
      <section className={card}>
        <h2 className="font-semibold">Where your projects are</h2>
        <p className="text-sm text-muted-foreground">
          New and imported projects are kept in the app&apos;s own folder on this Mac{info?.data && <span className="break-all font-mono text-xs"> ({info.data})</span>}. Files and folders you open stay where they are, and saving writes to them. Each account&apos;s projects are in a folder of their
          own. They are ordinary files: someone who can use your macOS login can read them.
        </p>
      </section>
      <section className={card}>
        <h2 className="font-semibold">About</h2>
        <p className="text-sm text-muted-foreground" data-testid="app-version">
          Semitree Chip Lab {info?.version ?? ""} {info && `(${info.system})`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void call("show_logs").catch(() => {})}>
            Show the app&apos;s logs
          </Button>
          <a href={ROUTES.chipLabLicences} className="self-center text-sm text-brand underline underline-offset-2">
            Third-party licences
          </a>
        </div>
      </section>
    </Container>
  );
}
