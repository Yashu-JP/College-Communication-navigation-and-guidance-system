const crypto = require('crypto');
const express = require('express');
const {
  BRANCHES,
  LOGIN_CFG,
  OTP_CFG,
  ACTIVATION_MINUTES,
  portalError,
  requirePortalAdminClient,
  cleanText,
  cleanMultiline,
  cleanCode,
  cleanIdentifier,
  cleanDigits,
  normalizeEmail,
  normalizeClassDisplay,
  normalizeSection,
  dupKeyOf,
  validateFullName,
  validatePassword,
  safeItemId,
  sanitizeHttpUrl,
  sanitizePhotoUrl,
  hashPassword,
  verifyPassword,
  dummyPasswordCheck,
  sha256Hex,
  timingSafeStringEqual,
  randomDigits,
  randomToken,
  ms,
  publicPortalUser,
  adminPortalUserView,
  classDisplay,
  readCookie,
  setSessionCookie,
  setActivationCookie,
  clearSessionCookie,
  clearActivationCookie,
  createPortalSession,
  requirePortalApi,
  requirePortalStaffApi,
  requirePortalStudentApi,
  deliverPortalOtp,
  ensurePortalBootstrap,
  findAccountForIdentifier,
  findDuplicateStudent,
  findStudentByEmail,
  nextTempStudentId,
  getValidClassCode,
  lockSecondsLeft,
  formatWait,
} = require('../lib/portal');

const router = express.Router();

// Trigger optional environment bootstrap once per process before handling API calls.
router.use(async (req, res, next) => {
  try {
    await ensurePortalBootstrap();
    return next();
  } catch (err) {
    return next(err);
  }
});

function fail(res, status, message, extra) {
  return res.status(status).json(Object.assign({ ok: false, error: message }, extra || {}));
}

function activationView(act, cls) {
  return {
    id: act.id,
    classCode: cls ? cls.code : undefined,
    classLabel: cls ? cls.label : undefined,
    fullName: act.full_name,
    branch: act.branch,
    section: act.section || '',
    email: act.contact_email || '',
    step: act.step,
    expiresAt: ms(act.expires_at),
    otpExpiresAt: ms(act.otp_expires_at),
  };
}

function classRowError(rec) {
  if (!rec) return 'This class code is not valid. Check the code shared by your faculty coordinator.';
  if (!rec.active) return 'This class code has been turned off. Ask your faculty coordinator for the current code.';
  if (rec.expires_at && ms(rec.expires_at) <= Date.now()) return 'This class code has expired. Ask your faculty coordinator for a new one.';
  if (rec.max_uses && (rec.uses || 0) >= rec.max_uses) return 'This class code has reached its limit. Ask your faculty coordinator for a new one.';
  return '';
}

async function getActivation(req, admin) {
  const id = readCookie(req, 'dbit_portal_activation');
  if (!id) return null;
  const { data, error } = await admin.from('portal_activations').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (ms(data.expires_at) <= Date.now()) {
    await admin.from('portal_activations').delete().eq('id', id);
    return null;
  }
  return data;
}

async function getClassById(admin, id) {
  const { data, error } = await admin.from('portal_class_codes').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data || null;
}

function otpHash(activationId, code) {
  return sha256Hex(`${activationId}:${code}`);
}

function makeOtp(activationId) {
  const len = Math.max(4, Math.min(8, OTP_CFG.length));
  const code = randomDigits(len);
  const expiresAt = Date.now() + OTP_CFG.ttlSeconds * 1000;
  return { code, hash: otpHash(activationId, code), expiresAt };
}

/* ========================================================================== */
/* Activation                                                                 */
/* ========================================================================== */

router.post('/auth/activation/begin', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const body = req.body || {};

    const codeCheck = await getValidClassCode(admin, body.classCode);
    if (codeCheck.error) return fail(res, 400, codeCheck.error, { field: codeCheck.field || 'classCode' });
    const cls = codeCheck.rec;

    const branch = String(body.branch || '').trim().toUpperCase();
    if (!BRANCHES.includes(branch)) return fail(res, 400, 'Select your branch.', { field: 'branch' });
    if (cls.branch && cls.branch !== 'ANY' && cls.branch !== branch) {
      return fail(res, 400, 'This class code is not valid for the selected branch.', { field: 'branch' });
    }

    const fullName = cleanText(body.fullName, 60);
    const nameErr = validateFullName(fullName);
    if (nameErr) return fail(res, 400, nameErr, { field: 'fullName' });

    const email = normalizeEmail(body.email);
    if (!email) return fail(res, 400, 'Enter a valid email address for your verification code.', { field: 'email' });

    const section = normalizeSection(body.section);
    const dupKey = dupKeyOf(fullName, branch, section);
    if (await findDuplicateStudent(admin, dupKey)) {
      return fail(
        res,
        409,
        'An account already exists for this name in this branch and section. Sign in if it is yours, or ask faculty to reset or remove that account.',
        { field: 'fullName' }
      );
    }
    if (await findStudentByEmail(admin, email)) {
      return fail(res, 409, 'An account already exists with this email address. Sign in or use a different email.', { field: 'email' });
    }

    const { data: pendingEmail, error: pendingErr } = await admin
      .from('portal_activations')
      .select('id')
      .eq('contact_email', email)
      .gt('expires_at', new Date().toISOString())
      .limit(1);
    if (pendingErr) throw pendingErr;
    if (pendingEmail && pendingEmail.length) {
      return fail(
        res,
        409,
        'An activation is already in progress for this email address. Continue that activation or wait for it to expire before starting again.',
        { field: 'email' }
      );
    }

    const { data: pendingRows, error: pendingNameErr } = await admin
      .from('portal_activations')
      .select('full_name, branch, section')
      .eq('branch', branch)
      .eq('section', section)
      .gt('expires_at', new Date().toISOString());
    if (pendingNameErr) throw pendingNameErr;
    const pendingDup = (pendingRows || []).find(
      (row) => dupKeyOf(row.full_name, row.branch, row.section || '') === dupKey
    );
    if (pendingDup) {
      return fail(
        res,
        409,
        'An activation is already in progress for this name in this branch and section. Continue that activation or wait for it to expire before starting again.',
        { field: 'fullName' }
      );
    }

    const oldId = readCookie(req, 'dbit_portal_activation');
    if (oldId) await admin.from('portal_activations').delete().eq('id', oldId);

    const now = Date.now();
    const expiresAt = now + ACTIVATION_MINUTES * 60 * 1000;
    const id = crypto.randomBytes(24).toString('hex');
    const row = {
      id,
      class_code_id: cls.id,
      full_name: fullName,
      branch,
      section,
      contact_email: email,
      step: 'password',
      created_at: new Date(now).toISOString(),
      expires_at: new Date(expiresAt).toISOString(),
    };
    const { data, error } = await admin.from('portal_activations').insert(row).select('*').single();
    if (error) return fail(res, 500, 'Could not start activation. Please try again.');

    setActivationCookie(res, id, expiresAt);
    return res.json({ ok: true, pending: activationView(data, cls) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not start activation.');
  }
});

