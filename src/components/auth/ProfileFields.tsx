"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils/cn";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { uploadAvatar, removeAvatar, ownAvatarPath } from "@/lib/auth/avatar";
import {
  EXPERIENCE_LEVELS,
  INTERESTS,
  LEARNING_GOALS,
  USERNAME_RULE,
  LEGACY_GOALS,
  LEGACY_INTERESTS,
  STUDENT_STATUSES,
  normalizeUsername,
  statusOf,
  profileUpdate,
  usernameError,
  type FormErrors,
  type ProfileForm,
  type UserType,
} from "@/lib/auth/profile";
import { useAuth } from "./context";

export type SetField = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => void;

interface FieldsProps {
  form: ProfileForm;
  set: SetField;
  errors: FormErrors;
}

/** Saves the form to the signed-in user's profile. Returns an error message, or null. */
export async function saveProfile(db: SemitreeSupabase, userId: string, form: ProfileForm, opts: { completeOnboarding?: boolean; previousAvatar?: string | null } = {}): Promise<string | null> {
  const { data: free } = await db.rpc("username_available", { p_username: normalizeUsername(form.username) });
  if (free === false) return "That username is taken. Try another.";
  const { error } = await db.from("profiles").update(profileUpdate(form, opts)).eq("id", userId);
  if (error) return error.code === "23505" ? "That username is taken. Try another." : error.code === "23514" ? "One of the answers is too long or not allowed." : "Your profile couldn't be saved. Please try again.";
  // The old picture is removed only once the new one is saved.
  if (opts.previousAvatar && opts.previousAvatar !== form.avatar_url && ownAvatarPath(opts.previousAvatar, userId)) void removeAvatar(db, userId, opts.previousAvatar);
  return null;
}

function Initials({ name }: { name: string }) {
  const i = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return <span className="text-lg font-semibold text-brand">{i || "?"}</span>;
}

export function Avatar({ url, name, size = 64 }: { url: string | null | undefined; name: string; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-brand/10" style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimisation */}
      {url ? <img src={url} alt="" width={size} height={size} className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : <Initials name={name} />}
    </span>
  );
}

export function AvatarPicker({ form, set }: Pick<FieldsProps, "form" | "set">) {
  const { db, user } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = `${form.first_name} ${form.last_name}`.trim() || form.username;
  return (
    <div className="flex items-center gap-4">
      <Avatar url={form.avatar_url} name={name} />
      <div className="space-y-1">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted" disabled={busy || !db} onClick={() => input.current?.click()} data-testid="avatar-choose">
            {busy ? "Uploading…" : form.avatar_url ? "Change picture" : "Add a picture"}
          </button>
          {form.avatar_url && (
            <button type="button" className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted" onClick={() => set("avatar_url", null)} data-testid="avatar-remove">
              Remove
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">Optional. A square crop is made from the centre.</p>
        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          aria-label="Profile picture"
          data-testid="avatar-input"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f || !db || !user) return;
            setBusy(true);
            setError(null);
            const r = await uploadAvatar(db, user.id, f);
            setBusy(false);
            if (r.error) setError(r.error);
            else set("avatar_url", r.url);
          }}
        />
      </div>
    </div>
  );
}

