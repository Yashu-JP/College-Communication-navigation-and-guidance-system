const crypto = require('crypto');
const express = require('express');
const { createSupabaseAdminClient, fetchUserAuthProfile } = require('../lib/supabase');
const { parseRollNumber } = require('../lib/rollNumber');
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

function isOfficialDomainEmail(email) {
  const allowedDomains = parseAllowedDomains();
  if (allowedDomains.length === 0) return false;
  const domain = email.trim().toLowerCase().split('@')[1];
  return allowedDomains.includes(domain);
}

async function isWhitelistedStudentEmail(email) {
  const adminClient = createSupabaseAdminClient();
  if (!adminClient) return false;
  const { data } = await adminClient
    .from('approved_student_emails')
    .select('id')
    .eq('email', email.trim().toLowerCase())
    .maybeSingle();
  return Boolean(data?.id);
}

async function evaluateStudentEmailTrack(rawEmail) {
  const normalized = String(rawEmail || '').trim().toLowerCase();
  if (!isValidEmailFormat(normalized)) {
    return { ok: false, reason: 'Enter a valid email ID to verify.' };
  }

  if (isOfficialDomainEmail(normalized)) {
    return {
      ok: true,
      email: normalized,
      track: 'domain',
      requiresRollNumber: false,
      message: 'Official DBIT email verified. Instant access enabled—set your app password below.',
    };
  }

  if (await isWhitelistedStudentEmail(normalized)) {
    return {
      ok: true,
      email: normalized,
      track: 'whitelist',
      requiresRollNumber: false,
      message: 'Pre-approved student email verified. Set your app password below.',
    };
  }

  return {
    ok: true,
    email: normalized,
    track: 'roll_number',
    requiresRollNumber: true,
    message: 'Personal email accepted for 1st-year setup. Enter your Roll Number (e.g. 26K038) for Class Teacher approval.',
  };
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyAdminApprovalCode(rawCode, userEmail) {
  const submitted = String(rawCode || '').trim().toUpperCase();
  if (!submitted) return { ok: false, reason: 'Admin approval ID is required.' };

  const requiredPrefix = (process.env.ADMIN_APPROVAL_PREFIX || '').trim().toUpperCase();
  if (requiredPrefix) {
    const prefixRegex = new RegExp(`^${requiredPrefix}\\d+$`);
    if (!prefixRegex.test(submitted)) {
      return {
        ok: false,
        reason: `Admin approval ID must start with ${requiredPrefix} followed by your faculty code digits.`,
      };
    }
  }

  const adminClient = createSupabaseAdminClient();
  if (adminClient) {
    const submittedHash = crypto.createHash('sha256').update(submitted).digest('hex');
    const { data: codes, error } = await adminClient
      .from('admin_approval_codes')
      .select('id, code_hash, assigned_email, is_active')
      .eq('is_active', true);

    if (!error && Array.isArray(codes) && codes.length > 0) {
      const matched = codes.find((row) => timingSafeEquals(row.code_hash, submittedHash));
      if (!matched) {
        return { ok: false, reason: 'Invalid Admin approval ID.' };
      }
      if (
        matched.assigned_email &&
        matched.assigned_email.trim().toLowerCase() !== String(userEmail || '').trim().toLowerCase()
      ) {
        return { ok: false, reason: 'This Admin approval ID is assigned to a different faculty email.' };
      }
      return { ok: true };
    }
  }

  const envCode = (process.env.ADMIN_APPROVAL_CODE || '').trim().toUpperCase();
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

// 1. Verify student email ID (supports official @dbit.co.in + 1st-year personal email + roll number)
router.post('/api/auth/student/verify-email', async (req, res) => {
  try {
    const result = await evaluateStudentEmailTrack(req.body?.email || '');
    if (!result.ok) {
      return res.status(400).json({ approved: false, error: result.reason });
    }
    return res.json({
      approved: true,
      email: result.email,
      track: result.track,
      requiresRollNumber: result.requiresRollNumber,
      message: result.message,
    });
  } catch (err) {
    return res.status(500).json({ approved: false, error: 'Unable to verify email ID.' });
  }
});

// 2. Student sign up & set app password
router.post('/api/auth/student/signup', async (req, res) => {
  try {
    const { email, username, password, confirmPassword, rollNumber } = req.body || {};
    const trackInfo = await evaluateStudentEmailTrack(email || '');
    if (!trackInfo.ok) {
      return res.status(400).json({ error: trackInfo.reason });
    }

    const cleanUsername = String(username || '').trim();
    if (!cleanUsername || cleanUsername.length < 3) {
      return res.status(400).json({ error: 'Choose a student username (at least 3 characters).' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    let parsedRoll = null;
    const rawRoll = String(rollNumber || '').trim();
    if (trackInfo.requiresRollNumber || rawRoll) {
      const check = parseRollNumber(rawRoll);
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }
      parsedRoll = check;
    }

    const adminClient = createSupabaseAdminClient();
    if (parsedRoll && adminClient) {
      const { data: existingRoll } = await adminClient
        .from('user_profiles')
        .select('id')
        .eq('roll_number', parsedRoll.rollNumber)
        .maybeSingle();

      if (existingRoll) {
        return res.status(409).json({
          error: `Roll number ${parsedRoll.rollNumber} is already registered. Sign in or contact your Class Teacher.`,
        });
      }
    }

    const { data, error } = await req.supabase.auth.signUp({
      email: trackInfo.email,
      password,
      options: {
        data: {
          username: cleanUsername,
          roll_number: parsedRoll ? parsedRoll.rollNumber : null,
        },
        emailRedirectTo: `${getBaseUrl(req)}/auth/callback`,
      },
    });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    let approvalStatus = trackInfo.track === 'domain' ? 'approved' : 'pending';
    if (trackInfo.track === 'whitelist' && data.user?.id && adminClient) {
      await adminClient
        .from('user_profiles')
        .update({
          approval_status: 'approved',
          approval_source: 'whitelist',
          approved_at: new Date().toISOString(),
        })
        .eq('id', data.user.id);
      approvalStatus = 'approved';
    }

    const redirectTo =
      approvalStatus === 'approved'
        ? '/student-home/StudentHome.html'
        : '/student-login/StudentLogin.html?pending=1';

    return res.json({
      ok: true,
      requiresEmailConfirmation: !data.session,
      approvalStatus,
      batchYear: parsedRoll?.batchYear || null,
      section: parsedRoll?.section || null,
      redirectTo,
      user: {
        id: data.user?.id || null,
        email: trackInfo.email,
        username: cleanUsername,
        rollNumber: parsedRoll?.rollNumber || null,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Student signup failed.' });
  }
});

// 3. Student sign in (college email, personal email, or username + password)
router.post('/api/auth/student/login', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Enter your email or username and password.' });
    }

    let emailToUse = identifier.toLowerCase();
    if (!identifier.includes('@')) {
      const adminClient = createSupabaseAdminClient();
      if (!adminClient) {
        return res.status(400).json({
          error: 'Sign in with your email ID (username lookup requires SUPABASE_SECRET_KEY on server).',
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

    const authProfile = await fetchUserAuthProfile(req.supabase, data.user.id);
    if (isAdminOrFaculty(authProfile?.role)) {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Faculty and Admin accounts must sign in through the Admin Login portal.',
      });
    }

    if (authProfile?.approvalStatus === 'rejected') {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Your student registration was rejected. Contact your section Class Teacher.',
      });
    }

    if (authProfile?.approvalStatus !== 'approved') {
      const target = !authProfile?.rollNumber
        ? '/student-login/StudentLogin.html?complete_roll=1'
        : '/student-login/StudentLogin.html?pending=1';
      return res.json({
        ok: true,
        approvalStatus: 'pending',
        needsRollNumber: !authProfile?.rollNumber,
        section: authProfile?.section || null,
        batchYear: authProfile?.batchYear || null,
        redirectTo: target,
      });
    }

    return res.json({
      ok: true,
      approvalStatus: 'approved',
      redirectTo: '/student-home/StudentHome.html',
      user: {
        id: data.user.id,
        email: data.user.email,
        role: authProfile.role,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// 4. Attach roll number for a pending personal-email / Google-authenticated student
router.post('/api/auth/student/submit-roll', requireAuthApi, async (req, res) => {
  try {
    if (isAdminOrFaculty(req.auth.role)) {
      return res.status(403).json({ error: 'Only student accounts use roll-number verification.' });
    }

    const check = parseRollNumber(req.body?.rollNumber);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const { data: conflict } = await adminClient
      .from('user_profiles')
      .select('id')
      .eq('roll_number', check.rollNumber)
      .neq('id', req.auth.userId)
      .maybeSingle();

    if (conflict) {
      return res.status(409).json({
        error: `Roll number ${check.rollNumber} is already claimed by another account.`,
      });
    }

    const { error } = await adminClient
      .from('user_profiles')
      .update({
        roll_number: check.rollNumber,
        batch_year: check.batchYear,
        section: check.section,
        approval_status: req.auth.approvalStatus === 'approved' ? 'approved' : 'pending',
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.auth.userId);

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.json({
      ok: true,
      rollNumber: check.rollNumber,
      batchYear: check.batchYear,
      section: check.section,
      approvalStatus: req.auth.approvalStatus === 'approved' ? 'approved' : 'pending',
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to submit roll number.' });
  }
});

// 5. Google OAuth initiation (PKCE)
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

// 6. Supabase Auth callback (OAuth PKCE & Email confirmation)
router.get('/auth/callback', async (req, res) => {
  try {
    const code = req.query.code;
    const tokenHash = req.query.token_hash;
    const type = req.query.type;

    if (typeof code === 'string' && code) {
      const { data, error } = await req.supabase.auth.exchangeCodeForSession(code);
      if (error || !data?.user) {
        return res.redirect('/student-login/StudentLogin.html?error=oauth_exchange_failed');
      }

      const authProfile = await fetchUserAuthProfile(req.supabase, data.user.id);
      if (isAdminOrFaculty(authProfile?.role)) {
        return res.redirect('/admin-panel/AdminPanel.html');
      }

      const userEmail = (data.user.email || '').toLowerCase();
      if (authProfile?.approvalStatus !== 'approved') {
        const adminClient = createSupabaseAdminClient();
        if (isOfficialDomainEmail(userEmail) && adminClient) {
          await adminClient
            .from('user_profiles')
            .update({
              approval_status: 'approved',
              approval_source: 'domain',
              approved_at: new Date().toISOString(),
            })
            .eq('id', data.user.id);
          return res.redirect('/student-home/StudentHome.html');
        }
        if ((await isWhitelistedStudentEmail(userEmail)) && adminClient) {
          await adminClient
            .from('user_profiles')
            .update({
              approval_status: 'approved',
              approval_source: 'whitelist',
              approved_at: new Date().toISOString(),
            })
            .eq('id', data.user.id);
          return res.redirect('/student-home/StudentHome.html');
        }

        if (authProfile?.approvalStatus === 'rejected') {
          return res.redirect('/student-login/StudentLogin.html?rejected=1');
        }
        if (!authProfile?.rollNumber) {
          return res.redirect('/student-login/StudentLogin.html?complete_roll=1');
        }
        return res.redirect('/student-login/StudentLogin.html?pending=1');
      }

      return res.redirect('/student-home/StudentHome.html');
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

// 7. Admin & Faculty Login
router.post('/api/auth/admin/login', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const adminCode = String(req.body?.adminCode || '').trim();
    const password = String(req.body?.password || '');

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

    const authProfile = await fetchUserAuthProfile(req.supabase, data.user.id);
    if (!isAdminOrFaculty(authProfile?.role)) {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Students cannot access Admin tools. Only admin-approved faculty or staff may sign in here.',
      });
    }

    const codeCheck = await verifyAdminApprovalCode(adminCode, data.user.email);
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
        role: authProfile.role,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to sign in to Admin Panel.' });
  }
});

// 8. Sign out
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

// 9. Current authenticated user info
router.get('/api/auth/me', requireAuthApi, async (req, res) => {
  return res.json({
    id: req.auth.userId,
    email: req.auth.email,
    username: req.auth.username,
    fullName: req.auth.fullName,
    role: req.auth.role,
    rollNumber: req.auth.rollNumber,
    batchYear: req.auth.batchYear,
    section: req.auth.section,
    approvalStatus: req.auth.approvalStatus,
  });
});

module.exports = router;
