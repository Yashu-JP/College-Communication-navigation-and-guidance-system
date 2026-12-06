const { createServerClient, parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');
const { createClient } = require('@supabase/supabase-js');

function getSupabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in environment.');
  }
  return { url, publishableKey };
}

/**
 * Creates a per-request Supabase SSR client bound to Express request/response cookies.
 */
function createSupabaseServerClient(req, res) {
  const { url, publishableKey } = getSupabaseEnv();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return parseCookieHeader(req.headers.cookie ?? '');
      },
      setAll(cookiesToSet, headers) {
        if (res.headersSent) return;
        cookiesToSet.forEach(({ name, value, options }) => {
          res.appendHeader('Set-Cookie', serializeCookieHeader(name, value, options));
        });
        if (headers && typeof headers === 'object') {
          Object.entries(headers).forEach(([key, value]) => {
            res.setHeader(key, value);
          });
        }
      },
    },
  });
}

/**
 * Server-only admin client using SUPABASE_SECRET_KEY (never exposed to browser).
 */
function createSupabaseAdminClient() {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) return null;

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Fetches authoritative role for an authenticated user from public.user_roles.
 */
async function fetchUserRole(supabase, userId) {
  if (!userId) return null;
  const { data, error } = await supabase
    .from('user_roles')
    .select('role')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return null;
  return data.role;
}

/**
 * Fetches role + approval/roll metadata for the authenticated user.
 */
async function fetchUserAuthProfile(supabase, userId) {
  if (!userId) return null;

  const [roleRes, profileRes] = await Promise.all([
    supabase.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
    supabase
      .from('user_profiles')
      .select('email, username, full_name, roll_number, batch_year, section, approval_status, approval_source')
      .eq('id', userId)
      .maybeSingle(),
  ]);

  return {
    role: roleRes.data?.role || 'student',
    email: profileRes.data?.email || null,
    username: profileRes.data?.username || null,
    fullName: profileRes.data?.full_name || null,
    rollNumber: profileRes.data?.roll_number || null,
    batchYear: profileRes.data?.batch_year || null,
    section: profileRes.data?.section || null,
    approvalStatus: profileRes.data?.approval_status || 'pending',
    approvalSource: profileRes.data?.approval_source || null,
  };
}

module.exports = {
  createSupabaseServerClient,
  createSupabaseAdminClient,
  fetchUserRole,
  fetchUserAuthProfile,
};
