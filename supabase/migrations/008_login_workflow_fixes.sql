-- 008_login_workflow_fixes.sql
-- Allow duplicate student display names/usernames while keeping email & roll_number unique

alter table public.user_profiles
  drop constraint if exists user_profiles_username_key;

create index if not exists idx_user_profiles_username_lower
  on public.user_profiles (lower(username));