router.post('/auth/activation/password', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const act = await getActivation(req, admin);
    if (!act) return fail(res, 400, 'Your activation session has expired. Please start again.');

    const password = String((req.body || {}).password == null ? '' : req.body.password);
    const pwErr = validatePassword(password);
    if (pwErr) return fail(res, 400, pwErr, { field: 'password' });

    const cls = await getClassById(admin, act.class_code_id);
    const codeErr = classRowError(cls);
    if (codeErr) return fail(res, 400, codeErr);

    const pw = await hashPassword(password);
    const otp = makeOtp(act.id);
    const nowIso = new Date().toISOString();
    const otpExpiresIso = new Date(otp.expiresAt).toISOString();

    const delivery = await deliverPortalOtp({
      code: otp.code,
      fullName: act.full_name,
      email: act.contact_email,
      branch: act.branch,
      section: act.section || '',
      classCode: cls.code,
    });
    if (!delivery.ok) {
      return fail(res, 502, delivery.error || 'We could not send the verification code. Please try again.');
    }

    const { data: updated, error } = await admin
      .from('portal_activations')
      .update({
        password_hash: pw.hash,
        password_salt: pw.salt,
        step: 'otp',
        otp_hash: otp.hash,
        otp_expires_at: otpExpiresIso,
        otp_sent_at: nowIso,
        otp_attempts: 0,
      })
      .eq('id', act.id)
      .select('*')
      .single();
    if (error) return fail(res, 500, 'Could not save your password. Please try again.');

    const payload = {
      ok: true,
      pending: activationView(updated, cls),
      expiresAt: otp.expiresAt,
    };
    if (delivery.echoCode) payload.devCode = delivery.echoCode;
    return res.json(payload);
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not set your password.');
  }
});

router.post('/auth/activation/resend', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const act = await getActivation(req, admin);
    if (!act || act.step !== 'otp') {
      return fail(res, 400, 'Start activation again to request a new code.');
    }

    const cooldownMs = OTP_CFG.resendCooldownSeconds * 1000;
    const sentAt = ms(act.otp_sent_at);
    const waitMs = sentAt + cooldownMs - Date.now();
    if (waitMs > 0) {
      const retryIn = Math.ceil(waitMs / 1000);
      return fail(res, 429, `Please wait ${retryIn}s before resending.`, { retryIn });
    }

    const cls = await getClassById(admin, act.class_code_id);
    const codeErr = classRowError(cls);
    if (codeErr) return fail(res, 400, codeErr);

    const otp = makeOtp(act.id);
    const delivery = await deliverPortalOtp({
      code: otp.code,
      fullName: act.full_name,
      email: act.contact_email,
      branch: act.branch,
      section: act.section || '',
      classCode: cls.code,
    });
    if (!delivery.ok) {
      return fail(res, 502, delivery.error || 'We could not send the verification code. Please try again.');
    }

    const { data: updated, error } = await admin
      .from('portal_activations')
      .update({
        otp_hash: otp.hash,
        otp_expires_at: new Date(otp.expiresAt).toISOString(),
        otp_sent_at: new Date().toISOString(),
        otp_attempts: 0,
      })
      .eq('id', act.id)
      .select('*')
      .single();
    if (error) return fail(res, 500, 'Could not generate a new code. Please try again.');

    const payload = {
      ok: true,
      pending: activationView(updated, cls),
      expiresAt: otp.expiresAt,
    };
    if (delivery.echoCode) payload.devCode = delivery.echoCode;
    return res.json(payload);
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not resend the code.');
  }
});

router.post('/auth/activation/restart', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const act = await getActivation(req, admin);
    if (!act) return fail(res, 400, 'Your activation session has expired. Please start again.');

    const { data: updated, error } = await admin
      .from('portal_activations')
      .update({
        step: 'password',
        password_hash: null,
        password_salt: null,
        otp_hash: null,
        otp_expires_at: null,
        otp_sent_at: null,
        otp_attempts: 0,
      })
      .eq('id', act.id)
      .select('*')
      .single();
    if (error) return fail(res, 500, 'Could not restart activation.');

    const cls = await getClassById(admin, act.class_code_id);
    return res.json({ ok: true, pending: activationView(updated, cls) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not restart activation.');
  }
});

