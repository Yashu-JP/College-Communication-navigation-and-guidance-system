-- 012_harden_auth_functions.sql
-- Security/performance hardening based on Supabase advisors:
-- 1. Prevent anon/authenticated clients from calling the RLS auto-enable event trigger helper via PostgREST RPC.
-- 2. Add covering index for claimed_approval_codes.claimed_by_user_id foreign key.

revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

create index if not exists idx_claimed_approval_codes_claimed_by_user_id
  on public.claimed_approval_codes (claimed_by_user_id);
