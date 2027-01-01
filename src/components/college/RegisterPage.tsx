"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { AuthCard, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { displayName } from "@/lib/auth/profile";
import { applyForCollege, type Application } from "@/lib/college/api";
import { applicationErrors, tidyWebsite, type ApplicationErrors } from "@/lib/college/application";
import { uploadLogo, logoInputError } from "@/lib/college/logo";
import { applicationHref } from "@/lib/college/routes";
import { INSTITUTION_TYPES } from "@/lib/college/text";

export function RegisterPage() {
  return (
    <RequireAccount keep>
      <Register />
    </RequireAccount>
  );
}

const EMPTY: Application = { name: "", official_email: "", website: "", country: "India", state: "", city: "", address: "", type: "college", contact_name: "", contact_email: "" };

function Register() {
  const { db, user, profile, notify } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [logo, setLogo] = useState<File | null>(null);
  const [errors, setErrors] = useState<ApplicationErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setForm((f) => ({ ...f, contact_name: f.contact_name || (profile?.first_name ? displayName(profile) : ""), contact_email: f.contact_email || (user?.email ?? "") }));
  }, [profile, user]);

  const field = (key: keyof Application) => ({
    name: key,
    value: form[key],
    error: errors[key],
    onChange: (e: { target: { value: string } }) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      if (errors[key]) setErrors({ ...errors, [key]: undefined });
    },
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!db || busy) return;
    const value = { ...form, website: tidyWebsite(form.website) };
    const bad = applicationErrors(value);
    if (logo) bad.logo = logoInputError(logo) ?? undefined;
    setErrors(bad);
    setError(null);
    const first = Object.entries(bad).find(([, v]) => v)?.[0];
    if (first) {
      document.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    const r = await applyForCollege(db, value);
    if (r.error !== null) {
      setError(r.error);
      setBusy(false);
      return;
    }
    if (logo) {
      const up = await uploadLogo(db, r.data, logo, null);
      if (up.error) notify("The registration was sent, but not the logo. You can add it on this page.");
    }
    router.replace(applicationHref(r.data));
  };

  return (
    <AuthCard wide title="Register your college" intro="Send us the details of your college. A person at Semitree checks every registration before the college opens, so nobody can register a college that isn't theirs.">
      <form onSubmit={submit} noValidate className="space-y-6" data-testid="register-form">
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold">The college</legend>
          <div className="grid gap-4 pt-2 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Input label="College name" required autoComplete="organization" maxLength={200} {...field("name")} />
            </div>
            <Input label="Official college email" type="email" required help="An address the college itself uses, such as the principal's office. We check the registration with it." {...field("official_email")} />
            <Input label="Website" type="url" inputMode="url" required placeholder="https://" {...field("website")} />
            <Select label="Type of institution" options={INSTITUTION_TYPES} {...field("type")} />
            <Input label="Country" required autoComplete="country-name" maxLength={80} {...field("country")} />
            <Input label="State" required autoComplete="address-level1" maxLength={100} {...field("state")} />
            <Input label="City" required autoComplete="address-level2" maxLength={100} {...field("city")} />
            <div className="sm:col-span-2">
              <Input label="Address" required autoComplete="street-address" maxLength={500} {...field("address")} />
            </div>
            <div className="sm:col-span-2">
              <Input label="Logo (optional)" name="logo" type="file" accept="image/png,image/jpeg,image/webp" help="PNG, JPEG or WebP. You can also add it later." error={errors.logo} onChange={(e) => setLogo(e.target.files?.[0] ?? null)} />
            </div>
          </div>
        </fieldset>
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold">Contact person</legend>
          <div className="grid gap-4 pt-2 sm:grid-cols-2">
            <Input label="Name" required autoComplete="name" maxLength={150} {...field("contact_name")} />
            <Input label="Contact email" type="email" required autoComplete="email" {...field("contact_email")} />
          </div>
        </fieldset>
        <Alert variant="info">Registering doesn&apos;t make you the administrator. When we approve the college, we appoint its first administrator: you, or whoever owns the official address.</Alert>
        {error && <Alert variant="danger">{error}</Alert>}
        <Button type="submit" disabled={busy || !db} className="w-full sm:w-auto" data-testid="register-submit">
          {busy ? "Sending…" : "Send for approval"}
        </Button>
      </form>
    </AuthCard>
  );
}
