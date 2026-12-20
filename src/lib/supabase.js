const { createServerClient, parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');
const { createClient } = require('@supabase/supabase-js');

function normalizeSupabaseUrl(rawUrl) {
  const url = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!url) throw new Error('Missing SUPABASE_URL in environment.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch (err) {
    throw new Error('Invalid SUPABASE_URL: expected a full http(s):// project URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid SUPABASE_URL: expected an http(s):// project URL.');
  }
  return parsed.origin;
}

function getSupabaseEnv() {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const publishableKey = String(process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!publishableKey) {
    throw new Error('Missing SUPABASE_PUBLISHABLE_KEY in environment.');
  }
  return { url, publishableKey };
}

function getSupabaseAdminEnv() {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const secretKey = String(process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!secretKey) return null;
  return { url, secretKey };
}

/**
 * Creates a per-request Supabase SSR client bound to Express request/response cookies.
 */
function createSupabaseServerClient(req, res) {
  const { url, publishableKey } = getSupabaseEnv();

  return createServerClient(url, publishableKey, {
    cookieOptions: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    },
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
  let adminEnv;
  try {
    adminEnv = getSupabaseAdminEnv();
  } catch (err) {
    return null;
  }
  if (!adminEnv) return null;

  return createClient(adminEnv.url, adminEnv.secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Verifies the Supabase Auth and PostgREST endpoints are reachable with the
 * configured project keys. Used by /api/health so connection problems are
 * surfaced immediately instead of failing later during auth requests.
 */
async function checkSupabaseConnection(timeoutMs = 5000) {
  const startedAt = Date.now();
  const result = {
    ok: false,
    configured: false,
    auth: false,
    database: false,
    adminConfigured: false,
  };

  let env;
  try {
    env = getSupabaseEnv();
    result.configured = true;
  } catch (err) {
    result.error = err.message;
    result.latencyMs = Date.now() - startedAt;
    return result;
  }

  const adminEnv = getSupabaseAdminEnv();
  result.adminConfigured = Boolean(adminEnv);
  if (!adminEnv) {
    result.error = 'Missing SUPABASE_SECRET_KEY in environment.';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const authRes = await fetch(`${env.url}/auth/v1/health`, {
      headers: { apikey: env.publishableKey },
      signal: controller.signal,
    });
    result.auth = authRes.ok;
    if (!authRes.ok) result.authStatus = authRes.status;

    if (adminEnv) {
      const dbRes = await fetch(`${env.url}/rest/v1/user_profiles?select=id&limit=1`, {
        headers: {
          apikey: adminEnv.secretKey,
          Authorization: `Bearer ${adminEnv.secretKey}`,
        },
        signal: controller.signal,
      });
      result.database = dbRes.ok;
      if (!dbRes.ok) result.databaseStatus = dbRes.status;
    }

    result.ok = result.auth && result.database;
    if (!result.ok && !result.error) {
      result.error = 'Supabase Auth or database check failed.';
    }
  } catch (err) {
    result.error = err.name === 'AbortError'
      ? `Supabase connection timed out after ${timeoutMs}ms.`
      : (err.message || 'Unable to reach Supabase.');
  } finally {
    clearTimeout(timer);
    result.latencyMs = Date.now() - startedAt;
  }

  return result;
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
  checkSupabaseConnection,
  fetchUserRole,
  fetchUserAuthProfile,
};
