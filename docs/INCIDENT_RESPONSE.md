# Incident response

What to do if you think Semitree has been attacked or data has leaked. Keep calm, work through the steps in order,
and write down what you see and when (times in IST). These notes matter later for users, for CERT-In and for
fixing the cause.

Systems in scope:

- **semitree.in:** static site on GitHub Pages, deployed from `main` by GitHub Actions;
- **Supabase:** accounts, Chip Lab designs and shares, progress, storage;
- **cms.semitree.in:** WordPress;
- **the GitHub repository** and its secrets;
- **the domain and DNS** at the registrar.

## 1. Detect

Signs to take seriously:

- `private.security_events` shows many `rate_limit.reached` or `row_cap.reached` events from one user or IP hash
  ([SECURITY_MONITORING.md](SECURITY_MONITORING.md));
- Supabase Auth logs show many failed sign-ins or OTP verifications, or sign-ins from unusual places;
- the Supabase usage graphs jump (API requests, database size, egress);
- a user reports a design or share link they didn't make, an email they didn't ask for, or a changed profile;
- GitHub shows an unexpected commit, deploy, workflow change, collaborator or secret change;
- the site shows content you didn't publish;
- WordPress shows a new admin user or plugin;
- GitHub secret scanning, Dependabot or the weekly `security.yml` run reports a leaked secret or a critical
  advisory;
- someone writes to `security@semitree.in`.

## 2. Identify what is affected

Answer these questions, quickly and roughly:

- Which system: site, Supabase, WordPress, GitHub or DNS?
- What data could be involved: emails, profiles, designs, progress? Which users? Since when?
- Is it still happening?
- Is a secret involved: the Supabase secret or service-role key, the database password, the Supabase access token,
  GitHub tokens, WordPress passwords?

Sources:

- Supabase → Logs (API, Auth, Postgres);
- the `private.security_events` table;
- GitHub → Actions runs and the Settings audit log;
- the WordPress activity log and your host's access logs.

## 3. Revoke compromised credentials

Rotate first and investigate after: rotating is safe, and waiting is not.

| Credential | How to rotate | After rotating |
|---|---|---|
| Supabase secret / service-role key | Dashboard → Settings → API keys → create a new secret key, then delete the old one (or "Roll" for legacy JWT keys) | Update every place that used it (only GitHub secrets, if any) |
| Supabase JWT signing key (legacy JWT secret) | Dashboard → Settings → JWT keys → rotate | **Signs every user out**; the publishable/anon key may change too, so update the `NEXT_PUBLIC_SUPABASE_ANON_KEY` GitHub secret and redeploy |
| Database password | Dashboard → Database → Settings → reset password | Update `SUPABASE_DB_PASSWORD` in GitHub secrets |
| Supabase access token | supabase.com → Account → Access tokens → revoke | New token in `SUPABASE_ACCESS_TOKEN` |
| A user's sessions | SQL Editor: `delete from auth.sessions where user_id = '<id>';` or Dashboard → Authentication → Users → user → sign out | The user signs in again |
| All users' sessions | Rotate the JWT signing key (above) | Everyone signs in again |
| GitHub tokens or SSH keys | GitHub → Settings → Developer settings / SSH keys → delete | Check the audit log for their use |
| WordPress | Change admin passwords, revoke application passwords, change the salts in `wp-config.php` | Every WordPress login ends |

A public share link can be turned off from Chip Lab (Share → Turn off). To turn one off as admin:

```sql
update public.chip_lab_shares set revoked_at = now() where id = '<share id>';
```

## 4. Block malicious activity

- **One abusive account:** Dashboard → Authentication → Users → **Ban user** (set a ban duration). The account's
  data stays; the user can't sign in.
- **A flood from visitors:** the database limits already apply per IP hash. If it continues, lower the limit for
  that function. Run `select private.add_rate_limit(...)` only on functions not yet wrapped; for wrapped ones, a
  new migration that replaces the wrapper with a smaller number is the clean route. Or turn on Cloudflare in front
  of the site (security report, section 15).
- **Chip Lab must be closed quickly:** set `NEXT_PUBLIC_CHIP_LAB_ENABLED: "false"` in `.github/workflows/deploy.yml`
  and push to `main`. The site redeploys in a few minutes. To stop database writes at once:

  ```sql
  revoke execute on function public.chip_lab_save_design(uuid, integer, text, text, text, jsonb, text, jsonb, boolean, text),
    public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer),
    public.chip_lab_copy_shared_design(text, text)
  from authenticated;
  revoke insert, update on public.chip_lab_designs from authenticated;
  ```

  Undo with the matching `grant`. The grants are in migrations 14 to 16.
- **Bad content on the site:** revert the commit on `main`, or re-run the last good "Deploy to GitHub Pages" run.
- **WordPress compromised:** put it in maintenance mode or take the subdomain offline at the host. The main site
  keeps working, because Insights is off.

## 5. Restore from backups

Follow [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md). Restore into a **new** project first when you need to
compare or copy only some rows, so that good data written after the backup isn't lost.

## 6. Review logs

Do this after the situation is contained.

- Supabase → Logs → API: filter on the suspicious IP, user or function (`rpc/...`) and the time window.
- Auth logs: sign-ins, OTP requests and password resets for the affected users.
- `private.security_events` for the window (queries in [SECURITY_MONITORING.md](SECURITY_MONITORING.md)).
- GitHub audit log and Actions history: who pushed, who changed secrets or settings.
- Work out the cause and fix it in code, with a test that would have caught it. Note the timeline.

## 7. Notify affected users where required

- If personal data was or may have been exposed (emails, names, profiles, private designs), tell the affected users
  plainly: what happened, what data, what you did, and what they should do (for example, sign in again or watch for
  phishing).
- **India:** under CERT-In's directions of April 2022, many kinds of cyber incident, including data breaches and
  unauthorised access, must be reported to CERT-In within **6 hours** of noticing them (incident@cert-in.org.in).
  The **Digital Personal Data Protection Act, 2023** and its rules also require informing affected people, and the
  Data Protection Board, about a personal data breach. Check the current rules or ask a lawyer for the exact duty
  and timing; this document isn't legal advice.
- Keep a short written record: what happened, when you noticed it, what you did, and who you told.

## Quick contacts and links

- Supabase dashboard: https://supabase.com/dashboard/project/attmgzuwwedbbctgarau
- Supabase support: https://supabase.com/dashboard/support/new
- GitHub repository settings: https://github.com/holokraftinc/semitree/settings
- CERT-In incident reporting: https://www.cert-in.org.in (incident@cert-in.org.in)
- Security contact published on the site: `security@semitree.in` (`/.well-known/security.txt`)
