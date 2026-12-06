-- Migration 12 (Phase 9): student status details for onboarding.
-- education_stage says which kind of student (college, diploma, school); branch and current_year are the
-- educational details. All optional, all private (get_public_profile does not return them).
alter table public.profiles
  add column if not exists education_stage text check (education_stage in ('college', 'diploma', 'school')),
  add column if not exists branch          text check (char_length(branch) <= 160),
  add column if not exists current_year    smallint check (current_year between 1 and 12);
