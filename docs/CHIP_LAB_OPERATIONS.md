# Running Chip Lab: monitoring and support

Everything here needs migration 24 (`13_chip_lab_release_hardening.sql`) and is read in Supabase → SQL Editor, by an
administrator. Nothing of it can be reached from the website.

## What is recorded

Each stored compile or simulation adds a line to `private.chip_lab_job_events`: time, run id, project id, user id, kind,
status, limit that was hit, duration, stored bytes, engine version. **No code, no file names, no output, no email.**
Lines are removed after 90 days.

Runs happen in the student's browser. So a run that never reached the database (closed tab, no connection) isn't
counted, and there is no queue and no server load to watch.

## Queries

```sql
select * from private.chip_lab_health(24);             -- volume, errors, timeouts, crashes, average and 95% times
select * from private.chip_lab_failed_jobs(24, 100);   -- time limits and crashes, newest first
select private.chip_lab_job('<run id>');               -- one job, for a student who gives you its id
select * from private.chip_lab_storage_report();       -- each bucket, and how fast it grows
select * from private.chip_lab_storage_by_user(20);    -- who stores the most
```

| What the brief asks for | Where |
|---|---|
| Compilation and simulation volume, average duration | `chip_lab_health` |
| Failures and timeouts | `chip_lab_health`, `chip_lab_failed_jobs`. A design with errors is counted apart from a crash of the engine |
| Queue delays, server CPU | Don't exist: there is no server engine |
| Storage growth | `chip_lab_storage_report` |
| Sign-in failures, rate limits | [SECURITY_MONITORING.md](SECURITY_MONITORING.md) |
| Service health | Supabase → Reports, and the GitHub Actions page for deploys |

## What to look for

| Sign | Likely cause | What to do |
|---|---|---|
| `service_failure_percent` above 1 | A new engine version, or a browser that can't run it | `chip_lab_failed_jobs`, look for one engine version; roll the site back if it began with a deploy |
| `timeout_percent` jumps | A lesson or template that never ends | Find the project ids that repeat |
| One user near 100% of the limit | Many waveforms or documents | They can delete runs. The site also removes files nothing refers to |
| A student says a result is lost | It may be older than the newest 100 | `chip_lab_job` still knows its status for 90 days |

A student finds the run id under Simulation history, in the run's details. `chip_lab_job` shows settings and stages, not code. To see the code, ask
the student for a share link.

## Changing the storage limit

The two numbers are in `public.chip_lab_storage_limit()` (bytes) and `private.chip_lab_storage_file_limit()` (files).
Change them with `create or replace function` in a new migration. A full account can still work and save projects;
only new logs, waveforms and documents are refused, and the page says so.
