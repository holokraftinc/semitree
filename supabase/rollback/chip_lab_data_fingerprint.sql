-- Read-only. Run it before and after a Chip Lab migration or rollback and compare the two results: every line has to be the
-- same, unless students saved something in between. It shows counts and checksums, no code and no names.
select 'designs' as what, count(*) as rows, md5(coalesce(string_agg(md5(id::text || user_id::text || name || revision::text || version_number::text || files::text), '' order by id), '')) as checksum from public.chip_lab_designs
union all select 'versions', count(*), md5(coalesce(string_agg(md5(id::text || design_id::text || version_number::text || reason || files::text), '' order by id), '')) from public.chip_lab_design_versions
union all select 'runs', count(*), md5(coalesce(string_agg(md5(id::text || design_id::text || status || coalesce(verdict, '') || coalesce(files_sha256, '') || summary::text || config::text), '' order by id), '')) from public.chip_lab_runs
union all select 'assertion results', count(*), md5(coalesce(string_agg(md5(run_id::text || file || line::text || status), '' order by run_id, file, line, status), '')) from public.chip_lab_run_assertions
union all select 'coverage results', count(*), md5(coalesce(string_agg(md5(run_id::text || metric || covered::text || total::text), '' order by run_id, metric, covered, total), '')) from public.chip_lab_run_coverage
union all select 'specifications', count(*), md5(coalesce(string_agg(id::text || title, '' order by id), '')) from public.chip_lab_specs
union all select 'reports', count(*), md5(coalesce(string_agg(id::text || title, '' order by id), '')) from public.chip_lab_verification_reports
union all select 'share links', count(*), md5(coalesce(string_agg(id::text, '' order by id), '')) from public.chip_lab_shares
union all select 'stored files', count(*), md5(coalesce(string_agg(bucket_id || name, '' order by bucket_id, name), '')) from storage.objects where bucket_id like 'chip-lab-%';
