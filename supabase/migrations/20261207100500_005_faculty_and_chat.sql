-- 005_faculty_and_chat.sql
create table if not exists public.faculty_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  username text not null unique,
  department text not null,
  designation text not null,
  linkedin_url text,
  github_url text,
  social_url text,
  resume_pdf_path text,
  resume_pdf_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_faculty_profiles_owner on public.faculty_profiles (owner_user_id);
create index if not exists idx_faculty_profiles_dept on public.faculty_profiles (department);

alter table public.faculty_profiles enable row level security;

drop policy if exists "Authenticated users can view faculty profiles" on public.faculty_profiles;
create policy "Authenticated users can view faculty profiles"
  on public.faculty_profiles for select to authenticated
  using (true);

grant select on public.faculty_profiles to authenticated;

create table if not exists public.faculty_messages (
  id uuid primary key default gen_random_uuid(),
  faculty_id uuid not null references public.faculty_profiles(id) on delete cascade,
  student_user_id uuid not null references auth.users(id) on delete cascade,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  sender_role text not null check (sender_role in ('student', 'faculty')),
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_faculty_messages_thread on public.faculty_messages (faculty_id, student_user_id, created_at);
create index if not exists idx_faculty_messages_student on public.faculty_messages (student_user_id);
create index if not exists idx_faculty_messages_sender on public.faculty_messages (sender_user_id);

alter table public.faculty_messages enable row level security;

drop policy if exists "Participants can view own faculty messages" on public.faculty_messages;
create policy "Participants can view own faculty messages"
  on public.faculty_messages for select to authenticated
  using (
    (select auth.uid()) = student_user_id
    or exists (
      select 1 from public.faculty_profiles fp
      where fp.id = faculty_messages.faculty_id
        and fp.owner_user_id = (select auth.uid())
    )
  );

drop policy if exists "Students can send own faculty messages" on public.faculty_messages;
create policy "Students can send own faculty messages"
  on public.faculty_messages for insert to authenticated
  with check (
    sender_role = 'student'
    and (select auth.uid()) = student_user_id
    and (select auth.uid()) = sender_user_id
  );

grant select, insert on public.faculty_messages to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('faculty-resumes', 'faculty-resumes', false, 5242880, array['application/pdf'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
