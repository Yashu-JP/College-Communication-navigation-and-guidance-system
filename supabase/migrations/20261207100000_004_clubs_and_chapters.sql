-- 004_clubs_and_chapters.sql
create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  handle text not null unique,
  category text not null check (category in ('Technical', 'Cultural')),
  does text not null,
  specialty text not null,
  role_in_college text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_clubs_category on public.clubs (category);
create index if not exists idx_clubs_created_by on public.clubs (created_by);

alter table public.clubs enable row level security;

drop policy if exists "Authenticated users can view clubs" on public.clubs;
create policy "Authenticated users can view clubs"
  on public.clubs for select to authenticated
  using (true);

grant select on public.clubs to authenticated;

create table if not exists public.club_members (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  name text not null,
  role text not null,
  photo_path text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_club_members_club_id on public.club_members (club_id, sort_order);

alter table public.club_members enable row level security;

drop policy if exists "Authenticated users can view club members" on public.club_members;
create policy "Authenticated users can view club members"
  on public.club_members for select to authenticated
  using (true);

grant select on public.club_members to authenticated;

create table if not exists public.club_join_requests (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  student_user_id uuid not null references auth.users(id) on delete cascade,
  applicant_name text not null,
  applicant_usn text not null,
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (club_id, student_user_id)
);

create index if not exists idx_club_join_requests_club_status on public.club_join_requests (club_id, status);
create index if not exists idx_club_join_requests_student on public.club_join_requests (student_user_id);
create index if not exists idx_club_join_requests_reviewed_by on public.club_join_requests (reviewed_by);

alter table public.club_join_requests enable row level security;

drop policy if exists "Students can view own club requests" on public.club_join_requests;
create policy "Students can view own club requests"
  on public.club_join_requests for select to authenticated
  using ((select auth.uid()) = student_user_id);

drop policy if exists "Students can submit own club requests" on public.club_join_requests;
create policy "Students can submit own club requests"
  on public.club_join_requests for insert to authenticated
  with check ((select auth.uid()) = student_user_id);

grant select, insert on public.club_join_requests to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-media', 'club-media', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