router.get('/auth/activation', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const act = await getActivation(req, admin);
    if (!act) {
      clearActivationCookie(res);
      return res.json({ ok: true, pending: null });
    }
    const cls = await getClassById(admin, act.class_code_id);
    return res.json({ ok: true, pending: activationView(act, cls) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not load activation state.');
  }
});

router.post('/auth/activation/cancel', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const id = readCookie(req, 'dbit_portal_activation');
    if (id) await admin.from('portal_activations').delete().eq('id', id);
    clearActivationCookie(res);
    return res.json({ ok: true });
  } catch (err) {
    clearActivationCookie(res);
    return res.json({ ok: true });
  }
});

router.post('/auth/activation/verify', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const act = await getActivation(req, admin);
    if (!act) return fail(res, 400, 'Your activation session has expired. Please start again.');
    if (act.step !== 'otp' || !act.otp_hash) return fail(res, 400, 'Create your password first.');

    if (ms(act.otp_expires_at) <= Date.now()) {
      return fail(res, 400, 'This code has expired. Tap "Resend code" to get a new one.', { expired: true });
    }
    if ((act.otp_attempts || 0) >= OTP_CFG.maxAttempts) {
      return fail(res, 429, 'Too many incorrect codes. Start activation again to get a fresh code.', { locked: true });
    }

    const entered = cleanDigits((req.body || {}).code);
    const expectedLen = Math.max(4, Math.min(8, OTP_CFG.length));
    if (entered.length !== expectedLen) {
      return fail(res, 400, `Enter the ${expectedLen}-digit code.`, { field: 'otp' });
    }
    if (!timingSafeStringEqual(otpHash(act.id, entered), act.otp_hash)) {
      const attempts = (act.otp_attempts || 0) + 1;
      await admin.from('portal_activations').update({ otp_attempts: attempts }).eq('id', act.id);
      const left = OTP_CFG.maxAttempts - attempts;
      if (left <= 0) {
        return fail(res, 429, 'Too many incorrect codes. Start activation again to get a fresh code.', { locked: true });
      }
      return fail(res, 400, `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} remaining.`, { field: 'otp' });
    }

    const cls = await getClassById(admin, act.class_code_id);
    const codeErr = classRowError(cls);
    if (codeErr) return fail(res, 400, codeErr);

    const dupKey = dupKeyOf(act.full_name, act.branch, act.section || '');
    if (await findDuplicateStudent(admin, dupKey)) {
      return fail(res, 409, 'An account already exists for this name in this branch and section. Please sign in or contact faculty.');
    }
    if (await findStudentByEmail(admin, act.contact_email)) {
      return fail(res, 409, 'An account already exists with this email address. Please sign in or contact faculty.');
    }
    if (!act.password_hash || !act.password_salt) {
      return fail(res, 400, 'Create your password first.');
    }

    let created = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const now = Date.now();
      const studentId = await nextTempStudentId(admin);
      const account = {
        id: `stu-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        role: 'student',
        student_id: studentId,
        student_id_compact: cleanIdentifier(studentId),
        full_name: act.full_name,
        dup_key: dupKey,
        branch: act.branch,
        section: act.section || '',
        class_code: cls.code,
        official_email: act.contact_email || '',
        status: 'active',
        password_hash: act.password_hash,
        password_salt: act.password_salt,
        created_at: new Date(now).toISOString(),
        activated_at: new Date(now).toISOString(),
        last_login_at: new Date(now).toISOString(),
        seeded: false,
      };
      const { data, error } = await admin.from('portal_accounts').insert(account).select('*').single();
      if (!error) {
        created = data;
        break;
      }
      lastErr = error;
      if (error.code !== '23505') break;
    }
    if (!created) {
      return fail(res, 409, 'Could not create your account. Please start activation again or contact faculty.');
    }

    await admin
      .from('portal_class_codes')
      .update({ uses: (cls.uses || 0) + 1 })
      .eq('id', cls.id);
    await admin.from('portal_activations').delete().eq('id', act.id);
    clearActivationCookie(res);

    const { token, session } = await createPortalSession(admin, created);
    setSessionCookie(res, token, session.expiresAt);

    return res.json({
      ok: true,
      user: publicPortalUser(created),
      session,
      studentId: created.student_id,
    });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not verify the code.');
  }
});

/* ========================================================================== */
/* Sign in / out / recovery                                                   */
/* ========================================================================== */

router.post('/auth/signin', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const body = req.body || {};
    const identifier = cleanText(body.identifier, 120);
    const password = String(body.password == null ? '' : body.password);
    if (!identifier) return fail(res, 400, 'Enter your temporary ID, college email, or staff username.', { field: 'identifier' });
    if (!password) return fail(res, 400, 'Enter your password.', { field: 'password' });

    const account = await findAccountForIdentifier(admin, identifier);
    const generic = 'Incorrect ID/email or password.';
    if (!account) {
      await dummyPasswordCheck(password);
      return fail(res, 401, generic);
    }

    const wait = lockSecondsLeft(account);
    if (wait > 0) {
      return fail(res, 423, `Too many incorrect attempts. Try again in ${formatWait(wait)}.`, { locked: true });
    }

    const ok = await verifyPassword(password, account.password_hash, account.password_salt);
    if (!ok) {
      const failedAttempts = (account.failed_attempts || 0) + 1;
      let lockouts = account.lockouts || 0;
      let lockedUntil = account.locked_until;
      let message = generic;
      if (failedAttempts >= LOGIN_CFG.maxFailedAttempts) {
        const factor = Math.pow(2, Math.min(lockouts, 2));
        const lockFor = Math.round(LOGIN_CFG.lockoutSeconds * factor);
        lockouts += 1;
        lockedUntil = new Date(Date.now() + lockFor * 1000).toISOString();
        message = `Too many incorrect attempts. Try again in ${formatWait(lockFor)}.`;
        await admin
          .from('portal_accounts')
          .update({ failed_attempts: 0, lockouts, locked_until: lockedUntil })
          .eq('id', account.id);
      } else {
        await admin.from('portal_accounts').update({ failed_attempts: failedAttempts }).eq('id', account.id);
      }
      return fail(res, 401, message);
    }

    if (account.status !== 'active') {
      return fail(res, 403, 'This account has been disabled. Contact your faculty coordinator.');
    }

    const nowIso = new Date().toISOString();
    const { data: updated } = await admin
      .from('portal_accounts')
      .update({
        failed_attempts: 0,
        lockouts: 0,
        locked_until: null,
        last_login_at: nowIso,
      })
      .eq('id', account.id)
      .select('*')
      .single();

    const fresh = updated || account;
    const { token, session } = await createPortalSession(admin, fresh);
    setSessionCookie(res, token, session.expiresAt);

    return res.json({ ok: true, user: publicPortalUser(fresh), session });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not sign in right now.');
  }
});

router.get('/auth/session', (req, res) => {
  if (!req.portalAuth) return res.json({ ok: true, auth: null });
  return res.json({
    ok: true,
    auth: { session: req.portalAuth.session, user: req.portalAuth.user },
  });
});

router.post('/auth/signout', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    if (req.portalAuth && req.portalAuth.tokenHash) {
      await admin.from('portal_sessions').delete().eq('token_hash', req.portalAuth.tokenHash);
    }
    const activationId = readCookie(req, 'dbit_portal_activation');
    if (activationId) {
      await admin.from('portal_activations').delete().eq('id', activationId);
    }
  } catch (err) {
    /* always clear cookies */
  }
  clearSessionCookie(res);
  clearActivationCookie(res);
  return res.json({ ok: true });
});

router.post('/auth/reset-password', async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const body = req.body || {};
    const sid = cleanIdentifier(body.studentId);
    if (!sid) return fail(res, 400, 'Enter your temporary student ID.', { field: 'studentId' });
    const code = cleanDigits(body.code);
    if (!code) return fail(res, 400, 'Enter the reset code from your faculty coordinator.', { field: 'code' });
    const newPassword = String(body.newPassword == null ? '' : body.newPassword);
    const pwErr = validatePassword(newPassword);
    if (pwErr) return fail(res, 400, pwErr, { field: 'newPassword' });

    const { data: student, error } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('role', 'student')
      .eq('student_id_compact', sid)
      .maybeSingle();
    if (error) throw error;

    const generic = 'Temporary ID or reset code is incorrect.';
    if (!student) return fail(res, 401, generic);
    if (student.status !== 'active') {
      return fail(res, 403, 'This account has been disabled. Contact your faculty coordinator.');
    }
    if (!student.reset_code_hash || !student.reset_expires_at || ms(student.reset_expires_at) <= Date.now()) {
      return fail(res, 400, 'This reset code has expired or was not requested. Ask faculty for a new code.');
    }
    if (!timingSafeStringEqual(student.reset_code_hash, sha256Hex(code))) {
      return fail(res, 401, generic);
    }

    const pw = await hashPassword(newPassword);
    const { error: updateErr } = await admin
      .from('portal_accounts')
      .update({
        password_hash: pw.hash,
        password_salt: pw.salt,
        reset_code_hash: null,
        reset_expires_at: null,
        failed_attempts: 0,
        lockouts: 0,
        locked_until: null,
      })
      .eq('id', student.id);
    if (updateErr) return fail(res, 500, 'Could not update your password. Please try again.');

    await admin.from('portal_sessions').delete().eq('user_id', student.id);
    if (req.portalAuth && req.portalAuth.user && req.portalAuth.user.id === student.id) {
      clearSessionCookie(res);
    }
    return res.json({ ok: true, studentId: student.student_id });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not update the password.');
  }
});

/* ========================================================================== */
/* Admin: students & class codes                                              */
/* ========================================================================== */

router.get('/admin/students', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data, error } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('role', 'student')
      .order('activated_at', { ascending: false, nullsFirst: false });
    if (error) return fail(res, 500, 'Could not load student accounts.');
    return res.json({ ok: true, students: (data || []).map(adminPortalUserView) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not load student accounts.');
  }
});

router.post('/admin/students/:id/reset-code', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data: student, error } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('id', req.params.id)
      .eq('role', 'student')
      .maybeSingle();
    if (error) throw error;
    if (!student) return fail(res, 404, 'Student account not found.');
    if (student.status !== 'active') return fail(res, 400, 'Enable this account before generating a reset code.');

    const minutes = 15;
    const code = randomDigits(6);
    const expiresAt = Date.now() + minutes * 60 * 1000;
    const { error: updateErr } = await admin
      .from('portal_accounts')
      .update({ reset_code_hash: sha256Hex(code), reset_expires_at: new Date(expiresAt).toISOString() })
      .eq('id', student.id);
    if (updateErr) return fail(res, 500, 'Could not generate reset code.');

    return res.json({
      ok: true,
      code,
      expiresAt,
      minutes,
      studentId: student.student_id,
    });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not generate reset code.');
  }
});

router.patch('/admin/students/:id/status', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const status = (req.body || {}).status;
    if (status !== 'active' && status !== 'revoked') {
      return fail(res, 400, 'Unknown account status.');
    }
    const { data: student, error } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('id', req.params.id)
      .eq('role', 'student')
      .maybeSingle();
    if (error) throw error;
    if (!student) return fail(res, 404, 'Student account not found.');
    if (student.seeded && status !== 'active') {
      return fail(res, 400, 'This built-in student account cannot be disabled.');
    }

    const patch = { status };
    if (status === 'revoked') {
      patch.reset_code_hash = null;
      patch.reset_expires_at = null;
    }
    const { data: updated, error: updateErr } = await admin
      .from('portal_accounts')
      .update(patch)
      .eq('id', student.id)
      .select('*')
      .single();
    if (updateErr) return fail(res, 500, 'Could not update account.');
    if (status === 'revoked') {
      await admin.from('portal_sessions').delete().eq('user_id', student.id);
    }
    return res.json({ ok: true, user: adminPortalUserView(updated) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not update account.');
  }
});

router.delete('/admin/students/:id', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data: student, error } = await admin
      .from('portal_accounts')
      .select('id, role, seeded')
      .eq('id', req.params.id)
      .eq('role', 'student')
      .maybeSingle();
    if (error) throw error;
    if (!student) return fail(res, 404, 'Student account not found.');
    if (student.seeded) return fail(res, 400, 'This built-in student account cannot be removed.');
    const { error: deleteErr } = await admin.from('portal_accounts').delete().eq('id', student.id);
    if (deleteErr) return fail(res, 500, 'Could not delete student account.');
    return res.json({ ok: true });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not delete student account.');
  }
});

router.get('/admin/class-codes', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data, error } = await admin
      .from('portal_class_codes')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) return fail(res, 500, 'Could not load class codes.');
    return res.json({ ok: true, classCodes: (data || []).map(classDisplay) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not load class codes.');
  }
});

router.post('/admin/class-codes', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const body = req.body || {};
    const label = cleanText(body.label, 70);
    if (label.length < 2) {
      return fail(res, 400, 'Give this class a name, e.g. "CSE 1st Sem - Section A".');
    }

    const code = body.code ? normalizeClassDisplay(body.code) : `DBIT-${randomToken(6)}`;
    const compact = cleanCode(code);
    if (compact.length < 4) return fail(res, 400, 'Custom codes need at least 4 letters or numbers.');
    if (compact.length > 24) return fail(res, 400, 'Custom codes can be at most 24 characters.');

    const { data: clash, error: clashErr } = await admin
      .from('portal_class_codes')
      .select('id')
      .eq('code_compact', compact)
      .maybeSingle();
    if (clashErr) throw clashErr;
    if (clash) return fail(res, 409, 'That class code already exists. Use a different code.');

    let branch = String(body.branch || 'ANY').trim().toUpperCase();
    if (branch !== 'ANY' && !BRANCHES.includes(branch)) branch = 'ANY';

    let expiresAt = null;
    const rawDays = body.expiresInDays;
    if (rawDays !== '' && rawDays !== null && rawDays !== undefined) {
      const days = Number(rawDays);
      if (!Number.isNaN(days) && days > 0) {
        expiresAt = new Date(Date.now() + Math.min(365, Math.round(days)) * 24 * 3600 * 1000).toISOString();
      }
    }

    let maxUses = null;
    const rawMax = body.maxUses;
    if (rawMax !== '' && rawMax !== null && rawMax !== undefined) {
      const n = Number(rawMax);
      if (Number.isNaN(n) || n < 1 || Math.floor(n) !== n) {
        return fail(res, 400, 'Use limit must be a whole number, or leave it empty for unlimited.');
      }
      maxUses = Math.min(5000, n);
    }

    const row = {
      id: `cls-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      code,
      code_compact: compact,
      label,
      branch,
      active: true,
      uses: 0,
      max_uses: maxUses,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
      created_by: req.portalAuth.user.id,
      seeded: false,
    };
    const { data, error } = await admin.from('portal_class_codes').insert(row).select('*').single();
    if (error) {
      if (error.code === '23505') return fail(res, 409, 'That class code already exists. Use a different code.');
      return fail(res, 500, 'Could not create class code.');
    }
    return res.json({ ok: true, classCode: classDisplay(data) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not create class code.');
  }
});

