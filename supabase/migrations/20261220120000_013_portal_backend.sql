-- 013_portal_backend.sql
-- Server-side accounts, class-code activations, sessions and content for the
-- root DBIT campus portal. These tables are only accessed through the Express
-- server (service-role key). RLS is enabled with no browser policies so the
-- anon/authenticated Supabase clients cannot read or write them directly.

create table if not exists public.portal_accounts (
  id text primary key,
  role text not null check (role in ('student', 'staff')),
  student_id text unique,
  student_id_compact text unique,
  username text unique,
  email text unique,
  full_name text not null,
  dup_key text,
  branch text,
  section text,
  class_code text,
  official_email text,
  phone text,
  status text not null default 'active' check (status in ('active', 'revoked')),
  display_name text,
  designation text,
  department text,
  password_hash text not null,
  password_salt text not null,
  failed_attempts int not null default 0,
  lockouts int not null default 0,
  locked_until timestamptz,
  reset_code_hash text,
  reset_expires_at timestamptz,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  last_login_at timestamptz,
  seeded boolean not null default false
);

create unique index if not exists idx_portal_accounts_dup_key
  on public.portal_accounts (dup_key)
  where role = 'student' and dup_key is not null;

create unique index if not exists idx_portal_accounts_official_email
  on public.portal_accounts (lower(official_email))
  where official_email is not null and official_email <> '';

create index if not exists idx_portal_accounts_role on public.portal_accounts (role);

create table if not exists public.portal_class_codes (
  id text primary key,
  code text not null,
  code_compact text not null unique,
  label text not null,
  branch text not null default 'ANY',
  active boolean not null default true,
  uses int not null default 0,
  max_uses int,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text,
  seeded boolean not null default false
);

create table if not exists public.portal_sessions (
  token_hash text primary key,
  user_id text not null references public.portal_accounts(id) on delete cascade,
  role text not null check (role in ('student', 'staff')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_portal_sessions_user on public.portal_sessions (user_id);
create index if not exists idx_portal_sessions_expires on public.portal_sessions (expires_at);

create table if not exists public.portal_activations (
  id text primary key,
  class_code_id text not null references public.portal_class_codes(id) on delete cascade,
  full_name text not null,
  branch text not null,
  section text,
  contact_email text not null,
  password_hash text,
  password_salt text,
  step text not null default 'password' check (step in ('password', 'otp')),
  otp_hash text,
  otp_expires_at timestamptz,
  otp_sent_at timestamptz,
  otp_attempts int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_portal_activations_expires on public.portal_activations (expires_at);

create table if not exists public.portal_items (
  collection text not null check (collection in ('clubs', 'faculty', 'messages', 'recordings', 'notices', 'stops')),
  id text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create index if not exists idx_portal_items_collection on public.portal_items (collection, updated_at desc);

-- Seed the verified campus map stops so the student map works on a fresh
-- deployment. Staff can edit or remove them from the Admin Map page.
insert into public.portal_items (collection, id, data)
values
  ('stops', 'stop-main-block', '{
    "id": "stop-main-block",
    "name": "Main Academic Block",
    "line": "Academic",
    "desc": "Main academic block and the Dr. Raja Ramanna Centre for Knowledge Resources library on the ground floor. Classrooms and labs are located here.",
    "lat": 12.881902,
    "lng": 77.444583,
    "seeded": true
  }'::jsonb),
  ('stops', 'stop-central-garden', '{
    "id": "stop-central-garden",
    "name": "Central Garden",
    "line": "Student Life",
    "desc": "Central campus garden and open-air gathering space between the academic blocks.",
    "lat": 12.88221,
    "lng": 77.444512,
    "seeded": true
  }'::jsonb),
  ('stops', 'stop-playground', '{
    "id": "stop-playground",
    "name": "DBIT Playground",
    "line": "Student Life",
    "desc": "Campus sports ground and playground on the east side of the campus.",
    "lat": 12.88281,
    "lng": 77.445632,
    "seeded": true
  }'::jsonb),
  ('stops', 'stop-girls-hostel', '{
    "id": "stop-girls-hostel",
    "name": "Don Bosco Girls Hostel",
    "line": "Student Life",
    "desc": "On-campus Don Bosco Girls Hostel, near the south-east side of the campus.",
    "lat": 12.881055,
    "lng": 77.445639,
    "seeded": true
  }'::jsonb),
  ('stops', 'stop-bus-stop', '{
    "id": "stop-bus-stop",
    "name": "Kumbalagodu Bus Stop",
    "line": "Access",
    "desc": "Nearest BMTC bus stop on Mysore Road, used by students and staff to reach the campus.",
    "lat": 12.879323,
    "lng": 77.445708,
    "seeded": true
  }'::jsonb)
on conflict (collection, id) do nothing;

-- Lock the portal tables down: only the server-side service role may touch them.
alter table public.portal_accounts enable row level security;
alter table public.portal_class_codes enable row level security;
alter table public.portal_sessions enable row level security;
alter table public.portal_activations enable row level security;
alter table public.portal_items enable row level security;

revoke all on table public.portal_accounts from public, anon, authenticated;
revoke all on table public.portal_class_codes from public, anon, authenticated;
revoke all on table public.portal_sessions from public, anon, authenticated;
revoke all on table public.portal_activations from public, anon, authenticated;
revoke all on table public.portal_items from public, anon, authenticated;
