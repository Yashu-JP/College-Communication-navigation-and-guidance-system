-- 001_auth_and_profiles.sql
-- Initial authentication, profile, role-based access control, and RLS schema for 1% NEWS

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- 1. User profiles (non-privileged profile metadata)
create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  username text unique,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

drop policy if exists "Users can view own profile" on public.user_profiles;
create policy "Users can view own profile"
  on public.user_profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Users can update own profile" on public.user_profiles;
create policy "Users can update own profile"
  on public.user_profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- 2. Authoritative user roles (never user-editable)
create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'student' check (role in ('student', 'faculty', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.user_roles enable row level security;

drop policy if exists "Users can view own role" on public.user_roles;
create policy "Users can view own role"
  on public.user_roles
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Optional pre-approved student email whitelist (server/admin managed)
create table if not exists public.approved_student_emails (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  usn text,
  created_at timestamptz not null default now()
);

alter table public.approved_student_emails enable row level security;

-- 4. Admin/Faculty approval codes (server-only access)
create table if not exists public.admin_approval_codes (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  code_hash text not null,
  assigned_role text not null default 'faculty' check (assigned_role in ('faculty', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.admin_approval_codes enable row level security;

-- 5. Least-privilege grants
grant select on public.user_profiles to authenticated;
revoke update on public.user_profiles from authenticated;
grant update (username, full_name, updated_at) on public.user_profiles to authenticated;
grant select on public.user_roles to authenticated;

-- 6. Trigger to provision profile + default 'student' role on auth.users insert
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
  initial_role text;
begin
  requested_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  initial_role := coalesce(nullif(new.raw_app_meta_data ->> 'role', ''), 'student');
  if initial_role not in ('student', 'faculty', 'admin') then
    initial_role := 'student';
  end if;

  insert into public.user_profiles (id, email, username, full_name)
  values (
    new.id,
    lower(new.email),
    requested_username,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), '')
  )
  on conflict (id) do update
    set email = excluded.email,
        username = coalesce(excluded.username, public.user_profiles.username),
        full_name = coalesce(excluded.full_name, public.user_profiles.full_name),
        updated_at = now();

  insert into public.user_roles (user_id, role)
  values (new.id, initial_role)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();
