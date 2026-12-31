# College onboarding (academic platform, Phase 2)

A college registers, Semitree approves it, its administrator invites teachers and students, and they join with their own
Semitree account. It builds on the tables and rules of [ACADEMIC_PLATFORM.md](./ACADEMIC_PLATFORM.md).

**Off by default.** Until `NEXT_PUBLIC_ACADEMIC_ENABLED=true`, the pages are 404, left out of the build and linked from nowhere.

| What | Where |
|---|---|
| Tables, functions, rules | `supabase/migrations/20261231002900_college_onboarding.sql` |
| Check after applying (every row must say OK) | `supabase/verify/verify_college_onboarding.sql` |
| Undo | `supabase/rollback/20261231002900_college_onboarding_rollback.sql` |
| Email function | `supabase/functions/academic-mail/`, logic in `supabase/functions/_shared/academic/mail.ts` |
| Pages | `src/app/college/`, `src/components/college/`, `src/lib/college/` |
| Tests | `supabase/tests/022_college_onboarding.sql`, `mail.test.ts`, `src/lib/college/college.test.ts`, `npm run e2e:college` |

## Pages

| Address | For |
|---|---|
| `/college/` | Everybody signed in: colleges, open invitations, registrations, notifications |
| `/college/register/` | Registering a college |
| `/college/application/?id=` | Its status, for the person who sent it |
| `/college/invitation/#t=` | Where an invitation link leads. Works signed out |
| `/college/manage/?id=&tab=` | College administrators; department administrators see their own people only |
| `/college/review/` | Semitree's own administrators (`private.platform_admins`) |

## How it works

* **Registering gives no rights.** It creates a pending college and nothing else. The same name, website domain or official address
  can't be registered while another one is waiting, open or suspended. One person can have three waiting registrations.
* **Approval names the first administrator:** the applicant, or whoever owns the official address, who then gets an invitation.
  The approval page says whether the applicant's confirmed address *is* the official one.
* **Invitation links** hold a random 256-bit secret behind the `#`, which browsers don't send to servers. The database keeps only its
  SHA-256. A link works once, for the invited and confirmed address, until it ends (14 days, or 1 to 60 as the college sets).
  "Send again" makes a new link and ends the old one. The link can't be shown a second time.
* **No account is made for anybody.** The person signs in or signs up as usual. The invitation page shows a visitor only a hint of
  the address, and never whether an account exists.
* **CSV import** checks every row in the database, first as a preview that saves nothing, then again on confirming. Good rows are
  invited together, the others are left out and listed with the reason. Everybody is invited as a student: a role column is ignored
  and the function has no way to give another role. At most 1,000 rows and 1 MB in one file.
* **Notifications** are saved in `notifications` by triggers and shown under My colleges. The email function sends the same ones.
* **The last administrator** of a college can't be deactivated or removed.
* **Limits:** one email a minute and five a day to one address; 5,000 invitation emails a day for one college.
* **Logos** are redrawn in the browser at 512 px at most and kept in the private bucket `institution-logos`.

## Turning it on

### 1. Database

Back up first ([BACKUP_AND_RECOVERY.md](./BACKUP_AND_RECOVERY.md)). In the SQL Editor run, in this order:

1. migrations 26, 27 and 28, if they aren't there yet (ACADEMIC_PLATFORM.md, "Applying it"), then `verify_academic_platform.sql`;
2. `20261231002900_college_onboarding.sql`;
3. `verify_college_onboarding.sql`. Every row must say OK;
4. make yourself a Semitree administrator, with the address you sign in with:

   ```sql
   insert into private.platform_admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
   ```

### 2. Sign-in settings (Supabase dashboard)

* **Authentication → Sign In / Providers → Email → Confirm email** must be on. Accepting an invitation relies on it.
* **Authentication → URL Configuration → Redirect URLs** must contain `https://semitree.in/**` (it does if sign-up works today).
* **Authentication → Emails → SMTP Settings:** set up your own sender. Supabase's built-in one sends only a few messages an hour, so
  a class that signs up together would wait for its confirmation emails. With Resend: host `smtp.resend.com`, port `465`, user
  `resend`, password = an API key. Then raise the email limit under **Authentication → Rate Limits**.

### 3. Email provider (Resend)

Without this step everything works except email: the pages show each invitation link to copy, and offer the links of a class list as
a file.

1. Create an account at resend.com. **Domains → Add domain** → `semitree.in`, and add the DNS records it shows where the domain is
   managed. Wait for "Verified".
2. **API Keys → Create** with "Sending access" for that domain only.
3. In Terminal, in the repository folder:

   ```sh
   supabase link --project-ref attmgzuwwedbbctgarau
   supabase secrets set RESEND_API_KEY=<the key> ACADEMIC_MAIL_FROM="Semitree <colleges@semitree.in>" \
     SITE_URL=https://semitree.in ALLOWED_ORIGINS=https://semitree.in,https://www.semitree.in
   supabase functions deploy academic-mail --no-verify-jwt
   ```

   `ACADEMIC_MAIL_REPLY_TO` is optional. `--no-verify-jwt` because the function itself asks Supabase Auth who is calling and
   answers 401 to anybody else (also in `supabase/config.toml`).

`ALLOWED_ORIGINS` is shared by all functions of the project: if it is already set, keep its addresses in the list.

The key lives only in the function's secrets. Never put it in the repository, in `deploy.yml` or in a `NEXT_PUBLIC_` variable.
Resend's free plan sends 100 emails a day and 3,000 a month (checked 2026-12-31), so a larger class list needs a paid plan. When the
provider refuses, the import offers the links as a file.

### 4. The site

In `.github/workflows/deploy.yml` uncomment `NEXT_PUBLIC_ACADEMIC_ENABLED: "true"` and merge to `main`. "For colleges" appears in the
footer and "My colleges" in the account menu.

### 5. Check

Register a test college → approve it at `/college/review/` → invite an address of yours as a teacher → open the link in a private
window → accept. Then suspend the test college on the approval page.

## Turning it off

Comment the flag out again and deploy: the pages are gone and the data stays. To remove the database part, run the rollback file.
It refuses while a college exists, unless told that deleting is meant (see its first lines). Run it before the rollback of Phase 1.

## Not in Phase 2

Pages for courses (the count and the filter read courses that a later phase creates), assignments, exams and marks; moving a person
between roles (remove, then invite with the other role); changing a college's name or official address from the site.