/** Username with a live "is it free?" check. */
export function UsernameField({ form, set, errors }: FieldsProps) {
  const { db } = useAuth();
  const [state, setState] = useState<"idle" | "checking" | "free" | "taken">("idle");
  const value = normalizeUsername(form.username);
  useEffect(() => {
    if (!db || usernameError(value)) {
      setState("idle");
      return;
    }
    setState("checking");
    let live = true;
    const t = setTimeout(async () => {
      const { data } = await db.rpc("username_available", { p_username: value });
      if (live) setState(data === false ? "taken" : "free");
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [db, value]);
  const help = state === "checking" ? "Checking…" : state === "free" ? "Available." : USERNAME_RULE;
  return (
    <Input
      label="Username"
      required
      name="username"
      autoComplete="username"
      value={form.username}
      onChange={(e) => set("username", e.target.value.toLowerCase().replace(/\s/g, "_"))}
      help={help}
      error={errors.username ?? (state === "taken" ? "That username is taken. Try another." : undefined)}
      data-testid="username"
    />
  );
}

export function BasicFields(props: FieldsProps) {
  const { form, set, errors } = props;
  return (
    <div className="space-y-4">
      <AvatarPicker form={form} set={set} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="First name" name="given-name" autoComplete="given-name" value={form.first_name} onChange={(e) => set("first_name", e.target.value)} error={errors.first_name} data-testid="first-name" />
        <Input label="Last name" name="family-name" autoComplete="family-name" value={form.last_name} onChange={(e) => set("last_name", e.target.value)} error={errors.last_name} data-testid="last-name" />
      </div>
      <UsernameField {...props} />
    </div>
  );
}

function ChoiceCards<T extends string>({ name, value, options, onChange, testid }: { name: string; value: T | ""; options: { id: T; label: string; hint?: string }[]; onChange: (v: T) => void; testid: string }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <label
          key={o.id}
          className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm", value === o.id ? "border-brand bg-brand/5" : "border-border hover:bg-muted/50")}
          data-testid={`${testid}-${o.id}`}
        >
          <input type="radio" name={name} className="mt-0.5" checked={value === o.id} onChange={() => onChange(o.id)} />
          <span>
            <span className="font-medium">{o.label}</span>
            {o.hint && <span className="block text-xs text-muted-foreground">{o.hint}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

export function CategoryFields({ form, set, errors }: FieldsProps) {
  const t = form.user_type;
  const field = (key: keyof ProfileForm, label: string, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <Input key={key} label={label} value={form[key] as string} onChange={(e) => set(key, e.target.value as never)} error={errors[key]} data-testid={`field-${key}`} {...extra} />
  );
  return (
    <div className="space-y-5">
      <ChoiceCards
        name="I am a"
        value={statusOf(t, form.education_stage)}
        options={[...STUDENT_STATUSES.map((o) => ({ id: o.id, label: o.label })), ...(t === "entrepreneur" ? [{ id: "entrepreneur", label: "Entrepreneur" }] : [])]}
        onChange={(id) => {
          const o = STUDENT_STATUSES.find((x) => x.id === id);
          set("user_type", o ? o.user_type : (id as UserType));
          set("education_stage", o?.stage ?? "");
        }}
        testid="user-type"
      />
      {t === "student" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("institution", "Institution")}
          {field("course", form.education_stage === "school" ? "Class or board" : form.education_stage === "diploma" ? "Diploma" : "Degree", { placeholder: form.education_stage === "diploma" ? "e.g. Diploma in Electronics" : "e.g. B.Tech, M.Sc." })}
          {field("branch", "Branch", { placeholder: "e.g. Electronics and Communication" })}
          {field("field_of_study", "Field of study", { placeholder: "e.g. Electronics" })}
          {field("current_year", "Current year", { inputMode: "numeric", placeholder: "e.g. 2" })}
          {field("graduation_year", "Graduation year", { inputMode: "numeric", placeholder: "e.g. 2027" })}
        </div>
      )}
      {t === "working_professional" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("company", "Company")}
          {field("job_title", "Job title")}
          {field("industry", "Industry")}
          {field("years_of_experience", "Years of experience", { inputMode: "numeric" })}
        </div>
      )}
      {t === "entrepreneur" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("startup_name", "Startup or company name")}
          {field("business_interest", "Business interest", { placeholder: "e.g. chip design services" })}
        </div>
      )}
      {t === "researcher" && (
        <div className="grid gap-4 sm:grid-cols-2">
          {field("institution", "Institution")}
          {field("research_field", "Research field")}
        </div>
      )}
      {t && <p className="text-xs text-muted-foreground">All of these are optional.</p>}
    </div>
  );
}

function Chips({ options, value, onChange, testid }: { options: readonly { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; testid: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
            className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-brand bg-brand text-brand-foreground" : "border-border hover:bg-muted")}
            data-testid={`${testid}-${o.id}`}
          >
            {on ? "✓ " : ""}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function InterestFields({ form, set }: FieldsProps) {
  return (
    <div className="space-y-6">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Interests (choose any)</legend>
        <Chips options={[...INTERESTS, ...LEGACY_INTERESTS.filter((l) => form.areas_of_interest.includes(l.id))]} value={form.areas_of_interest} onChange={(v) => set("areas_of_interest", v)} testid="interest" />
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Learning goals (choose any)</legend>
        <Chips options={[...LEARNING_GOALS, ...LEGACY_GOALS.filter((l) => form.learning_goals.includes(l.id))]} value={form.learning_goals} onChange={(v) => set("learning_goals", v)} testid="goal" />
      </fieldset>
    </div>
  );
}

export function ExperienceFields({ form, set }: FieldsProps) {
  return <ChoiceCards name="Experience level" value={form.experience_level} options={EXPERIENCE_LEVELS} onChange={(v) => set("experience_level", v)} testid="level" />;
}

export function PrivacyFields({ form, set }: FieldsProps) {
  const pub = form.profile_visibility === "public";
  const canShow = (k: "company" | "institution" | "job_title") => !!(form[k] as string).trim() || (k === "company" && !!form.startup_name.trim());
  return (
    <div className="space-y-4">
      <ChoiceCards
        name="Profile visibility"
        value={form.profile_visibility}
        options={[
          { id: "private", label: "Private", hint: "Only you can see your profile." },
          { id: "public", label: "Public", hint: `Anyone can see your name, username, picture, category, level and interests at /profile/?u=${normalizeUsername(form.username) || "username"}.` },
        ]}
        onChange={(v) => set("profile_visibility", v)}
        testid="visibility"
      />
      {pub && (
        <fieldset className="space-y-2 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">Also show on my public profile</legend>
          {(
            [
              ["show_company", "company", "Company"],
              ["show_institution", "institution", "Institution"],
              ["show_job_title", "job_title", "Job title"],
            ] as const
          ).map(([flag, k, label]) => (
            <label key={flag} className={cn("flex items-center gap-2 text-sm", !canShow(k) && "text-muted-foreground")}>
              <input type="checkbox" checked={form[flag]} disabled={!canShow(k)} onChange={(e) => set(flag, e.target.checked)} data-testid={flag} />
              {label}
              {!canShow(k) && <span className="text-xs">(not filled in)</span>}
            </label>
          ))}
        </fieldset>
      )}
      <p className="text-xs text-muted-foreground">Your email address, course, graduation year, goals and settings are never shown to anyone.</p>
    </div>
  );
}
