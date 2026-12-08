-- 009_club_mentor_and_notifications.sql
-- Adds optional Faculty Mentor column to clubs for complete group profile views

alter table public.clubs
  add column if not exists mentor text;
