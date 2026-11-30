# Semitree — Database Architecture (Supabase)

> **Status (2026-11-30):** superseded for the tables by Ankur's Phase 6 brief;
> the implemented schema, policies and setup are in [SUPABASE.md](./SUPABASE.md).
> The auth flows in Part B still apply.
>
> **Original status:** Phase 0 proposal (2026-11-29). Nothing is applied to any database
> yet. Covers System 11 (Supabase backend), and the data and auth sides of
> Systems 9 (authentication), 10 (personal learning workspace) and 12 (sharing)
> in [MASTER_ARCHITECTURE.md](./MASTER_ARCHITECTURE.md). Supersedes the "future
> domain models" sketched in `src/lib/data/types.ts` and
> [DATA_MODEL.md](./DATA_MODEL.md), which are left unchanged.
>
> **Part A** is the database (schema, RLS, Storage, RPCs, Edge Functions).
> **Part B** is the authentication flows.
>
> The 3D engine never talks to Supabase. It hands serialised state to its host
> through ports ([3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md) §4), and
> `src/lab-host` writes it here.

# Part A — Database

## 1. Scope and principles

- Supabase stores **user-generated data only**: Postgres for records, Storage
  for exploration thumbnails. Lessons, tools, lab content, equipment, materials
  and companies stay as typed TS data in the repo; articles stay in WordPress.
- **Private by default.** Every row is readable only by its owner until the
  owner shares it; authorisation is enforced in Postgres (RLS and
  `security definer` RPCs) and in Edge Functions, never only in the browser.
- User rows reference content by a **stable key pair** `target_type` +
  `target_key` (the slug used in the repo or in WordPress). There are no foreign
  keys to content, so content can be edited or removed without breaking the DB;
  the app shows a "no longer available" state for orphaned keys.
- Every table: `uuid` primary key (or a natural composite key), `user_id`
  referencing `auth.users(id) on delete cascade`, `created_at`/`updated_at`,
  **RLS enabled**, owner-only policies by default.
- Public data is read only through `security definer` functions that return a
  fixed, safe column list.
- Schema changes ship as numbered SQL files in `supabase/migrations/`, applied
  with the Supabase CLI. Generated TS types live in
  `src/lib/supabase/database.types.ts`.

