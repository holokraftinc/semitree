"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { formFromProfile, suggestUsername, validateProfile, type FormErrors, type ProfileForm } from "@/lib/auth/profile";
import { ROUTES, innerNext, isRoute, safeNext } from "@/lib/auth/routes";
import { useAuth } from "../context";
import { BasicFields, CategoryFields, ExperienceFields, InterestFields, PrivacyFields, saveProfile, type SetField } from "../ProfileFields";
import { AuthCard, RequireAccount } from "./shared";

const STEPS = [
  { id: "basic", title: "About you", intro: "Your name and a username. Only the username is required." },
  { id: "category", title: "What describes you best?", intro: "This helps us suggest the right lessons. Everything here is optional." },
  { id: "interests", title: "Interests and goals", intro: "Pick as many as you like." },
  { id: "level", title: "Your experience level", intro: "Lessons open at this level. You can change it any time." },
  { id: "privacy", title: "Profile privacy", intro: "Choose who can see your profile." },
] as const;

export function OnboardingPage() {
  return (
    <RequireAccount allowIncomplete>
      <Onboarding />
    </RequireAccount>
  );
}

function Onboarding() {
  const { db, user, profile, refreshProfile } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState<ProfileForm>(() => {
    const f = formFromProfile(profile);
    if (!f.username) f.username = suggestUsername(f.first_name, f.last_name, user?.email);
    return f;
  });
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<FormErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = !!profile?.onboarding_completed;

  // Someone who already finished onboarding goes straight on. `next` is read from the address at that
  // moment, since the address can change while this page stays mounted.
  const leave = () => {
    let n = safeNext(new URLSearchParams(window.location.search).get("next"), ROUTES.dashboard);
    if (isRoute(n, ROUTES.onboarding)) n = safeNext(innerNext(n), ROUTES.dashboard);
    router.replace(n);
  };
  useEffect(() => {
    if (done) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const set: SetField = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const s = STEPS[step];
  const last = step === STEPS.length - 1;

  const goNext = async () => {
    const all = validateProfile(form);
    // Only the fields on this step block moving on.
    const here: FormErrors = {};
    const onStep: Record<string, (keyof ProfileForm)[]> = {
      basic: ["username", "first_name", "last_name"],
      category: ["institution", "course", "branch", "current_year", "field_of_study", "graduation_year", "company", "job_title", "industry", "years_of_experience", "startup_name", "business_interest", "research_field"],
    };
    for (const k of onStep[s.id] ?? []) if (all[k]) here[k] = all[k];
    if (Object.keys(here).length) {
      setErrors(here);
      return;
    }
    if (!last) {
      setStep(step + 1);
      window.scrollTo({ top: 0 });
      return;
    }
    if (Object.keys(all).length) {
      setErrors(all);
      setStep(0);
      return;
    }
    if (!db || !user) return;
    setBusy(true);
    setError(null);
    const err = await saveProfile(db, user.id, form, { completeOnboarding: true, previousAvatar: profile?.avatar_url });
    if (err) {
      setBusy(false);
      setError(err);
      if (err.includes("username")) {
        setErrors({ username: err });
        setStep(0);
      }
      return;
    }
    await refreshProfile();
    leave();
  };

  if (done) return null;
  return (
    <AuthCard
      wide
      title={s.title}
      intro={
        <>
          <span className="font-medium text-foreground">
            Step {step + 1} of {STEPS.length}.
          </span>{" "}
          {s.intro}
        </>
      }
    >
      <ol className="mb-6 flex gap-1" aria-hidden="true">
        {STEPS.map((x, i) => (
          <li key={x.id} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-brand" : "bg-muted"}`} />
        ))}
      </ol>
      <form
        data-testid={`onboarding-${s.id}`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void goNext();
        }}
      >
        {s.id === "basic" && <BasicFields form={form} set={set} errors={errors} />}
        {s.id === "category" && <CategoryFields form={form} set={set} errors={errors} />}
        {s.id === "interests" && <InterestFields form={form} set={set} errors={errors} />}
        {s.id === "level" && <ExperienceFields form={form} set={set} errors={errors} />}
        {s.id === "privacy" && <PrivacyFields form={form} set={set} errors={errors} />}
        {error && (
          <Alert variant="danger" className="mt-4">
            {error}
          </Alert>
        )}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="ghost" disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>
            Back
          </Button>
          <div className="flex gap-2">
            {s.id !== "basic" && !last && (
              <Button type="button" variant="outline" onClick={() => setStep(step + 1)} data-testid="onboarding-skip">
                Skip
              </Button>
            )}
            <Button type="submit" disabled={busy} data-testid="onboarding-next">
              {busy ? "Saving…" : last ? "Finish and go to my dashboard" : "Continue"}
            </Button>
          </div>
        </div>
      </form>
    </AuthCard>
  );
}
