-- 003_student_home_and_resume.sql
-- Student Home extended profile, activity streak logs, and private storage buckets

create table if not exists public.student_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  year text,
  branch text,
  usn text,
  phone text,
  avatar_path text,
  github_url text,
  linkedin_url text,
  social_url text,
  resume_pdf_path text,
  resume_pdf_name text,
  resume_summary jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.student_profiles enable row level security;

drop policy if exists "Students can view own student profile" on public.student_profiles;
create policy "Students can view own student profile"
  on public.student_profiles for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Students can insert own student profile" on public.student_profiles;
create policy "Students can insert own student profile"
  on public.student_profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Students can update own student profile" on public.student_profiles;
create policy "Students can update own student profile"
  on public.student_profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.student_profiles to authenticated;

create table if not exists public.student_activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null default current_date,
  session_type text not null check (session_type in ('portal_checkin', 'recording_watch', 'workshop', 'resume_update')),
  label text,
  created_at timestamptz not null default now()
);

create index if not exists idx_student_activity_user_date
  on public.student_activity_logs (user_id, activity_date desc);

alter table public.student_activity_logs enable row level security;

drop policy if exists "Students can view own activity logs" on public.student_activity_logs;
create policy "Students can view own activity logs"
  on public.student_activity_logs for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Students can insert own activity logs" on public.student_activity_logs;
create policy "Students can insert own activity logs"
  on public.student_activity_logs for insert to authenticated
  with check ((select auth.uid()) = user_id);

grant select, insert on public.student_activity_logs to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('student-avatars', 'student-avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp']),
  ('student-resumes', 'student-resumes', false, 5242880, array['application/pdf'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
