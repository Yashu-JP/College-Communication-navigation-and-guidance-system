const crypto = require('crypto');
const express = require('express');
const { parseCookieHeader } = require('@supabase/ssr');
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

function isDesignatedAdminEmail(email) {
  const raw = process.env.DESIGNATED_ADMIN_EMAILS || '';
  const list = raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(email || '').trim().toLowerCase());
}

async function verifyAdminApprovalCode(rawCode, userEmail) {
  const submitted = String(rawCode || '').trim().toUpperCase();
  if (!submitted) return { ok: false, reason: 'Admin approval ID is required.' };

  const requiredPrefix = (process.env.ADMIN_APPROVAL_PREFIX || 'FCDBIT').trim().toUpperCase();
  if (requiredPrefix) {
    const prefixRegex = new RegExp(`^${requiredPrefix}\\d+$`);
    if (!prefixRegex.test(submitted)) {
      return {
        ok: false,
        reason: `Admin approval ID must start with ${requiredPrefix} followed by your faculty code digits.`,
      };
    }
  }

  const designatedAdmin = isDesignatedAdminEmail(userEmail);
  const adminClient = createSupabaseAdminClient();
  if (adminClient) {
    const submittedHash = crypto.createHash('sha256').update(submitted).digest('hex');
    const { data: codes, error } = await adminClient
      .from('admin_approval_codes')
      .select('id, code_hash, assigned_email, assigned_role, is_active')
      .eq('is_active', true);

    if (!error && Array.isArray(codes) && codes.length > 0) {
      const matched = codes.find((row) => timingSafeEquals(row.code_hash, submittedHash));
      if (matched) {
        if (
          matched.assigned_email &&
          matched.assigned_email.trim().toLowerCase() !== String(userEmail || '').trim().toLowerCase()
        ) {
          return { ok: false, reason: 'This Admin approval ID is assigned to a different faculty email.' };
        }
        return {
          ok: true,
          assignedEmail: matched.assigned_email ? matched.assigned_email.trim().toLowerCase() : null,
          assignedRole: designatedAdmin ? 'admin' : matched.assigned_role === 'admin' ? 'admin' : 'faculty',
        };
      }
    }
  }

  const envCode = (process.env.ADMIN_APPROVAL_CODE || '').trim().toUpperCase();
  if (envCode && timingSafeEquals(envCode, submitted)) {
    return { ok: true, assignedEmail: null, assignedRole: 'admin' };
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
    if (adminClient) {
      if (parsedRoll) {
        const { data: existingRoll } = await adminClient
          .from('user_profiles')
          .select('id, email')
          .eq('roll_number', parsedRoll.rollNumber)
          .maybeSingle();

        if (existingRoll && existingRoll.email?.toLowerCase() !== trackInfo.email) {
          return res.status(409).json({
            error: `Roll number ${parsedRoll.rollNumber} is already registered. Sign in or contact your Class Teacher.`,
          });
        }
      }
    }

    let createdUser = null;
    let session = null;

    if (adminClient) {
      // Check if an unconfirmed account already exists (e.g. from an earlier rate-limited signup)
      const { data: existingProfile } = await adminClient
        .from('user_profiles')
        .select('id')
        .eq('email', trackInfo.email)
        .maybeSingle();

      if (existingProfile?.id) {
        const { data: authInfo } = await adminClient.auth.admin.getUserById(existingProfile.id);
        if (authInfo?.user && !authInfo.user.email_confirmed_at) {
          const { data: updated, error: updateErr } = await adminClient.auth.admin.updateUserById(
            existingProfile.id,
            {
              password,
              email_confirm: true,
              user_metadata: {
                username: cleanUsername,
                roll_number: parsedRoll ? parsedRoll.rollNumber : null,
              },
            }
          );
          if (updateErr) {
            return res.status(400).json({ error: updateErr.message });
          }
          await adminClient
            .from('user_profiles')
            .update({
              username: cleanUsername,
              roll_number: parsedRoll ? parsedRoll.rollNumber : null,
              batch_year: parsedRoll ? parsedRoll.batchYear : null,
              section: parsedRoll ? parsedRoll.section : null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingProfile.id);
          createdUser = updated.user;
        } else {
          return res.status(409).json({
            error: 'An account with this email already exists. Please use the Sign in tab.',
          });
        }
      } else {
        // Confirm email immediately via Admin API so we do not trigger Supabase confirmation email rate limits
        const { data: adminCreated, error: createErr } = await adminClient.auth.admin.createUser({
          email: trackInfo.email,
          password,
          email_confirm: true,
          user_metadata: {
            username: cleanUsername,
            roll_number: parsedRoll ? parsedRoll.rollNumber : null,
          },
        });
        if (createErr || !adminCreated?.user) {
          return res.status(400).json({ error: createErr?.message || 'Unable to create student account.' });
        }
        createdUser = adminCreated.user;
      }

      if (trackInfo.track === 'whitelist' && createdUser?.id) {
        await adminClient
          .from('user_profiles')
          .update({
            approval_status: 'approved',
            approval_source: 'whitelist',
            approved_at: new Date().toISOString(),
          })
          .eq('id', createdUser.id);
      } else if (trackInfo.track === 'domain' && createdUser?.id) {
        await adminClient
          .from('user_profiles')
          .update({
            approval_status: 'approved',
            approval_source: 'domain',
            approved_at: new Date().toISOString(),
          })
          .eq('id', createdUser.id);
      }

      const { data: signInData, error: signInErr } = await req.supabase.auth.signInWithPassword({
        email: trackInfo.email,
        password,
      });
      if (signInErr) {
        return res.status(400).json({ error: signInErr.message });
      }
      session = signInData.session;
    } else {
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
      createdUser = data.user;
      session = data.session;
    }

    const approvalStatus =
      trackInfo.track === 'domain' || trackInfo.track === 'whitelist' ? 'approved' : 'pending';

    const redirectTo =
      approvalStatus === 'approved'
        ? '/student-home/StudentHome.html'
        : '/student-login/StudentLogin.html?pending=1';

    return res.json({
      ok: true,
      requiresEmailConfirmation: !session,
      approvalStatus,
      batchYear: parsedRoll?.batchYear || null,
      section: parsedRoll?.section || null,
      redirectTo,
      user: {
        id: createdUser?.id || null,
        email: trackInfo.email,
        username: cleanUsername,
        rollNumber: parsedRoll?.rollNumber || null,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Student signup failed.' });
  }
});

// 3. Student sign in (college email, personal email, roll number, or unique username + password)
router.post('/api/auth/student/login', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Enter your email ID, roll number, or name and password.' });
    }

    const adminClient = createSupabaseAdminClient();
    let emailToUse = identifier.toLowerCase();
    let matchedProfileId = null;

    if (!identifier.includes('@')) {
      if (!adminClient) {
        return res.status(400).json({
          error: 'Sign in with your email ID (roll/name lookup requires SUPABASE_SECRET_KEY on server).',
        });
      }

      const rollCheck = parseRollNumber(identifier);
      if (rollCheck.valid) {
        const { data: rollProfile } = await adminClient
          .from('user_profiles')
          .select('id, email')
          .eq('roll_number', rollCheck.rollNumber)
          .maybeSingle();

        if (rollProfile?.email) {
          emailToUse = rollProfile.email.toLowerCase();
          matchedProfileId = rollProfile.id;
        }
      }

      if (!matchedProfileId) {
        const { data: nameMatches, error: lookupError } = await adminClient
          .from('user_profiles')
          .select('id, email')
          .ilike('username', identifier)
          .limit(2);

        if (lookupError || !Array.isArray(nameMatches) || nameMatches.length === 0) {
          return res.status(401).json({
            error: 'No student account found for that name or roll number. Use Set up access first or sign in with email ID.',
          });
        }
        if (nameMatches.length > 1) {
          return res.status(400).json({
            error: 'Multiple students share that name. Sign in using your email ID or roll number.',
          });
        }
        emailToUse = nameMatches[0].email.toLowerCase();
        matchedProfileId = nameMatches[0].id;
      }
    } else if (adminClient) {
      const { data: emailProfile } = await adminClient
        .from('user_profiles')
        .select('id')
        .eq('email', emailToUse)
        .maybeSingle();
      if (!emailProfile?.id) {
        return res.status(401).json({
          error: 'No account found for this email ID. Switch to the Set up access tab first.',
        });
      }
      matchedProfileId = emailProfile.id;
    }

    let { data, error } = await req.supabase.auth.signInWithPassword({
      email: emailToUse,
      password,
    });

    // Confirm legacy unconfirmed student accounts once, then re-verify password
    if (error && error.message?.toLowerCase().includes('email not confirmed') && adminClient && matchedProfileId) {
      await adminClient.auth.admin.updateUserById(matchedProfileId, { email_confirm: true });
      const retry = await req.supabase.auth.signInWithPassword({
        email: emailToUse,
        password,
      });
      data = retry.data;
      error = retry.error;
    }

    if (error || !data?.user) {
      return res.status(401).json({ error: error?.message || 'Invalid email or password.' });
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

// 5. Google OAuth initiation (PKCE) — preserves optional 1st-year rollNumber across OAuth redirect
router.get('/api/auth/google', async (req, res) => {
  try {
    const rawRoll = String(req.query.rollNumber || '').trim();
    if (rawRoll) {
      const check = parseRollNumber(rawRoll);
      if (!check.valid) {
        return res.redirect('/student-login/StudentLogin.html?error=invalid_roll_number&tab=setup');
      }
      res.cookie('pending_roll_number', check.rollNumber, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 10 * 60 * 1000,
        path: '/',
      });
    } else {
      res.clearCookie('pending_roll_number', { path: '/' });
    }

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
    const isRecovery = req.query.flow === 'recovery' || type === 'recovery';
    const recoveryPortal = req.query.portal === 'admin' ? 'admin' : 'student';
    const cookies = parseCookieHeader(req.headers.cookie ?? '');
    const pendingRoll = cookies.find((c) => c.name === 'pending_roll_number')?.value || '';
    if (pendingRoll) {
      res.clearCookie('pending_roll_number', { path: '/' });
    }

    if (typeof code === 'string' && code) {
      const { data, error } = await req.supabase.auth.exchangeCodeForSession(code);
      if (error || !data?.user) {
        const isAdminFlow = recoveryPortal === 'admin' || req.query.portal === 'admin';
        if (isRecovery) {
          const failTarget = isAdminFlow
            ? '/admin-login/AdminLogin.html?error=recovery_failed'
            : '/student-login/StudentLogin.html?error=recovery_failed';
          return res.redirect(failTarget);
        }
        const failTarget = isAdminFlow
          ? '/admin-login/AdminLogin.html?error=auth_callback_failed'
          : '/student-login/StudentLogin.html?error=oauth_exchange_failed';
        return res.redirect(failTarget);
      }

      const authProfile = await fetchUserAuthProfile(req.supabase, data.user.id);
      if (isRecovery) {
        const target = isAdminOrFaculty(authProfile?.role) || recoveryPortal === 'admin'
          ? '/admin-login/AdminLogin.html?reset=1'
          : '/student-login/StudentLogin.html?reset=1';
        return res.redirect(target);
      }
      if (isAdminOrFaculty(authProfile?.role)) {
        return res.redirect('/admin-panel/AdminPanel.html');
      }

      const adminClient = createSupabaseAdminClient();
      let hasRollNumber = Boolean(authProfile?.rollNumber);
      if (pendingRoll && !hasRollNumber && adminClient) {
        const parsedRoll = parseRollNumber(pendingRoll);
        if (parsedRoll.valid) {
          const { data: conflict } = await adminClient
            .from('user_profiles')
            .select('id')
            .eq('roll_number', parsedRoll.rollNumber)
            .neq('id', data.user.id)
            .maybeSingle();

          if (conflict) {
            return res.redirect('/student-login/StudentLogin.html?error=roll_taken&tab=setup');
          }

          await adminClient
            .from('user_profiles')
            .update({
              roll_number: parsedRoll.rollNumber,
              batch_year: parsedRoll.batchYear,
              section: parsedRoll.section,
              updated_at: new Date().toISOString(),
            })
            .eq('id', data.user.id);
          hasRollNumber = true;
        }
      }

      const userEmail = (data.user.email || '').toLowerCase();
      if (authProfile?.approvalStatus !== 'approved') {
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
        if (!hasRollNumber) {
          return res.redirect('/student-login/StudentLogin.html?complete_roll=1');
        }
        return res.redirect('/student-login/StudentLogin.html?pending=1');
      }

      return res.redirect('/student-home/StudentHome.html');
    }

    if (typeof tokenHash === 'string' && typeof type === 'string') {
      const { data: otpData, error } = await req.supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) {
        if (type === 'recovery' || isRecovery) {
          const authProfile = otpData?.user
            ? await fetchUserAuthProfile(req.supabase, otpData.user.id)
            : null;
          const target = isAdminOrFaculty(authProfile?.role) || recoveryPortal === 'admin'
            ? '/admin-login/AdminLogin.html?reset=1'
            : '/student-login/StudentLogin.html?reset=1';
          return res.redirect(target);
        }
        return res.redirect('/student-home/StudentHome.html');
      }
      const isAdminFlow = recoveryPortal === 'admin' || req.query.portal === 'admin';
      if (isRecovery) {
        const failTarget = isAdminFlow
          ? '/admin-login/AdminLogin.html?error=recovery_failed'
          : '/student-login/StudentLogin.html?error=recovery_failed';
        return res.redirect(failTarget);
      }
    }

    const isRecoveryError = req.query.flow === 'recovery' || req.query.type === 'recovery';
    if (isRecoveryError) {
      return res.redirect(
        recoveryPortal === 'admin'
          ? '/admin-login/AdminLogin.html?error=recovery_failed'
          : '/student-login/StudentLogin.html?error=recovery_failed'
      );
    }
    return res.redirect('/student-login/StudentLogin.html?error=auth_callback_failed');
  } catch (err) {
    return res.redirect('/student-login/StudentLogin.html?error=auth_callback_failed');
  }
});

// 7A. Admin & Faculty Registration / Setup
router.post('/api/auth/admin/signup', async (req, res) => {
  try {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const adminCode = String(req.body?.adminCode || '').trim();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!fullName || fullName.length < 2) {
      return res.status(400).json({ error: 'Enter your full name.' });
    }
    if (!isValidEmailFormat(email)) {
      return res.status(400).json({ error: 'Enter a valid faculty or admin email ID.' });
    }
    if (!adminCode) {
      return res.status(400).json({ error: 'Admin approval ID is required.' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const codeCheck = await verifyAdminApprovalCode(adminCode, email);
    if (!codeCheck.ok) {
      return res.status(codeCheck.status || 403).json({ error: codeCheck.reason });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const codeHash = crypto.createHash('sha256').update(adminCode.toUpperCase()).digest('hex');
    const { data: claimedCode } = await adminClient
      .from('claimed_approval_codes')
      .select('claimed_by_user_id, claimed_by_email')
      .eq('code_hash', codeHash)
      .maybeSingle();

    if (claimedCode) {
      return res.status(403).json({
        error: 'This approval ID has already been used. Once registered, sign in with your email and password only.',
      });
    }

    const { data: existingProfile } = await adminClient
      .from('user_profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle();

    if (existingProfile?.id) {
      const { data: existingRoleRow } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', existingProfile.id)
        .maybeSingle();

      const designatedAdmin = isDesignatedAdminEmail(email);
      if (isAdminOrFaculty(existingRoleRow?.role) || designatedAdmin) {
        const { data: authInfo } = await adminClient.auth.admin.getUserById(existingProfile.id);
        const hasEmailPassword = Boolean(authInfo?.user?.identities?.some((i) => i.provider === 'email'));
        if (hasEmailPassword && isAdminOrFaculty(existingRoleRow?.role)) {
          return res.status(409).json({ error: 'This admin/faculty account already exists. Use the Sign in tab.' });
        }

        const targetRole = designatedAdmin ? 'admin' : existingRoleRow?.role || codeCheck.assignedRole || 'faculty';
        const { data: updated, error: updateErr } = await adminClient.auth.admin.updateUserById(
          existingProfile.id,
          {
            password,
            email_confirm: true,
            app_metadata: { role: targetRole },
            user_metadata: { full_name: fullName },
          }
        );
        if (updateErr || !updated?.user) {
          return res.status(400).json({ error: updateErr?.message || 'Unable to set up admin password.' });
        }

        await adminClient
          .from('user_roles')
          .upsert({ user_id: existingProfile.id, role: targetRole }, { onConflict: 'user_id' });

        await adminClient
          .from('user_profiles')
          .update({
            full_name: fullName,
            approval_status: 'approved',
            approval_source: 'admin_code',
            roll_number: null,
            batch_year: null,
            section: null,
            approved_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingProfile.id);

        await adminClient
          .from('claimed_approval_codes')
          .insert({
            code_hash: codeHash,
            claimed_by_user_id: existingProfile.id,
            claimed_by_email: email,
          });

        const { error: signInErr } = await req.supabase.auth.signInWithPassword({ email, password });
        if (signInErr) {
          return res.status(400).json({ error: signInErr.message });
        }

        return res.json({
          ok: true,
          redirectTo: '/admin-panel/AdminPanel.html',
          user: {
            id: existingProfile.id,
            email,
            role: targetRole,
          },
        });
      }

      return res.status(409).json({
        error: 'This email is already registered as a Student account. Use a dedicated Faculty/Admin email ID.',
      });
    }

    const { count: adminCount } = await adminClient
      .from('user_roles')
      .select('user_id', { count: 'exact', head: true })
      .in('role', ['admin', 'faculty']);

    const targetRole = isDesignatedAdminEmail(email) || (adminCount ?? 0) === 0
      ? 'admin'
      : codeCheck.assignedRole || 'faculty';
    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: targetRole },
      user_metadata: { full_name: fullName },
    });

    if (createErr || !created?.user) {
      return res.status(400).json({ error: createErr?.message || 'Unable to register admin account.' });
    }

    await adminClient
      .from('user_roles')
      .upsert({ user_id: created.user.id, role: targetRole }, { onConflict: 'user_id' });

    await adminClient
      .from('user_profiles')
      .update({
        full_name: fullName,
        approval_status: 'approved',
        approval_source: 'admin_code',
        approved_at: new Date().toISOString(),
      })
      .eq('id', created.user.id);

    await adminClient
      .from('claimed_approval_codes')
      .insert({
        code_hash: codeHash,
        claimed_by_user_id: created.user.id,
        claimed_by_email: email,
      });

    const { error: signInErr } = await req.supabase.auth.signInWithPassword({ email, password });
    if (signInErr) {
      return res.status(400).json({ error: signInErr.message });
    }

    return res.json({
      ok: true,
      redirectTo: '/admin-panel/AdminPanel.html',
      user: {
        id: created.user.id,
        email: created.user.email,
        role: targetRole,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to register admin account.' });
  }
});

// 7B. Admin & Faculty Login (repeat login requires email + password only; approval ID is one-time during setup)
router.post('/api/auth/admin/login', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Faculty/Admin email ID and password are required.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (adminClient) {
      const { data: existingProfile } = await adminClient
        .from('user_profiles')
        .select('id')
        .eq('email', email)
        .maybeSingle();

      if (!existingProfile) {
        return res.status(401).json({
          error: 'No admin account exists yet for this email. Switch to the "Set up admin" tab to register with your approval ID first.',
        });
      }

      const { data: roleRow } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', existingProfile.id)
        .maybeSingle();

      if (!isAdminOrFaculty(roleRow?.role)) {
        return res.status(403).json({
          error: 'This email is registered as a Student account. Use a dedicated Faculty/Admin email ID.',
        });
      }
    }

    let { data, error } = await req.supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error && error.message?.toLowerCase().includes('email not confirmed') && adminClient) {
      const { data: p } = await adminClient.from('user_profiles').select('id').eq('email', email).maybeSingle();
      if (p?.id) {
        await adminClient.auth.admin.updateUserById(p.id, { email_confirm: true });
        const retry = await req.supabase.auth.signInWithPassword({ email, password });
        data = retry.data;
        error = retry.error;
      }
    }

    if (error || !data?.user) {
      return res.status(401).json({ error: error?.message || 'Invalid faculty or admin password.' });
    }

    const authProfile = await fetchUserAuthProfile(req.supabase, data.user.id);
    if (!isAdminOrFaculty(authProfile?.role)) {
      await req.supabase.auth.signOut();
      return res.status(403).json({
        error: 'Students cannot access Admin tools. Only admin-approved faculty or staff may sign in here.',
      });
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

// 7C. Forgot Password (email verification link for both Student & Admin portals)
router.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const portal = req.body?.portal === 'admin' ? 'admin' : 'student';

    if (!isValidEmailFormat(email)) {
      return res.status(400).json({ error: 'Enter a valid email ID.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (adminClient) {
      const { data: profile } = await adminClient
        .from('user_profiles')
        .select('id')
        .eq('email', email)
        .maybeSingle();

      if (!profile?.id) {
        return res.status(404).json({
          error: portal === 'admin'
            ? 'No admin or faculty account found for this email ID.'
            : 'No student account found for this email ID.',
        });
      }

      const { data: roleRow } = await adminClient
        .from('user_roles')
        .select('role')
        .eq('user_id', profile.id)
        .maybeSingle();

      if (portal === 'admin' && !isAdminOrFaculty(roleRow?.role)) {
        return res.status(403).json({
          error: 'This email is registered as a Student account. Use Forgot Password on Student Login.',
        });
      }
      if (portal === 'student' && isAdminOrFaculty(roleRow?.role)) {
        return res.status(403).json({
          error: 'This email belongs to Faculty/Admin. Use Forgot Password on Admin Login.',
        });
      }
    }

    const { error } = await req.supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${getBaseUrl(req)}/auth/callback?flow=recovery&portal=${portal}`,
    });

    if (error) {
      if (
        error.status === 429 ||
        error.code === 'over_email_send_rate_limit' ||
        /rate limit/i.test(error.message || '')
      ) {
        return res.status(429).json({
          error: 'Too many password reset emails were requested. Wait a few minutes and try again, or ask an admin to reset your password.',
        });
      }
      return res.status(400).json({ error: error.message || 'Unable to send verification email right now.' });
    }

    return res.json({
      ok: true,
      message: `Password reset verification link sent to ${email}. Open the link in your inbox to set a new password.`,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to send password reset email.' });
  }
});

// 7D. Complete Password Reset after email verification callback
router.post('/api/auth/reset-password', requireAuthApi, async (req, res) => {
  try {
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (adminClient) {
      const { error } = await adminClient.auth.admin.updateUserById(req.auth.userId, {
        password: newPassword,
        email_confirm: true,
      });
      if (error) {
        return res.status(400).json({ error: error.message });
      }
    } else {
      const { error } = await req.supabase.auth.updateUser({ password: newPassword });
      if (error) {
        return res.status(400).json({ error: error.message });
      }
    }

    let redirectTo = '/student-login/StudentLogin.html?pending=1';
    if (isAdminOrFaculty(req.auth.role)) {
      redirectTo = '/admin-panel/AdminPanel.html';
    } else if (req.auth.approvalStatus === 'approved') {
      redirectTo = '/student-home/StudentHome.html';
    }

    return res.json({ ok: true, redirectTo });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to update password.' });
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
