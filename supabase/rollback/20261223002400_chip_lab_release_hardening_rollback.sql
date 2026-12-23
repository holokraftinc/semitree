-- Undoes 20261223002400_chip_lab_release_hardening.sql. Run it only in the SQL Editor, and only if that file caused a problem.
-- No student data is touched: projects, versions, runs and stored files stay. What is lost is the monitoring log (90 days of
-- ids, states and times). Copies kept in the version history stay there. The website works with and without that file.
begin;
drop trigger if exists zz_keep_replaced_copy on public.chip_lab_designs;
drop function if exists private.chip_lab_keep_replaced_copy();
drop table if exists private.chip_lab_direct_writes;
drop policy if exists "chip lab storage: within the account's limit" on storage.objects;
drop function if exists public.chip_lab_unused_files();
drop function if exists private.chip_lab_unused_files_impl();
drop function if exists public.chip_lab_storage_ok();
drop function if exists private.chip_lab_storage_by_user(integer);
drop function if exists private.chip_lab_storage_used(uuid);
drop function if exists private.chip_lab_storage_file_limit();
drop function if exists public.chip_lab_storage_limit();
drop trigger if exists zz_log_job on public.chip_lab_runs;
drop function if exists private.chip_lab_log_job();
drop function if exists private.chip_lab_health(integer);
drop function if exists private.chip_lab_failed_jobs(integer, integer);
drop function if exists private.chip_lab_job(uuid);
drop function if exists private.chip_lab_storage_report();
drop table if exists private.chip_lab_job_events;
commit;
