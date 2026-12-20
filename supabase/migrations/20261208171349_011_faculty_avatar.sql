-- 011_faculty_avatar.sql
-- Adds faculty profile photo support (avatar_path column + faculty-avatars bucket)

alter table public.faculty_profiles
  add column if not exists avatar_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('faculty-avatars', 'faculty-avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
