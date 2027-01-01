# Backup and recovery

What holds Semitree's data, how it is backed up, and how to restore it. Supabase's backup facts below were checked
against its documentation on 2026-12-14 (supabase.com/docs/guides/platform/backups). Re-check them before relying
on them, because plans change.

## What needs backing up

| What | Where | Backed up by |
|---|---|---|
| Site code, content JSON, migrations, docs | GitHub `holokraftinc/semitree` | git itself (every clone is a full copy) plus GitHub |
| Built site | GitHub Pages | rebuilt from git: re-run "Deploy to GitHub Pages" |
| Accounts, profiles, progress, Chip Lab designs, versions, shares; colleges, courses, handed-in work, marks, results | Supabase Postgres | Supabase backups (plan-dependent) **plus** your own dumps (below) |
| Avatars, thumbnails, attachments, course files, pictures in questions, college logos (files) | Supabase Storage | **not** in database backups; see "Storage" |
| Auth users | Supabase `auth` schema | included in Supabase backups and in a full `db dump` |
| Articles, newsletter subscribers | WordPress on GoDaddy | the host's backups plus a WordPress backup plugin |
| Secrets (keys, tokens) | Supabase dashboard, GitHub secrets, the evaluation worker's token file | not backed up; you rotate and re-enter them |
| Evaluation worker | its own machine | nothing to back up: the queue and results are in the database. Install it again with a new token |

## Supabase plans and what you get

- **Free plan:** no automatic backups you can restore from. **Make your own dumps** (next section).
- **Pro:** daily backups, kept 7 days. **Team:** 14 days. **Enterprise:** up to 30 days.
- **Point-in-time recovery** (paid add-on on Pro and above): restore to any second, losing at most about two minutes
  of data. Turning it on replaces the daily backups.
- **Storage files are not in any database backup.** Only their metadata is.

Recommendation: before many students depend on Chip Lab, move to **Pro**, and keep the weekly dump below as an
off-site second copy.

## Your own backup (any plan)

Run it weekly, and before every migration. It needs the Supabase CLI and the database connection string from the
dashboard (Connect → Session pooler). Never commit the dump files: they contain personal data.

```bash
# In an empty folder outside the repository. Prompts for the database password.
supabase login
supabase link --project-ref attmgzuwwedbbctgarau
supabase db dump --linked -f roles.sql --role-only
supabase db dump --linked -f schema.sql
supabase db dump --linked -f data.sql --use-copy --data-only
# Auth users live in the auth schema:
supabase db dump --linked -f auth_data.sql --use-copy --data-only --schema auth
```

Keep the files encrypted, for example in an encrypted disk image or a password-protected archive, somewhere other
than your laptop. Keep at least four weekly copies. The repository already holds the schema (migrations), so the
data files are what matter.

**Storage:** download the buckets that hold user files (`avatars`, `exploration-thumbnails`, `user-attachments`,
`project-attachments`, `student-submissions`, `chip-lab-documents`, `chip-lab-sim-inputs`, `chip-lab-logs`, `chip-lab-waves`, and of the college platform `course-files`, `question-images`, `institution-logos`). Use the dashboard (Storage → bucket → download) or the S3-compatible
endpoint with a tool such as `rclone` (Settings → Storage → S3 access keys). They are small today.

## Restore

### A. From a Supabase daily backup or PITR (Pro and above)

1. Dashboard → Database → Backups.
2. Pick the latest backup before the problem, or a point in time for PITR.
3. Confirm. **The project is offline during the restore**, and longer for a bigger database.
4. Afterwards, run `supabase/verify/verify_security_hardening.sql` and the other verify scripts. Every row should
   say OK.
5. Sign in on the site and open a Chip Lab design.
6. Anything written after the backup point is gone. If you need it, restore into a **new project** first (dashboard
   option, or from your own dump), then copy only the rows you need back.

### B. From your own dump (any plan)

Into a new, empty Supabase project, so the live one stays untouched until you're sure:

```bash
psql "<new project connection string>" -f roles.sql
psql "<new project connection string>" -f schema.sql
psql "<new project connection string>" -c "SET session_replication_role = replica" -f data.sql
psql "<new project connection string>" -c "SET session_replication_role = replica" -f auth_data.sql
```

Then:

- check with the verify scripts;
- copy the Auth settings (section 15 of [SECURITY_REPORT.md](SECURITY_REPORT.md)), redirect URLs and Google
  sign-in;
- re-upload Storage files.

To switch the site over, update the `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` GitHub secrets
and re-run the deploy. Users sign in again.

### C. Site or code

- A bad deploy: revert the commit on `main`, or re-run the last good deploy run in GitHub Actions.
- Lost repository: any full clone (the Mac's `/Users/ankur/Documents/Website/Semitree`) can be pushed to a new
  GitHub repository.

### D. Colleges: one course or one mistake

- Marks, feedback and handed-in versions keep their history in the database; correct them on the site, not from a backup.
- Something deleted that is needed: restore the backup into a **new project** (B), find the rows there, and copy only those. A restore of the live
  project would also undo everything the other colleges did since.
- Before each examination and after each release of results: one more dump of your own.
- Undoing migrations: order and consequences are in [PRODUCTION_DEPLOYMENT.md](PRODUCTION_DEPLOYMENT.md), "Backups and undoing". The rollback files of
  migrations 26 to 35 delete data, so they refuse while there is any, unless told otherwise.
- After a restore run `supabase/verify/verify_production_readiness.sql`, then `select private.evaluation_add_worker('lab-1');` and put the new token on the
  worker if the restored database has an older one.

## Test the restore

Every three months, restore last week's dump into a throwaway project, or locally:

```bash
DATABASE_URL=postgres://... npm run db:test
```

Run the verify scripts, then delete the throwaway project. A backup that has never been restored isn't a backup.

Targets for now (small project, one owner):

| Goal | Free plan with weekly dumps | Pro plan |
|---|---|---|
| Data loss at most (RPO) | 1 week | 1 day (about 2 minutes with PITR) |
| Back online within (RTO) | about 1 day | a few hours |