## 2. Entity relationship diagram

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "has"
  AUTH_USERS ||--o{ LEARNING_PROGRESS : "tracks"
  AUTH_USERS ||--o{ BOOKMARKS : "saves"
  AUTH_USERS ||--o{ NOTES : "writes"
  AUTH_USERS ||--o{ EXPLORATIONS : "owns"
  AUTH_USERS ||--o{ QUIZ_ATTEMPTS : "answers"
  AUTH_USERS ||--o{ LAB_MILESTONES : "achieves"
  EXPLORATIONS ||--o{ NOTES : "annotated by"
  EXPLORATIONS ||--o{ EXPLORATIONS : "forked into"

  AUTH_USERS {
    uuid id PK
    text email
    jsonb raw_user_meta_data "name, avatar from Google"
  }
  PROFILES {
    uuid id PK "= auth.users.id"
    citext username UK "nullable, for public pages"
    text display_name
    text avatar_url
    learner_role role
    experience_level experience
    text_array interests "domain ids or learning path ids"
    text organization
    text country "default IN"
    boolean marketing_opt_in
    timestamptz onboarding_completed_at
    timestamptz created_at
    timestamptz updated_at
  }
  LEARNING_PROGRESS {
    uuid user_id PK,FK
    text topic_key PK "domain:slug, same as localStorage"
    text domain
    smallint progress "0-100, max wins"
    timestamptz completed_at "never cleared"
    timestamptz last_seen_at
  }
  BOOKMARKS {
    uuid id PK
    uuid user_id FK
    content_type target_type
    text target_key
    text title_snapshot
    text href_snapshot
    timestamptz created_at
  }
  NOTES {
    uuid id PK
    uuid user_id FK
    content_type target_type "nullable"
    text target_key "nullable"
    uuid exploration_id FK "nullable"
    text title
    text body "markdown text, max 20k"
    timestamptz created_at
    timestamptz updated_at
  }
  EXPLORATIONS {
    uuid id PK
    uuid user_id FK
    subject_type subject_type "lab or tool"
    text subject_key "chip, transistor, mosfet-iv-explorer"
    text domain
    smallint schema_version
    jsonb state "LabStateEnvelope or tool codec output, max 32 KB"
    text thumbnail_path "Storage object, nullable"
    text title
    text description
    visibility visibility
    text share_slug UK "nullable until shared"
    uuid forked_from FK "nullable"
    timestamptz published_at
    timestamptz created_at
    timestamptz updated_at
  }
  LAB_MILESTONES {
    uuid user_id PK,FK
    text milestone_key PK "chip:level-6, transistor:switched-on, tour:finfet-basics"
    timestamptz achieved_at
  }
  QUIZ_ATTEMPTS {
    uuid id PK
    uuid user_id FK
    text lesson_slug
    text question_id
    boolean correct
    timestamptz created_at
  }
```

`LAB_MILESTONES` records lab progress events from the engine's `onProgress`
port (levels visited, experiments done, tours completed). `QUIZ_ATTEMPTS` is
optional and records answers to the existing `KnowledgeCheck` component.

## 3. Types and tables (DDL sketch)

```sql
-- 0001_profiles.sql -------------------------------------------------------
create extension if not exists citext;

create type learner_role as enum
  ('student','engineer','researcher','educator','industry_professional','other');
create type experience_level as enum ('beginner','engineer','advanced');

create table public.profiles (
  id                       uuid primary key references auth.users(id) on delete cascade,
  username                 citext unique check (username ~ '^[a-z0-9_]{3,30}$'),
  display_name             text check (char_length(display_name) <= 80),
  avatar_url               text,
  role                     learner_role,
  experience               experience_level,
  interests                text[] not null default '{}',
  organization             text check (char_length(organization) <= 120),
  country                  text not null default 'IN',
  marketing_opt_in         boolean not null default false,
  onboarding_completed_at  timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

-- Shared updated_at trigger
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create a profile row for every new auth user (Google fills name/avatar)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url'
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 0002_learning_data.sql --------------------------------------------------
create type content_type as enum (
  'semi_lesson','lesson','concept','semi_tool','tool',
  'equipment','material','company','supply_chain','research_topic',
  'article','exploration',
  'lab','lab_level','lab_part','lab_tour'
);
-- lab target keys: lab = 'chip'; lab_level = 'chip:5'; lab_part = 'transistor/finfet:gate';
-- lab_tour = 'finfet-basics'. Part ids are stable (model spec §3).

create table public.lab_milestones (
  user_id        uuid not null references auth.users(id) on delete cascade,
  milestone_key  text not null check (char_length(milestone_key) <= 200),
  achieved_at    timestamptz not null default now(),
  primary key (user_id, milestone_key)
);

create table public.learning_progress (
  user_id       uuid not null references auth.users(id) on delete cascade,
  topic_key     text not null check (char_length(topic_key) <= 200),
  domain        text not null,
  progress      smallint not null default 0 check (progress between 0 and 100),
  completed_at  timestamptz,
  last_seen_at  timestamptz not null default now(),
  primary key (user_id, topic_key)
);

create table public.bookmarks (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  target_type     content_type not null,
  target_key      text not null check (char_length(target_key) <= 200),
  title_snapshot  text not null check (char_length(title_snapshot) <= 200),
  href_snapshot   text not null check (href_snapshot like '/%'),
  created_at      timestamptz not null default now(),
  unique (user_id, target_type, target_key)
);
create index bookmarks_user_created on public.bookmarks (user_id, created_at desc);

-- 0003_explorations.sql ---------------------------------------------------
create type visibility as enum ('private','unlisted','public');
create type subject_type as enum ('lab','tool');

create table public.explorations (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  subject_type    subject_type not null,
  subject_key     text not null,           -- lab id or SemiTool slug
  domain          text not null default 'semiconductors',
  schema_version  smallint not null default 1,
  state           jsonb not null check (pg_column_size(state) <= 32768),
  thumbnail_path  text,                    -- '<user_id>/<exploration_id>.webp' in Storage
  title           text not null check (char_length(title) between 1 and 120),
  description     text check (char_length(description) <= 2000),
  visibility      visibility not null default 'private',
  share_slug      text unique check (share_slug ~ '^[A-Za-z0-9_-]{8,16}$'),
  forked_from     uuid references public.explorations(id) on delete set null,
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (visibility = 'private' or share_slug is not null)
);
create index explorations_user_updated on public.explorations (user_id, updated_at desc);
create index explorations_public on public.explorations (subject_type, subject_key, published_at desc)
  where visibility = 'public';

-- 0004_notes.sql ----------------------------------------------------------
create table public.notes (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  target_type     content_type,
  target_key      text,
  exploration_id  uuid references public.explorations(id) on delete cascade,
  title           text check (char_length(title) <= 120),
  body            text not null check (char_length(body) <= 20000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((target_type is not null and target_key is not null) or exploration_id is not null)
);
create index notes_user_target on public.notes (user_id, target_type, target_key);
create index notes_user_updated on public.notes (user_id, updated_at desc);
```

`updated_at` triggers are attached to `explorations` and `notes` the same way as
`profiles`.

## 4. Row Level Security

```sql
alter table public.profiles          enable row level security;
alter table public.learning_progress enable row level security;
alter table public.bookmarks         enable row level security;
alter table public.explorations      enable row level security;
alter table public.notes             enable row level security;
alter table public.lab_milestones    enable row level security;

-- Owner-only CRUD (pattern repeated per table)
create policy "own rows" on public.bookmarks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
-- same for learning_progress, notes, explorations, lab_milestones, quiz_attempts

-- profiles: owner may read/update own row; insert is done by trigger only
create policy "read own profile"   on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- notes on an exploration must belong to an exploration the user owns
create policy "note exploration owned" on public.notes as restrictive
  for all to authenticated
  with check (exploration_id is null or exists (
    select 1 from public.explorations e
    where e.id = exploration_id and e.user_id = (select auth.uid())));
```

`anon` has **no** direct table access. Public reads go through functions:

```sql
-- Shared exploration by slug (unlisted or public), with safe author fields only
create or replace function public.get_shared_exploration(p_slug text)
returns table (id uuid, subject_type subject_type, subject_key text,
               schema_version smallint, state jsonb, thumbnail_path text,
               title text, description text, visibility visibility,
               published_at timestamptz, author_name text, author_username citext,
               author_avatar text)
language sql stable security definer set search_path = public as $$
  select e.id, e.subject_type, e.subject_key, e.schema_version, e.state,
         e.thumbnail_path, e.title, e.description,
         e.visibility, e.published_at, p.display_name, p.username, p.avatar_url
  from explorations e join profiles p on p.id = e.user_id
  where e.share_slug = p_slug and e.visibility in ('unlisted','public');
$$;
grant execute on function public.get_shared_exploration(text) to anon, authenticated;

-- Public gallery (paged)
create or replace function public.list_public_explorations(
  p_subject_key text default null, p_limit int default 24, p_before timestamptz default null)
returns setof … -- same safe column list, visibility = 'public' only, limit <= 50
```

### 4.1 Storage

| Bucket | Public? | Path | Policies |
|---|---|---|---|
| `exploration-thumbnails` | No (private bucket) | `<user_id>/<exploration_id>.webp` | Owner may insert/update/delete objects whose first path segment is `auth.uid()`; `select` allowed for anyone only when the matching exploration is `unlisted` or `public` (policy joins `explorations` on `thumbnail_path`). Max 300 KB, `image/webp` or `image/png` only. |

Shared views and the social-preview endpoint get short-lived signed URLs (or
the endpoint streams the image), so thumbnails of private explorations are
never reachable.

## 5. Server-side helpers (RPC and Edge Functions)

| Function | Purpose |
|---|---|
| `upsert_progress(topic_key, domain, progress, completed)` | Applies today's local rule server-side: `progress = greatest(old, new)`, `completed_at = coalesce(old.completed_at, case when completed then now() end)`. |
| `merge_local_data(payload jsonb)` | One-time merge after first sign-in: progress rows (via the same rule) and bookmarks (`on conflict do nothing`). Size-capped. |
| `share_exploration(id, visibility)` | Sets visibility; generates a random `share_slug` if missing; sets `published_at` for public. |
| `fork_exploration(p_slug)` | Copies a shared exploration into the caller's account (`forked_from` set, visibility private). |
| `get_shared_exploration`, `list_public_explorations` | Public reads (§4). |
| `record_milestone(key)` | Idempotent insert into `lab_milestones` (`on conflict do nothing`). |
| Edge Function `delete-account` | Uses the service role (secret only in Supabase) to delete the caller's Storage objects and `auth.users` row; tables cascade. |
| Edge Function `export-data` | Returns the caller's rows as JSON (DPDP Act data access). |
| Edge Function / Worker `share-preview` | Serves OG tags + thumbnail for `semitree.in/s/<slug>` and redirects browsers to the lab (MASTER_ARCHITECTURE §6). Reads only via `get_shared_exploration`. |

All are `security definer` with `set search_path = public` and validate
`auth.uid()` explicitly where they write.

## 6. Mapping from today's localStorage

| localStorage key | Table | Merge rule |
|---|---|---|
| `semitree:learning-progress:v1` | `learning_progress` (`topic_key` unchanged) | max progress, completion sticky |
| `semitree:recent:v1` | stays local (UI convenience only) | — |
| `semitree:recent-searches` | stays local | — |
| new `semitree:bookmarks:v1` (anonymous bookmarks) | `bookmarks` | union |

After a successful merge the local copy is kept (not deleted), and a flag
`semitree:merged:<user_id>` prevents re-merging.

## 7. Exploration state contract

`state` is opaque JSON to the database. For labs it is the engine's
`LabStateEnvelope` (`{ engine: "semitree-lab", lab, version, state }`, see
3D_ENGINE_ARCHITECTURE §2); for existing 2D tools it is the tool codec output:

```ts
// src/lib/explorations/registry.ts (pure TS)
export interface ExplorationCodec<S> {
  toolSlug: string;          // matches SemiTool.slug
  schemaVersion: number;
  encode(state: S): unknown; // JSON-safe, small
  decode(json: unknown, version: number): S | null; // validate + migrate, never throw
}
```

Examples: 2D `mosfet-iv-explorer` → `{ knPrime: 200, wl: 10, vth: 0.5 }`;
Chip Explorer → `{ level: 5, selection: "transistor/finfet:gate", explode: 0.6,
isolate: ["metal-gate","high-k"], camera: {…}, sim: { vgs: 0.8, vds: 0.5 } }`.
`hydrateLab` / `decode` returning `null` shows "this saved exploration was made
with an older version of the lab".

## 8. Sizing and limits

- Expected early scale: thousands of users, tens of rows each — well within the
  Supabase free/pro tiers. All list queries are `(user_id, updated_at desc)`
  index scans.
- Per-row caps (state 32 KB, note 20 k chars) prevent abuse; a per-user cap
  (e.g. 500 explorations, 2 000 notes) is enforced by a `before insert` trigger
  before public launch.

---

# Part B — Authentication flows

> Provider: **Supabase Auth** (Google OAuth + email/password), running in the
> browser because the site is a static export on GitHub Pages
> (MASTER_ARCHITECTURE §6). Lab routes never require sign-in.

> **Status:** Phase 0 proposal (2026-11-29). Nothing here is implemented yet.
> Provider: **Supabase Auth** (Google OAuth + email/password), running entirely
> in the browser because the site is a static export on GitHub Pages. See
> [ARCHITECTURE.md](./ARCHITECTURE.md) §C.4 for why.

## 9. Ground rules

- **Authentication gates personal data, never learning content.** No existing
  page requires sign-in. Signed-out visitors see a *Sign in* link in the header
  (only when `NEXT_PUBLIC_ACCOUNTS_ENABLED=true`).
- **PKCE flow** (`flowType: "pkce"`) for OAuth and email links. Session (access
  + refresh token) is stored by supabase-js in `localStorage` and refreshed
  automatically.
- **RLS is the real access control.** Client-side guards (`AuthGuard`) only
  decide what to render.
- **Lazy loading.** The root layout checks synchronously for a stored session
  key (`sb-<project-ref>-auth-token`). Only if one exists, or the user clicks an
  account action, is `@supabase/supabase-js` dynamically imported.
- **Trailing slashes.** All redirect URLs end with `/` to match
  `trailingSlash: true`.
- **Safe redirects.** `next` must be a same-origin relative path (`/^\/(?!\/)/`),
  otherwise it falls back to `/dashboard/`.

## 10. Routes

| Route | Purpose |
|---|---|
| `/login/` | Google button + email/password form, "Forgot password?" |
| `/signup/` | Google button + email/password/name form, consent text |
| `/auth/callback/` | Receives `?code=` from OAuth, runs `exchangeCodeForSession` |
| `/auth/confirm/` | Receives `?token_hash=&type=` from email links, runs `verifyOtp` |
| `/auth/reset/` | Set a new password after a recovery link |
| `/onboarding/` | First-run profile steps |
| `/dashboard/`, `/account/` | Signed-in only (client guard → `/login/?next=…`) |

## 11. Google SSO

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant S as semitree.in (static JS)
  participant SA as Supabase Auth
  participant G as Google
  participant DB as Postgres (RLS)

  U->>S: Click "Continue with Google" (on /login/ or Save prompt)
  S->>S: stash pending action + next in sessionStorage
  S->>SA: signInWithOAuth({provider:"google",<br/>redirectTo:"https://semitree.in/auth/callback/?next=…"})<br/>PKCE code_verifier kept in localStorage
  SA->>G: redirect to Google consent
  U->>G: choose account, consent
  G->>SA: authorization code → /auth/v1/callback
  SA->>S: redirect /auth/callback/?code=…&next=…
  S->>SA: exchangeCodeForSession(code + verifier)
  SA-->>S: session (JWT + refresh token)
  Note over SA,DB: first sign-in → trigger creates profiles row<br/>(name + avatar from Google)
  S->>DB: select profiles where id = auth.uid()
  alt onboarding_completed_at is null
    S->>U: /onboarding/?next=…
  else
    S->>DB: merge_local_data (once per user)
    S->>U: redirect to next (or /dashboard/)
  end
```

**Setup (done by Ankur in the Google Cloud and Supabase dashboards):** Google Cloud OAuth client
(Web) with authorised redirect URI
`https://<project-ref>.supabase.co/auth/v1/callback`; Supabase → Auth →
Providers → Google (client id/secret); Supabase → Auth → URL configuration:
Site URL `https://semitree.in`, redirect allow-list
`https://semitree.in/auth/callback/`, `https://semitree.in/auth/confirm/`,
`https://semitree.in/auth/reset/`, `http://localhost:3000/**`. OAuth consent
screen published with the semitree.in domain verified.

## 12. Email / password

### 12.1 Sign-up and email confirmation

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant S as semitree.in
  participant SA as Supabase Auth
  participant M as SMTP (custom)

  U->>S: name, email, password (≥ 8, checked against leaked list)
  S->>SA: signUp({email, password,<br/>options:{data:{full_name}, emailRedirectTo:"…/auth/confirm/?next=/onboarding/"}})
  SA->>M: confirmation email
  SA-->>S: user created, no session yet
  S->>U: "Check your inbox" screen (resend after 60 s)
  U->>S: opens link /auth/confirm/?token_hash=…&type=email&next=…
  S->>SA: verifyOtp({token_hash, type:"email"})
  SA-->>S: session
  S->>U: /onboarding/
```

The confirmation and recovery email templates are changed to link to the site
with `{{ .TokenHash }}` (kept in `supabase/templates/`), e.g.
`{{ .SiteURL }}/auth/confirm/?token_hash={{ .TokenHash }}&type=email`. This works
across devices (PKCE links opened in another browser would otherwise fail).

### 12.2 Sign-in

`signInWithPassword({ email, password })` → session → same post-auth steps as
Google (profile check, merge, redirect). Errors are shown generically ("Email
or password is incorrect") to avoid account enumeration.

### 12.3 Password reset

```mermaid
sequenceDiagram
  actor U as User
  participant S as semitree.in
  participant SA as Supabase Auth
  U->>S: "Forgot password?" → email
  S->>SA: resetPasswordForEmail(email, {redirectTo:"…/auth/reset/"})
  SA-->>U: recovery email (token_hash link)
  U->>S: /auth/confirm/?token_hash=…&type=recovery&next=/auth/reset/
  S->>SA: verifyOtp({type:"recovery"})
  S->>U: /auth/reset/ form
  U->>S: new password
  S->>SA: updateUser({password})
  S->>U: /dashboard/
```

### 12.4 Same email via Google and password

Supabase links identities with the same **verified** email automatically. A
user who signed up with email can later use Google and land in the same
account. The account page lists linked identities.

## 13. Session lifecycle

```mermaid
stateDiagram-v2
  [*] --> Anonymous: no stored session
  [*] --> Restoring: stored session key found
  Restoring --> SignedIn: getSession() valid / refreshed
  Restoring --> Anonymous: refresh failed
  Anonymous --> Authenticating: Sign in / Save clicked
  Authenticating --> SignedIn: callback / confirm / password ok
  Authenticating --> Anonymous: cancelled or error
  SignedIn --> Onboarding: profile incomplete
  Onboarding --> SignedIn: finished or skipped
  SignedIn --> Anonymous: signOut() / token revoked
```

- `AuthProvider` subscribes to `onAuthStateChange` and exposes
  `{ status, user, profile }`.
- Sign-out: `supabase.auth.signOut()`; local anonymous data stays.
- Multiple tabs stay in sync through the storage event supabase-js emits.

## 14. "Save" while signed out (intent preservation)

1. The lab (through its `onSave` port) or a 2D explorer hands over its current
   state; the user clicks *Save*.
2. `SignInPrompt` opens (modal, not a page change). The pending action
   `{ kind: "save-exploration", toolSlug, state, returnTo }` goes to
   `sessionStorage` under `semitree:pending-action`.
3. After any successful auth path, the callback page reads the pending action,
   completes it via `RemoteStore`, clears it, and redirects to `returnTo` with a
   "Saved" toast. Onboarding, if needed, runs first and keeps `next`.

Bookmarks, notes and *Save a copy* on shared explorations use the same mechanism.
The lab itself never knows whether the user is signed in; it only sees whether
the host passed `capabilities.canPersist`.

## 15. Anonymous → account data merge

On the first `SignedIn` state per user per browser:

```mermaid
flowchart LR
  A[SignedIn] --> B{merged flag set for this user?}
  B -- yes --> Z[done]
  B -- no --> C[read local progress + bookmarks]
  C --> D[rpc merge_local_data]
  D --> E[set merged flag]
  E --> Z
```

Local data is never deleted, so signing out leaves the anonymous experience as
it was.

## 16. Security checklist

- [ ] RLS enabled on every table; tests in `supabase/tests` (pgTAP) for
      owner-only access and anon denial.
- [ ] Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the
      build; service-role key never in the repo or Actions.
- [ ] Redirect allow-list limited to semitree.in paths + localhost.
- [ ] Leaked-password protection and minimum length on; email confirmation
      required.
- [ ] Custom SMTP configured; Auth rate limits reviewed.
- [ ] CAPTCHA (hCaptcha/Turnstile, supported by Supabase Auth) on sign-up if
      abuse appears.
- [ ] `next` parameter validation unit-tested.
- [ ] No user identifiers or emails sent to GA4.