router.patch('/admin/class-codes/:id', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data: rec, error } = await admin
      .from('portal_class_codes')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw error;
    if (!rec) return fail(res, 404, 'Class code not found.');

    const patch = {};
    if (typeof (req.body || {}).active === 'boolean') patch.active = req.body.active;
    if (typeof (req.body || {}).label === 'string') {
      const label = cleanText(req.body.label, 70);
      if (label.length >= 2) patch.label = label;
    }
    if (!Object.keys(patch).length) return res.json({ ok: true, classCode: classDisplay(rec) });

    const { data, error: updateErr } = await admin
      .from('portal_class_codes')
      .update(patch)
      .eq('id', rec.id)
      .select('*')
      .single();
    if (updateErr) return fail(res, 500, 'Could not update class code.');
    return res.json({ ok: true, classCode: classDisplay(data) });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not update class code.');
  }
});

router.delete('/admin/class-codes/:id', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const { data: rec, error } = await admin
      .from('portal_class_codes')
      .select('id, seeded')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw error;
    if (!rec) return fail(res, 404, 'Class code not found.');
    if (rec.seeded) return fail(res, 400, 'This built-in class code can be switched off but not deleted.');
    const { error: deleteErr } = await admin.from('portal_class_codes').delete().eq('id', rec.id);
    if (deleteErr) return fail(res, 500, 'Could not delete class code.');
    return res.json({ ok: true });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not delete class code.');
  }
});

