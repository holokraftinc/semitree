"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Input } from "@/components/ui/Input";
import { ACADEMIC_ENABLED } from "@/lib/features";
import { deleteMyAccount } from "@/lib/privacy/account-deletion";
import { buildAccountExport, downloadJson, exportFileName } from "@/lib/privacy/data-export";
import { formFromProfile, validateProfile, type FormErrors, type ProfileForm } from "@/lib/auth/profile";
import { ROUTES } from "@/lib/auth/routes";
import { useAuth } from "../context";
import { NewPasswordForm } from "../AuthForms";
import { LocationSettings } from "../LocationSettings";
import { BasicFields, CategoryFields, ExperienceFields, InterestFields, PrivacyFields, saveProfile, type SetField } from "../ProfileFields";
import { RequireAccount, leaveAccountPage } from "./shared";

export function SettingsPage() {
  return (
    <RequireAccount>
      <Settings />
    </RequireAccount>
  );
}

function Panel({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6" aria-labelledby={`${id}-title`} data-testid={`settings-${id}`}>
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {title}
      </h2>
      {intro && <p className="mt-1 text-sm text-muted-foreground">{intro}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Settings() {
  const { db, user, profile, refreshProfile, signOut, notify } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState<ProfileForm>(() => formFromProfile(profile));
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwDone, setPwDone] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const exportData = async () => {
    if (!db || !user) return;
    setExporting(true);
    setExportMsg(null);
    const r = await buildAccountExport(db, user);
    setExporting(false);
    if (!r.data) return setExportMsg({ ok: false, text: r.error ?? "Your data couldn't be gathered. Please try again." });
    downloadJson(exportFileName(), r.data);
    setExportMsg({ ok: true, text: "Your data is downloading as a JSON file." });
  };

  const set: SetField = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    setMsg(null);
  };

  const providers = (user?.app_metadata?.providers as string[] | undefined) ?? (user?.app_metadata?.provider ? [user.app_metadata.provider as string] : []);
  const hasPassword = providers.includes("email");
  const deleteWord = profile?.username ?? "delete";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validateProfile(form);
    setErrors(v);
    if (Object.keys(v).length) {
      setMsg({ ok: false, text: "Please fix the highlighted fields." });
      return;
    }
    if (!db || !user) return;
    setBusy(true);
    const err = await saveProfile(db, user.id, form, { previousAvatar: profile?.avatar_url });
    setBusy(false);
    if (err) {
      setMsg({ ok: false, text: err });
      if (err.includes("username")) setErrors({ username: err });
      return;
    }
    const p = await refreshProfile();
    setForm(formFromProfile(p));
    setMsg({ ok: true, text: "Your profile is saved." });
  };

  const deleteAccount = async () => {
    if (!db || !user || confirmDelete.trim().toLowerCase() !== deleteWord.toLowerCase()) return;
    setDeleting(true);
    setDeleteError(null);
    // Files in every bucket, then the account and every row it owns (src/lib/privacy/account-deletion.ts).
    const error = await deleteMyAccount(db, user.id);
    if (error) {
      setDeleting(false);
      setDeleteError(error);
      return;
    }
    // The account is gone, so the session is no longer valid: clear it from this browser.
    leaveAccountPage();
    await signOut("local");
    notify("Your account and everything in it has been deleted.");
    router.replace("/");
  };

  return (
    <Container className="space-y-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Account settings</h1>
        <ButtonLink href={ROUTES.dashboard} variant="outline" size="sm">
          Back to my dashboard
        </ButtonLink>
      </div>
      <nav aria-label="Settings sections" className="flex flex-wrap gap-3 text-sm">
        {[
          ["profile", "Profile"],
          ["privacy", "Privacy"],
          ["password", "Password"],
          ["sign-out", "Sign out"],
          ["your-data", "Your data"],
          ["delete", "Delete account"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="text-brand hover:underline">
            {label}
          </a>
        ))}
      </nav>

      <form onSubmit={save} noValidate className="space-y-6" data-testid="settings-form">
        <Panel id="profile" title="Profile" intro="Your picture, name and background. Only the username is required.">
          <div className="space-y-8">
            <BasicFields form={form} set={set} errors={errors} />
            <div>
              <h3 className="mb-3 text-sm font-semibold">What describes you best</h3>
              <CategoryFields form={form} set={set} errors={errors} />
            </div>
            <InterestFields form={form} set={set} errors={errors} />
            <div>
              <h3 className="mb-3 text-sm font-semibold">Experience level</h3>
              <ExperienceFields form={form} set={set} errors={errors} />
            </div>
          </div>
        </Panel>
        <Panel id="privacy" title="Privacy">
          <PrivacyFields form={form} set={set} errors={errors} />
        </Panel>
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background/95 p-3 shadow-lg">
          <Button type="submit" disabled={busy} data-testid="settings-save">
            {busy ? "Saving…" : "Save profile and privacy"}
          </Button>
          {msg && (
            <span role="status" className={msg.ok ? "text-sm text-success" : "text-sm text-danger"}>
              {msg.text}
            </span>
          )}
        </div>
      </form>

      <Panel id="location" title="Approximate location" intro="Whether Semitree keeps your approximate city, state and country. Optional: nothing else depends on it.">
        <LocationSettings />
      </Panel>

      <Panel
        id="password"
        title={hasPassword ? "Change password" : "Set a password"}
        intro={hasPassword ? "Choose a new password for signing in with your email." : "You sign in with Google. You can also set a password to sign in with your email address."}
      >
        {pwDone && (
          <Alert variant="success" className="mb-4">
            Your password is saved.
          </Alert>
        )}
        <NewPasswordForm onDone={() => setPwDone(true)} submitLabel={hasPassword ? "Change password" : "Set password"} />
      </Panel>

      <Panel id="sign-out" title="Sign out">
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            data-testid="sign-out"
            onClick={async () => {
              leaveAccountPage();
              await signOut("local");
              router.replace("/");
            }}
          >
            Sign out on this device
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              leaveAccountPage();
              await signOut("global");
              router.replace("/");
            }}
          >
            Sign out everywhere
          </Button>
        </div>
      </Panel>

      <Panel id="your-data" title="Your data" intro="Download a copy of everything your account holds, or bring in work you saved in this browser before signing in.">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={exporting} onClick={() => void exportData()} data-testid="export-data">
            {exporting ? "Preparing…" : "Download my data"}
          </Button>
          <ButtonLink href={ROUTES.importWork} variant="outline" data-testid="import-work-link">
            Import work from this browser
          </ButtonLink>
        </div>
        {exportMsg && (
          <p role="status" className={exportMsg.ok ? "mt-3 text-sm text-success" : "mt-3 text-sm text-danger"} data-testid="export-status">
            {exportMsg.text}
          </p>
        )}
      </Panel>

      <Panel id="delete" title="Delete account" intro="This permanently deletes your account, profile, saved explorations, share links, notes, bookmarks, progress, quiz attempts and answers, approximate location, Chip Lab designs and uploaded files. It can't be undone.">
        <div className="max-w-sm space-y-3">
          {ACADEMIC_ENABLED && (
            <Alert variant="info" data-testid="delete-college">
              If you belong to a college on Semitree: your name, email address and account are taken off its records, but the college keeps the work you handed in, your marks and your roll number. Download your data first if you want a copy. To have the college&apos;s copy corrected or deleted, ask the college.
            </Alert>
          )}
          <Input label={`Type ${deleteWord} to confirm`} value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} autoComplete="off" data-testid="delete-confirm" />
          {deleteError && <Alert variant="danger">{deleteError}</Alert>}
          <Button variant="danger" disabled={deleting || confirmDelete.trim().toLowerCase() !== deleteWord.toLowerCase()} onClick={() => void deleteAccount()} data-testid="delete-account">
            {deleting ? "Deleting…" : "Delete my account"}
          </Button>
        </div>
      </Panel>
    </Container>
  );
}
