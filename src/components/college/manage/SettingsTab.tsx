"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import { getContact, saveContact, saveInstitution, type Contact } from "@/lib/college/api";
import { EMAIL, tidyWebsite, websiteError } from "@/lib/college/application";
import { INSTITUTION_TYPES } from "@/lib/college/text";
import { LogoPicker } from "../LogoPicker";
import type { College } from "../ManagePage";
import { Panel, useLoad } from "../ui";

export function SettingsTab(college: College) {
  const { db, institution, reload } = college;
  const contact = useLoad(() => getContact(db, institution.id), institution.id);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2" data-testid="settings">
      <Panel title="College details" intro="The name, the email domain and the official address were checked when the college was approved. To change them, write to Semitree.">
        <Details {...college} />
      </Panel>
      <div className="space-y-6">
        <Panel title="Logo">
          <LogoPicker db={db} institution={institution} onSaved={reload} />
        </Panel>
        <Panel title="Contact person" intro="Only the college's administrators and Semitree see this.">
          {contact.loading && !contact.data ? <Spinner /> : contact.data ? <ContactForm {...college} contact={contact.data} saved={() => void contact.reload()} /> : <p className="text-sm text-muted-foreground">{contact.error ?? "No contact person is recorded."}</p>}
        </Panel>
        <Panel title="Joining and courses">
          <JoinSettings {...college} />
        </Panel>
      </div>
    </div>
  );
}

function useSaver(done: () => void) {
  const { notify } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (work: () => Promise<{ error: string | null }>) => {
    setBusy(true);
    setError(null);
    const r = await work();
    setBusy(false);
    if (r.error) return setError(r.error);
    notify("Saved.");
    done();
  };
  return { busy, error, setError, save };
}

function Details({ db, institution, reload }: College) {
  const [v, setV] = useState({
    website: institution.website ?? "",
    institution_type: institution.institution_type ?? "college",
    country: institution.country,
    state: institution.state ?? "",
    city: institution.city ?? "",
    address: institution.address ?? "",
  });
  const { busy, error, setError, save } = useSaver(reload);
  const field = (k: keyof typeof v) => ({ name: k, value: v[k], onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const website = tidyWebsite(v.website);
    if (website && websiteError(website)) return setError(websiteError(website)!);
    if (v.country.trim().length < 2) return setError("Enter the country.");
    void save(() =>
      saveInstitution(db, institution.id, { website: website || null, institution_type: v.institution_type, country: v.country.trim(), state: v.state.trim() || null, city: v.city.trim() || null, address: v.address.trim() || null }),
    );
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Input label="Name" value={institution.name} disabled readOnly />
      {institution.email_domain && <Input label="Email domain" value={institution.email_domain} disabled readOnly />}
      <Input label="Website" type="url" {...field("website")} />
      <Select label="Type of institution" options={INSTITUTION_TYPES} {...field("institution_type")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="City" maxLength={100} {...field("city")} />
        <Input label="State" maxLength={100} {...field("state")} />
      </div>
      <Input label="Country" maxLength={80} {...field("country")} />
      <Input label="Address" maxLength={500} {...field("address")} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-details">
        {busy ? "Saving…" : "Save the details"}
      </Button>
    </form>
  );
}

function ContactForm({ db, institution, contact, saved }: College & { contact: Contact; saved: () => void }) {
  const [name, setName] = useState(contact.contact_name);
  const [email, setEmail] = useState(contact.contact_email);
  const { busy, error, setError, save } = useSaver(saved);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length < 2) return setError("Enter the name of the contact person.");
        if (!EMAIL.test(email.trim())) return setError("Enter an email address like name@college.edu.");
        void save(() => saveContact(db, institution.id, { contact_name: name.trim(), contact_email: email.trim().toLowerCase() }));
      }}
    >
      <Input label="Official college email" value={contact.official_email} disabled readOnly />
      <Input label="Name" name="contact_name" value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />
      <Input label="Contact email" name="contact_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save the contact person"}
      </Button>
    </form>
  );
}

function JoinSettings({ db, institution, reload }: College) {
  const [days, setDays] = useState(String(institution.invitation_days));
  const [codes, setCodes] = useState(institution.join_codes_enabled);
  const [teachers, setTeachers] = useState(institution.teachers_create_courses);
  const { busy, error, setError, save } = useSaver(reload);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(days);
        if (!Number.isInteger(n) || n < 1 || n > 60) return setError("An invitation can stay open for 1 to 60 days.");
        void save(() => saveInstitution(db, institution.id, { invitation_days: n, join_codes_enabled: codes, teachers_create_courses: teachers }));
      }}
    >
      <Input label="Invitations stay open for (days)" name="invitation_days" type="number" min={1} max={60} value={days} help="For new invitations, and when you send one again." onChange={(e) => setDays(e.target.value)} />
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={codes} onChange={(e) => setCodes(e.target.checked)} name="join_codes" />
        <span>
          Students may join a course with a code from their teacher
          <span className="block text-muted-foreground">Switched off, only people you invite can join the college.</span>
        </span>
      </label>
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={teachers} onChange={(e) => setTeachers(e.target.checked)} name="teachers_create_courses" />
        <span>
          Teachers may add their own courses
          <span className="block text-muted-foreground">Switched off, only administrators add courses and choose their teachers.</span>
        </span>
      </label>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-joining">
        {busy ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
