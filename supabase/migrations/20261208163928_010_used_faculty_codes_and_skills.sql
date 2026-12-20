-- 010_used_faculty_codes_and_skills.sql
-- 1. Enforce one-time use per faculty/admin FCDBIT approval code (auto-released if auth user deleted)
create table if not exists public.claimed_approval_codes (
  code_hash text primary key,
  claimed_by_user_id uuid not null references auth.users(id) on delete cascade,
  claimed_by_email text not null,
  claimed_at timestamptz not null default now()
);

alter table public.claimed_approval_codes enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on public.claimed_approval_codes to service_role;

-- 2. Add skills/expertise field on faculty_profiles for student chat profile view
alter table public.faculty_profiles
  add column if not exists skills text;