/* ========================================================================== */
/* Portal content collections                                                 */
/* ========================================================================== */

const COLLECTIONS = ['clubs', 'faculty', 'messages', 'recordings', 'notices', 'stops'];

function displayNameOf(user) {
  if (!user) return 'DBIT';
  if (user.role === 'staff') return user.displayName || user.fullName || 'Faculty';
  return user.fullName || 'Student';
}

async function loadPortalCollections(admin, auth, onlyCollection) {
  let query = admin.from('portal_items').select('collection, id, data').order('created_at', { ascending: true });
  if (onlyCollection) query = query.eq('collection', onlyCollection);
  const { data, error } = await query;
  if (error) throw error;

  const buckets = { clubs: [], faculty: [], messages: [], recordings: [], notices: [], stops: [] };
  for (const row of data || []) {
    if (!buckets[row.collection]) continue;
    const item = row.data && typeof row.data === 'object' ? Object.assign({}, row.data) : {};
    if (!item.id) item.id = row.id;
    buckets[row.collection].push(item);
  }

  if (onlyCollection === 'messages' && auth.user.role === 'staff') {
    const ownFacultyIds = new Set();
    const { data: facRows } = await admin
      .from('portal_items')
      .select('id, data')
      .eq('collection', 'faculty');
    (facRows || []).forEach((row) => {
      if (row.data && row.data.ownerId === auth.user.id) ownFacultyIds.add(row.id);
    });
    buckets.messages = buckets.messages.filter((m) => m && (m.facultyOwnerId === auth.user.id || ownFacultyIds.has(m.facultyId)));
  } else if (!onlyCollection) {
    const ownFacultyIds = new Set(
      buckets.faculty.filter((f) => f && f.ownerId === auth.user.id).map((f) => f.id)
    );
    if (auth.user.role === 'student') {
      buckets.messages = buckets.messages.filter((m) => m && m.studentId === auth.user.id);
      buckets.clubs = buckets.clubs.map((c) => {
        const reqs = Array.isArray(c.requests)
          ? c.requests.filter((r) => r && r.userId === auth.user.id)
          : [];
        return Object.assign({}, c, { requests: reqs });
      });
    } else if (auth.user.role === 'staff') {
      buckets.messages = buckets.messages.filter(
        (m) => m && (m.facultyOwnerId === auth.user.id || ownFacultyIds.has(m.facultyId))
      );
    }
  }

  if (onlyCollection) return buckets[onlyCollection] || [];
  return buckets;
}

