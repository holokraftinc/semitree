-- Migration 13 (Phase 10): more things a student can bookmark.
-- Projects and industry pages (a site path such as /supply-chain/) join lessons, quizzes, labs and model parts.
alter type public.resource_type add value if not exists 'project';
alter type public.resource_type add value if not exists 'industry_resource';
