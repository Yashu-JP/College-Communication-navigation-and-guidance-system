const crypto = require('crypto');
const express = require('express');
const { createSupabaseAdminClient, fetchUserRole } = require('../lib/supabase');
const { requireAuthApi, isAdminOrFaculty } = require('../middleware/auth');

const router = express.Router();

function parseAllowedDomains() {
  const raw = process.env.ALLOWED_STUDENT_EMAIL_DOMAINS || '';
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

function isValidEmailFormat(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

async function checkStudentEmailEligibility(email) {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmailFormat(normalized)) {
    return { ok: false, reason: 'Enter a valid college email ID to verify.' };
  }

  const allowedDomains = parseAllowedDomains();
  if (allowedDomains.length > 0) {
    const domain = normalized.split('@')[1];
    if (!allowedDomains.includes(domain)) {
      return {
        ok: false,
        reason: `Use an approved DBIT college email (${allowedDomains.map((d) => '@' + d).join(', ')}).`,
      };
    }
  }

  const adminClient = createSupabaseAdminClient();
  if (adminClient) {
    const { count, error: countError } = await adminClient
      .from('approved_student_emails')
      .select('id', { count: 'exact', head: true });

    if (!countError && typeof count === 'number' && count > 0) {
      const { data: match } = await adminClient
        .from('approved_student_emails')
        .select('id')
        .eq('email', normalized)
        .maybeSingle();

      if (!match) {
        return {
          ok: false,
          reason: 'This college email ID is not on the approved student list yet.',
        };
      }
    }
  }

  return { ok: true, email: normalized };
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyAdminApprovalCode(rawCode) {
  const submitted = (rawCode || '').trim();
  if (!submitted) return { ok: false, reason: 'Admin approval ID is required.' };

  const adminClient = createSupabaseAdminClient();
  if (adminClient) {
    const submittedHash = crypto.createHash('sha256').update(submitted).digest('hex');
    const { data: codes, error } = await adminClient
      .from('admin_approval_codes')
      .select('id, code_hash, is_active')
      .eq('is_active', true);

    if (!error && Array.isArray(codes) && codes.length > 0) {
      const matched = codes.some((row) => timingSafeEquals(row.code_hash, submittedHash));
      if (matched) return { ok: true };
      return { ok: false, reason: 'Invalid Admin approval ID.' };
    }
  }

  const envCode = (process.env.ADMIN_APPROVAL_CODE || '').trim();
  if (!envCode) {
    return {
      ok: false,
      reason: 'Server Admin approval code is not configured yet. Ask your administrator.',
      status: 503,
    };
  }

  if (timingSafeEquals(envCode, submitted)) {
    return { ok: true };
  }
  return { ok: false, reason: 'Invalid Admin approval ID.' };
}

function getBaseUrl(req) {
  return process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
}

// 1. Verify college email ID for student account activation
router.post('/api/auth/student/verify-email', async (req, res) => {
  try {
    const result = await checkStudentEmailEligibility(req.body?.email || '');
    if (!result.ok) {
      return res.status(400).json({ approved: false, error: result.reason });
    }
    return res.json({
      approved: true,
      email: result.email,
      message: 'College email ID approved. Set your app password below.',
    });
  } catch (err) {
    return res.status(500).json({ approved: false, error: 'Unable to verify college email ID.' });
  }
});

// 2. Student sign up & set app password
router.post('/api/auth/student/signup', async (req, res) => {
  try {
    const { email, username, password, confirmPassword } = req.body || {};
    const eligibility = await checkStudentEmailEligibility(email || '');
    if (!eligibility.ok) {
      return res.status(400).json({ error: eligibility.reason });
    }

    const cleanUsername = (username || '').trim();
    if (!cleanUsername || cleanUsername.length < 3) {
      return res.status(400).json({ error: 'Choose a student username (at least 3 characters).' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const { data, error } = await req.supabase.auth.signUp({
      email: eligibility.email,
      password,
      options: {
        data: {
          username: cleanUsername,
        },
        emailRedirectTo: `${getBaseUrl(req)}/auth/callback`,
      },
    });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.json({
      ok: true,
      requiresEmailConfirmation: !data.session,
      redirectTo: '/student-home/StudentHome.html',
      user: {
        id: data.user?.id || null,
        email: eligibility.email,
        username: cleanUsername,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Student signup failed.' });
  }
});

// 3. Student sign in (college email ID or username + password)
router.post('/api/auth/student/login', async (req, res) => {
  try {
    const identifier = (req.body?.identifier || '').trim();
    const password = req.body?.password || '';
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Enter your college email/username and password.' });
    }

    let emailToUse = identifier.toLowerCase();
    if (!identifier.includes('@')) {
      const adminClient = createSupabaseAdminClient();
      if (!adminClient) {
        return res.status(400).json({
          error: 'Sign in with your college email ID (username lookup requires SUPABASE_SECRET_KEY on server).',
        });
      }
      const { data: profile, error: lookupError } = await adminClient
        .from('user_profiles')
        .select('email')
        .ilike('username', identifier)
        .maybeSingle();

      if (lookupError || !profile?.email) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      emailToUse = profile.email.toLowerCase();
    }

    const { data, error } = await req.supabase.auth.signInWithPassword({
      email: emailToUse,
      password,
    });

    if (error || !data?.user) {
      return res.status(401).json({ error: error?.message || 'Invalid credentials.' });
    }

    const role = (await fetchUserRole(req.supabase, data.user.id)) || 'student';
    if (isAdminOrFaculty(role)) {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Faculty and Admin accounts must sign in through the Admin Login portal.',
      });
    }

    return res.json({
      ok: true,
      redirectTo: '/student-home/StudentHome.html',
      user: {
        id: data.user.id,
        email: data.user.email,
        role,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// 4. Google OAuth initiation (PKCE)
router.get('/api/auth/google', async (req, res) => {
  try {
    const { data, error } = await req.supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${getBaseUrl(req)}/auth/callback`,
      },
    });

    if (error || !data?.url) {
      return res.redirect('/student-login/StudentLogin.html?error=google_oauth_unavailable');
    }
    return res.redirect(data.url);
  } catch (err) {
    return res.redirect('/student-login/StudentLogin.html?error=google_oauth_failed');
  }
});

// 5. Supabase Auth callback (OAuth PKCE & Email confirmation)
router.get('/auth/callback', async (req, res) => {
  try {
    const code = req.query.code;
    const tokenHash = req.query.token_hash;
    const type = req.query.type;

    if (typeof code === 'string' && code) {
      const { data, error } = await req.supabase.auth.exchangeCodeForSession(code);
      if (error) {
        return res.redirect('/student-login/StudentLogin.html?error=oauth_exchange_failed');
      }
      const userEmail = data?.user?.email || '';
      const role = (await fetchUserRole(req.supabase, data?.user?.id)) || 'student';

      if (role === 'student') {
        const eligibility = await checkStudentEmailEligibility(userEmail);
        if (!eligibility.ok) {
          await req.supabase.auth.signOut();
          return res.redirect('/student-login/StudentLogin.html?error=email_not_approved');
        }
        return res.redirect('/student-home/StudentHome.html');
      }
      return res.redirect('/admin-panel/AdminPanel.html');
    }

    if (typeof tokenHash === 'string' && typeof type === 'string') {
      const { error } = await req.supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) {
        return res.redirect('/student-home/StudentHome.html');
      }
    }

    return res.redirect('/student-login/StudentLogin.html?error=auth_callback_failed');
  } catch (err) {
    return res.redirect('/student-login/StudentLogin.html?error=auth_callback_failed');
  }
});

// 6. Admin & Faculty Login
router.post('/api/auth/admin/login', async (req, res) => {
  try {
    const email = (req.body?.email || '').trim().toLowerCase();
    const adminCode = (req.body?.adminCode || '').trim();
    const password = req.body?.password || '';

    if (!email || !adminCode || !password) {
      return res.status(400).json({ error: 'Email ID, Admin approval ID, and password are required.' });
    }

    const { data, error } = await req.supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data?.user) {
      return res.status(401).json({ error: error?.message || 'Invalid faculty or admin credentials.' });
    }

    const role = await fetchUserRole(req.supabase, data.user.id);
    if (!isAdminOrFaculty(role)) {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Students cannot access Admin tools. Only admin-approved faculty or staff may sign in here.',
      });
    }

    const codeCheck = await verifyAdminApprovalCode(adminCode);
    if (!codeCheck.ok) {
      await req.supabase.auth.signOut();
      return res.status(codeCheck.status || 403).json({ error: codeCheck.reason });
    }

    return res.json({
      ok: true,
      redirectTo: '/admin-panel/AdminPanel.html',
      user: {
        id: data.user.id,
        email: data.user.email,
        role,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to sign in to Admin Panel.' });
  }
});

// 7. Sign out
router.post('/api/auth/logout', async (req, res) => {
  try {
    await req.supabase.auth.signOut();
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Logout failed.' });
  }
});

router.get('/api/auth/logout', async (req, res) => {
  const nextPath = req.query.redirect === 'admin'
    ? '/admin-login/AdminLogin.html'
    : '/student-login/StudentLogin.html';
  try {
    await req.supabase.auth.signOut();
  } catch (err) {
    // Ignore errors and redirect cleanly
  }
  return res.redirect(nextPath);
});

// 8. Current authenticated user info
router.get('/api/auth/me', requireAuthApi, async (req, res) => {
  try {
    const { data: profile } = await req.supabase
      .from('user_profiles')
      .select('id, email, username, full_name')
      .eq('id', req.auth.userId)
      .maybeSingle();

    return res.json({
      id: req.auth.userId,
      email: profile?.email || req.auth.email,
      username: profile?.username || null,
      fullName: profile?.full_name || null,
      role: req.auth.role,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load user session.' });
  }
});

module.exports = router;