router.get('/bootstrap', requirePortalApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const data = await loadPortalCollections(admin, req.portalAuth, null);
    return res.json({
      ok: true,
      auth: { session: req.portalAuth.session, user: req.portalAuth.user },
      data,
    });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not load portal data.');
  }
});

router.get('/data/:collection', requirePortalApi, async (req, res) => {
  try {
    const collection = req.params.collection;
    if (!COLLECTIONS.includes(collection)) return fail(res, 404, 'Unknown collection.');
    const admin = requirePortalAdminClient();
    const items = await loadPortalCollections(admin, req.portalAuth, collection);
    return res.json({ ok: true, items });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not load data.');
  }
});

async function getItem(admin, collection, id) {
  const { data, error } = await admin
    .from('portal_items')
    .select('id, data')
    .eq('collection', collection)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const item = data.data && typeof data.data === 'object' ? Object.assign({}, data.data) : {};
  if (!item.id) item.id = data.id;
  return item;
}

async function insertItem(admin, collection, item) {
  const nowIso = new Date().toISOString();
  const { error } = await admin.from('portal_items').insert({
    collection,
    id: item.id,
    data: item,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) {
    if (error.code === '23505') throw portalError('An item with this ID already exists.', 409);
    throw portalError(error.message || 'Could not save item.', 400);
  }
  return item;
}

async function updateItemRow(admin, collection, id, item) {
  const { data, error } = await admin
    .from('portal_items')
    .update({ data: item, updated_at: new Date().toISOString() })
    .eq('collection', collection)
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) throw portalError(error.message || 'Could not update item.', 400);
  if (!data) throw portalError('Item not found.', 404);
  return item;
}

function buildClub(body, existing, user) {
  const src = Object.assign({}, existing || {}, body || {});
  const name = cleanText(src.name, 70);
  const handleRaw = cleanText(src.handle, 40).replace(/^@+/, '').replace(/[^A-Za-z0-9_.-]/g, '');
  const cat = String(src.cat || '').toLowerCase() === 'cultural' ? 'cultural' : 'technical';
  const does = cleanText(src.does, 300);
  const specialty = cleanText(src.specialty, 140);
  const role = cleanText(src.role, 160);
  if (!name || !handleRaw || !does || !specialty || !role) {
    throw portalError('Fill in the club name, handle, what it does, specialty and campus role.', 400);
  }
  const membersIn = Array.isArray(src.members) ? src.members.slice(0, 20) : [];
  const members = [];
  for (const m of membersIn) {
    const mName = cleanText(m && m.name, 60);
    if (!mName) continue;
    members.push({
      name: mName,
      role: cleanText(m && m.role, 60) || (members.length === 0 ? 'Club Leader' : 'Core Member'),
      photoUrl: sanitizePhotoUrl(m && m.photoUrl),
    });
  }
  if (!members.length) throw portalError('Add at least one club leader or core team member.', 400);

  const now = Date.now();
  if (existing) {
    return Object.assign({}, existing, {
      name,
      handle: `@${handleRaw}`,
      cat,
      does,
      specialty,
      role,
      members,
      requests: Array.isArray(existing.requests) ? existing.requests : [],
      updatedAt: now,
      updatedBy: displayNameOf(user),
    });
  }
  return {
    id: safeItemId(body && body.id, 'club'),
    name,
    handle: `@${handleRaw}`,
    cat,
    does,
    specialty,
    role,
    members,
    requests: [],
    createdAt: now,
    createdBy: displayNameOf(user),
  };
}

