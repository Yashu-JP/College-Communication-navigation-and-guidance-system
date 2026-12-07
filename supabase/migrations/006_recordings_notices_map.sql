-- 006_recordings_notices_map.sql
create table if not exists public.recordings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null check (category in ('Event Video', 'Podcast', 'Workshop', 'Academic', 'Cultural')),
  filter_key text not null check (filter_key in ('academic', 'podcast', 'cultural')),
  host text,
  duration text,
  media_path text,
  media_name text,
  media_mime text,
  external_url text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_recordings_filter on public.recordings (filter_key, created_at desc);
create index if not exists idx_recordings_created_by on public.recordings (created_by);

alter table public.recordings enable row level security;

drop policy if exists "Authenticated users can view recordings" on public.recordings;
create policy "Authenticated users can view recordings"
  on public.recordings for select to authenticated
  using (true);

grant select on public.recordings to authenticated;

create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null check (category in ('Circular', 'Exam', 'Event')),
  event_status text not null default 'upcoming' check (event_status in ('ongoing', 'upcoming', 'circular')),
  body text not null,
  attachment_path text,
  attachment_name text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_notices_status_created on public.notices (event_status, created_at desc);
create index if not exists idx_notices_created_by on public.notices (created_by);

alter table public.notices enable row level security;

drop policy if exists "Authenticated users can view notices" on public.notices;
create policy "Authenticated users can view notices"
  on public.notices for select to authenticated
  using (true);

grant select on public.notices to authenticated;

create table if not exists public.campus_stops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  line text not null check (line in ('Academic', 'Branches', 'Student Life')),
  description text not null,
  x_coord int not null default 170 check (x_coord between 20 and 320),
  y_coord int not null default 110 check (y_coord between 20 and 200),
  sort_order int not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_campus_stops_line_order on public.campus_stops (line, sort_order, created_at);
create index if not exists idx_campus_stops_created_by on public.campus_stops (created_by);

alter table public.campus_stops enable row level security;

drop policy if exists "Authenticated users can view campus stops" on public.campus_stops;
create policy "Authenticated users can view campus stops"
  on public.campus_stops for select to authenticated
  using (true);

grant select on public.campus_stops to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('recordings-media', 'recordings-media', false, 52428800, array['video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg']),
  ('notice-attachments', 'notice-attachments', false, 5242880, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
