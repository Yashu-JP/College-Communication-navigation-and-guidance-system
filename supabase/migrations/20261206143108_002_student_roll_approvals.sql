-- 002_student_roll_approvals.sql
-- Adds roll-number parsing metadata, approval status, and section-to-teacher routing

alter table public.user_profiles
  add column if not exists roll_number text unique,
  add column if not exists batch_year text,
  add column if not exists section text,
  add column if not exists approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  add column if not exists approval_source text,
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists approved_at timestamptz;

create index if not exists idx_user_profiles_batch_section_status
  on public.user_profiles (batch_year, section, approval_status);

create index if not exists idx_user_profiles_approved_by
  on public.user_profiles (approved_by);

alter table public.admin_approval_codes
  add column if not exists assigned_email text;

create unique index if not exists idx_admin_approval_codes_hash
  on public.admin_approval_codes (code_hash);

create table if not exists public.section_approvers (
  id uuid primary key default gen_random_uuid(),
  batch_year text not null default '*',
  section text not null,
  teacher_user_id uuid not null references auth.users(id) on delete cascade,
  teacher_email text not null,
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (batch_year, section)
);

create index if not exists idx_section_approvers_teacher
  on public.section_approvers (teacher_user_id);

create index if not exists idx_section_approvers_assigned_by
  on public.section_approvers (assigned_by);

alter table public.section_approvers enable row level security;

drop policy if exists "Teachers can view own section assignments" on public.section_approvers;
create policy "Teachers can view own section assignments"
  on public.section_approvers
  for select
  to authenticated
  using ((select auth.uid()) = teacher_user_id);

grant select on public.section_approvers to authenticated;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
  requested_roll text;
  parsed_batch text;
  parsed_section text;
  initial_role text;
  initial_status text;
  initial_source text;
  clean_email text;
begin
  clean_email := lower(trim(new.email));
  requested_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  requested_roll := upper(nullif(trim(new.raw_user_meta_data ->> 'roll_number'), ''));

  if requested_roll ~ '^[0-9]{2}[A-Z]+[0-9]{2,4}$' then
    parsed_batch := substring(requested_roll from '^([0-9]{2})');
    parsed_section := substring(requested_roll from '^[0-9]{2}([A-Z]+)');
  else
    parsed_batch := null;
    parsed_section := null;
  end if;

  initial_role := coalesce(nullif(new.raw_app_meta_data ->> 'role', ''), 'student');
  if initial_role not in ('student', 'faculty', 'admin') then
    initial_role := 'student';
  end if;

  if initial_role in ('admin', 'faculty') or clean_email like '%@dbit.co.in' then
    initial_status := 'approved';
    initial_source := case when initial_role in ('admin', 'faculty') then 'role' else 'domain' end;
  else
    initial_status := 'pending';
    initial_source := null;
  end if;

  insert into public.user_profiles (
    id, email, username, full_name,
    roll_number, batch_year, section,
    approval_status, approval_source, approved_at
  )
  values (
    new.id,
    clean_email,
    requested_username,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    requested_roll,
    parsed_batch,
    parsed_section,
    initial_status,
    initial_source,
    case when initial_status = 'approved' then now() else null end
  )
  on conflict (id) do update
    set email = excluded.email,
        username = coalesce(excluded.username, public.user_profiles.username),
        full_name = coalesce(excluded.full_name, public.user_profiles.full_name),
        roll_number = coalesce(excluded.roll_number, public.user_profiles.roll_number),
        batch_year = coalesce(excluded.batch_year, public.user_profiles.batch_year),
        section = coalesce(excluded.section, public.user_profiles.section),
        updated_at = now();

  insert into public.user_roles (user_id, role)
  values (new.id, initial_role)
  on conflict (user_id) do nothing;

  return new;
end;
$$;