function buildFaculty(body, existing, user) {
  const src = Object.assign({}, existing || {}, body || {});
  const name = cleanText(src.name, 80);
  const usernameRaw = cleanText(src.username, 40).replace(/^@+/, '').replace(/[^A-Za-z0-9_.-]/g, '').toLowerCase();
  const dept = cleanText(src.dept, 60);
  const role = cleanText(src.role, 60);
  if (!name || !dept || !role) throw portalError('Name, department and designation are required.', 400);
  const username = `@${usernameRaw || user.username || 'faculty'}`;
  const rec = {
    id: existing ? existing.id : safeItemId(body && body.id, `fac`),
    ownerId: existing ? existing.ownerId : (body && typeof body.ownerId === 'string' && body.ownerId === user.id ? body.ownerId : user.id),
    name,
    username,
    dept,
    role,
    linkedin: sanitizeHttpUrl(src.linkedin, 500),
    github: sanitizeHttpUrl(src.github, 500),
    social: sanitizeHttpUrl(src.social, 500),
    resumeName: cleanText(src.resumeName, 100),
    updatedAt: Date.now(),
  };
  if (!rec.ownerId) rec.ownerId = user.id;
  return rec;
}

function buildNotice(body, existing, user) {
  const src = Object.assign({}, existing || {}, body || {});
  const title = cleanText(src.title, 160);
  const bodyText = cleanMultiline(src.body, 3000);
  if (!title || !bodyText) throw portalError('Enter a notice title and details.', 400);
  const cat = ['Circular', 'Exam', 'Event'].includes(src.cat) ? src.cat : 'Circular';
  const status = ['Ongoing', 'Upcoming'].includes(src.status) ? src.status : 'Ongoing';
  if (existing) {
    return Object.assign({}, existing, {
      title,
      cat,
      status,
      body: bodyText,
      fileName: cleanText(src.fileName, 100),
    });
  }
  return {
    id: safeItemId(body && body.id, 'notice'),
    title,
    cat,
    status,
    body: bodyText,
    fileName: cleanText(src.fileName, 100),
    createdAt: Date.now(),
    createdBy: displayNameOf(user),
  };
}

function buildRecording(body, existing, user) {
  const src = Object.assign({}, existing || {}, body || {});
  const title = cleanText(src.title, 160);
  if (!title) throw portalError('Enter a session or event title.', 400);
  const allowedCats = ['Event Video', 'Podcast', 'Workshop', 'Academic', 'Cultural'];
  const cat = allowedCats.includes(src.cat) ? src.cat : 'Workshop';
  const type = ['podcast', 'academic', 'cultural'].includes(src.type)
    ? src.type
    : cat === 'Podcast'
      ? 'podcast'
      : cat === 'Workshop' || cat === 'Academic'
        ? 'academic'
        : 'cultural';
  const dur = cleanText(src.dur, 20);
  const fileName = cleanText(src.fileName, 140);
  const fileSize = Math.max(0, Math.min(Number(src.fileSize) || 0, 1024 * 1024 * 500));
  if (existing) {
    return Object.assign({}, existing, { title, cat, type, dur, fileName, fileSize });
  }
  return {
    id: safeItemId(body && body.id, 'rec'),
    title,
    cat,
    type,
    dur,
    fileName,
    fileSize,
    createdAt: Date.now(),
    by: displayNameOf(user),
    createdBy: displayNameOf(user),
  };
}

function buildStop(body, existing, user) {
  const src = Object.assign({}, existing || {}, body || {});
  const name = cleanText(src.name, 70);
  const desc = cleanText(src.desc, 240);
  const line = ['Academic', 'Student Life', 'Access'].includes(src.line) ? src.line : 'Academic';
  const lat = Number(src.lat);
  const lng = Number(src.lng);
  if (!name || !desc) throw portalError('Enter a stop name and description.', 400);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw portalError('Enter valid coordinates, e.g. 12.88190 and 77.44458.', 400);
  }
  if (existing) {
    return Object.assign({}, existing, {
      name,
      line,
      desc,
      lat,
      lng,
      updatedAt: Date.now(),
      updatedBy: displayNameOf(user),
    });
  }
  return {
    id: safeItemId(body && body.id, 'stop'),
    name,
    line,
    desc,
    lat,
    lng,
    createdAt: Date.now(),
    createdBy: displayNameOf(user),
  };
}

async function buildMessage(admin, body, auth) {
  const user = auth.user;
  const facultyId = cleanText(body && body.facultyId, 80);
  if (!facultyId) throw portalError('Select a faculty member first.', 400);
  const fac = await getItem(admin, 'faculty', facultyId);
  if (!fac) throw portalError('Faculty profile not found.', 404);
  const text = cleanText(body && body.text, 1000);
  if (!text) throw portalError('Message cannot be empty.', 400);
  const id = safeItemId(body && body.id, 'msg');
  const now = Date.now();

  if (user.role === 'student') {
    return {
      id,
      facultyId: fac.id,
      facultyUsername: fac.username || '',
      facultyOwnerId: fac.ownerId || '',
      studentId: user.id,
      studentName: user.fullName,
      studentTempId: user.studentId,
      from: 'student',
      text,
      createdAt: now,
    };
  }

  if (fac.ownerId !== user.id) {
    throw portalError('You can only reply to threads addressed to your own faculty profile.', 403);
  }
  const studentId = cleanText(body && body.studentId, 80);
  const { data: student } = await admin
    .from('portal_accounts')
    .select('id, role, full_name, student_id')
    .eq('id', studentId)
    .maybeSingle();
  if (!student || student.role !== 'student') throw portalError('Student thread not found.', 404);

  return {
    id,
    facultyId: fac.id,
    facultyUsername: fac.username || '',
    facultyOwnerId: fac.ownerId || '',
    studentId: student.id,
    studentName: student.full_name,
    studentTempId: student.student_id,
    from: 'faculty',
    by: displayNameOf(user),
    text,
    createdAt: now,
  };
}

router.post('/data/:collection', requirePortalApi, async (req, res) => {
  try {
    const collection = req.params.collection;
    if (!COLLECTIONS.includes(collection)) return fail(res, 404, 'Unknown collection.');
    const admin = requirePortalAdminClient();
    const auth = req.portalAuth;
    const body = req.body || {};
    let item = null;

    if (collection === 'clubs') {
      if (auth.user.role !== 'staff') return fail(res, 403, 'Staff sign-in is required for this action.');
      item = buildClub(body, null, auth.user);
    } else if (collection === 'faculty') {
      if (auth.user.role !== 'staff') return fail(res, 403, 'Staff sign-in is required for this action.');
      item = buildFaculty(body, null, auth.user);
    } else if (collection === 'notices') {
      if (auth.user.role !== 'staff') return fail(res, 403, 'Staff sign-in is required for this action.');
      item = buildNotice(body, null, auth.user);
    } else if (collection === 'recordings') {
      if (auth.user.role !== 'staff') return fail(res, 403, 'Staff sign-in is required for this action.');
      item = buildRecording(body, null, auth.user);
    } else if (collection === 'stops') {
      if (auth.user.role !== 'staff') return fail(res, 403, 'Staff sign-in is required for this action.');
      item = buildStop(body, null, auth.user);
    } else if (collection === 'messages') {
      item = await buildMessage(admin, body, auth);
    }

    await insertItem(admin, collection, item);
    return res.json({ ok: true, item });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not save item.');
  }
});

router.post('/data/clubs/:id/join', requirePortalStudentApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const club = await getItem(admin, 'clubs', req.params.id);
    if (!club) return fail(res, 404, 'That club is no longer available.');
    const requests = Array.isArray(club.requests) ? club.requests.slice() : [];
    const existing = requests.filter((r) => r && r.userId === req.portalAuth.user.id).pop();
    if (existing && existing.status === 'pending') {
      return fail(res, 409, 'Your request is already pending approval.');
    }
    if (existing && existing.status === 'approved') {
      return fail(res, 409, `You are already a member of ${club.name}.`);
    }
    const request = {
      id: `req-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      userId: req.portalAuth.user.id,
      name: req.portalAuth.user.fullName,
      usn: req.portalAuth.user.studentId,
      note: cleanText((req.body || {}).note, 160),
      status: 'pending',
      createdAt: Date.now(),
    };
    requests.push(request);
    const updated = Object.assign({}, club, { requests });
    await updateItemRow(admin, 'clubs', club.id, updated);
    return res.json({ ok: true, request });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not send join request.');
  }
});

router.patch('/data/clubs/:id/requests/:reqId', requirePortalStaffApi, async (req, res) => {
  try {
    const admin = requirePortalAdminClient();
    const status = (req.body || {}).status;
    if (status !== 'approved' && status !== 'declined') {
      return fail(res, 400, 'Unknown request status.');
    }
    const club = await getItem(admin, 'clubs', req.params.id);
    if (!club) return fail(res, 404, 'Club not found.');
    const requests = Array.isArray(club.requests) ? club.requests.slice() : [];
    const idx = requests.findIndex((r) => r && r.id === req.params.reqId);
    if (idx === -1) return fail(res, 404, 'Join request not found.');
    requests[idx] = Object.assign({}, requests[idx], { status, decidedAt: Date.now() });
    const updated = Object.assign({}, club, { requests });
    await updateItemRow(admin, 'clubs', club.id, updated);
    return res.json({ ok: true, request: requests[idx] });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not update join request.');
  }
});

router.patch('/data/:collection/:id', requirePortalApi, async (req, res) => {
  try {
    const collection = req.params.collection;
    if (!COLLECTIONS.includes(collection)) return fail(res, 404, 'Unknown collection.');
    if (req.portalAuth.user.role !== 'staff') {
      return fail(res, 403, 'Staff sign-in is required for this action.');
    }
    if (collection === 'messages') return fail(res, 405, 'Messages cannot be edited.');
    const admin = requirePortalAdminClient();
    const existing = await getItem(admin, collection, req.params.id);
    if (!existing) return fail(res, 404, 'Item not found.');
    const body = req.body || {};
    let item = null;
    if (collection === 'clubs') item = buildClub(body, existing, req.portalAuth.user);
    else if (collection === 'faculty') item = buildFaculty(body, existing, req.portalAuth.user);
    else if (collection === 'notices') item = buildNotice(body, existing, req.portalAuth.user);
    else if (collection === 'recordings') item = buildRecording(body, existing, req.portalAuth.user);
    else if (collection === 'stops') item = buildStop(body, existing, req.portalAuth.user);
    await updateItemRow(admin, collection, existing.id, item);
    return res.json({ ok: true, item });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not update item.');
  }
});

router.delete('/data/:collection/:id', requirePortalStaffApi, async (req, res) => {
  try {
    const collection = req.params.collection;
    if (!COLLECTIONS.includes(collection)) return fail(res, 404, 'Unknown collection.');
    if (collection === 'messages') return fail(res, 405, 'Messages cannot be deleted.');
    const admin = requirePortalAdminClient();
    const { error } = await admin
      .from('portal_items')
      .delete()
      .eq('collection', collection)
      .eq('id', req.params.id);
    if (error) return fail(res, 500, 'Could not delete item.');
    return res.json({ ok: true });
  } catch (err) {
    return fail(res, err.status || 500, err.message || 'Could not delete item.');
  }
});

module.exports = router;
