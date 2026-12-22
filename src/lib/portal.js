const crypto = require('crypto');
const { promisify } = require('util');
const { parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');
const { createSupabaseAdminClient } = require('./supabase');

const scrypt = promisify(crypto.scrypt);

const SESSION_COOKIE = 'dbit_portal_session';
const ACTIVATION_COOKIE = 'dbit_portal_activation';

const BRANCHES = ['CSE', 'ISE', 'AIML', 'ECE', 'ME', 'CV', 'OTHER'];
const SECTIONS = ['A', 'B', 'C', 'D', ''];
const SESSION_HOURS = { student: 12, staff: 8 };
const LOGIN_CFG = { maxFailedAttempts: 5, lockoutSeconds: 60 };
const OTP_CFG = { length: 6, ttlSeconds: 600, resendCooldownSeconds: 20, maxAttempts: 5 };
const ACTIVATION_MINUTES = 10;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

function portalError(message, status, extra) {
  const err = new Error(message);
  err.status = status || 400;
  if (extra && typeof extra === 'object') Object.assign(err, extra);
  return err;
}

function requirePortalAdminClient() {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw portalError('Server database credentials are not configured.', 503);
  }
  return admin;
}

/* -------------------------------------------------------------------------- */
/* Text / validation helpers                                                  */
/* -------------------------------------------------------------------------- */

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 160);
}

function cleanMultiline(value, max) {
  return String(value == null ? '' : value)
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max || 2000);
}

function cleanCode(value) {
  return String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cleanIdentifier(value) {
  return String(value == null ? '' : value).replace(/[\s-]/g, '').toUpperCase();
}

function cleanDigits(value) {
  return String(value == null ? '' : value).replace(/[^0-9]/g, '');
}

function normalizeEmail(value) {
  const email = cleanText(value, 160).toLowerCase();
  if (!email) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return '';
  return email;
}

function normalizeClassDisplay(value) {
  return String(value == null ? '' : value).trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9-]/g, '');
}

function normalizeSection(value) {
  const s = String(value == null ? '' : value).trim().toUpperCase();
  return SECTIONS.includes(s) ? s : '';
}

function nameKeyOf(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function dupKeyOf(fullName, branch, section) {
  return nameKeyOf(fullName) + '|' + String(branch || '') + '|' + String(section || '');
}

function validateFullName(fullName) {
  const name = cleanText(fullName, 80);
  if (name.length < 2) return 'Enter your full name as it appears on your admission records.';
  if (name.length > 60) return 'Name is too long. Use the name on your admission records.';
  try {
    if (!/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(name)) {
      return 'Use letters, spaces, dots, apostrophes or hyphens only.';
    }
  } catch (err) {
    if (!/^[A-Za-z][A-Za-z .'-]*$/.test(name)) {
      return 'Use letters, spaces, dots, apostrophes or hyphens only.';
    }
  }
  return '';
}

function validatePassword(password) {
  const pw = String(password == null ? '' : password);
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (pw.length > 128) return 'Password is too long (maximum 128 characters).';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Include at least one letter and one number.';
  return '';
}

function safeItemId(raw, prefix) {
  const value = String(raw == null ? '' : raw).trim();
  if (ID_PATTERN.test(value)) return value;
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeHttpUrl(raw, max) {
  const val = String(raw == null ? '' : raw).trim();
  if (!val) return '';
  if (val.length > (max || 500)) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, max || 500);
  } catch (err) {
    return '';
  }
}

function sanitizePhotoUrl(raw) {
  const val = String(raw == null ? '' : raw).trim();
  if (!val) return '';
  if (val.length > 400000) return '';
  if (/^https?:\/\//i.test(val)) return sanitizeHttpUrl(val, 2000);
  if (/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(val)) return val;
  return '';
}

/* -------------------------------------------------------------------------- */
/* Crypto helpers                                                             */
/* -------------------------------------------------------------------------- */

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(String(password), salt, 64);
  return { hash: Buffer.from(derived).toString('hex'), salt };
}

async function verifyPassword(password, hashHex, saltHex) {
  if (!hashHex || !saltHex) return false;
  let expected;
  try {
    expected = Buffer.from(String(hashHex), 'hex');
  } catch (err) {
    return false;
  }
  if (!expected.length) return false;
  const derived = Buffer.from(await scrypt(String(password), String(saltHex), 64));
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

async function dummyPasswordCheck(password) {
  try {
    await scrypt(String(password || 'x'), '00112233445566778899aabbccddeeff', 64);
  } catch (err) {
    /* ignore */
  }
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a == null ? '' : a));
  const bufB = Buffer.from(String(b == null ? '' : b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function randomDigits(length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String(crypto.randomInt(0, 10));
  return out;
}

function randomToken(length) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  return out;
}

/* -------------------------------------------------------------------------- */
/* Serializers (API shapes used by the root portal frontend)                  */
/* -------------------------------------------------------------------------- */

function ms(value) {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

function publicPortalUser(row) {
  if (!row) return null;
  if (row.role === 'staff') {
    return {
      id: row.id,
      role: 'staff',
      email: row.email || '',
      username: row.username || '',
      displayName: row.display_name || row.full_name || 'Faculty Coordinator',
      designation: row.designation || 'Faculty Coordinator',
      department: row.department || 'First Year',
      status: row.status,
    };
  }
  return {
    id: row.id,
    role: 'student',
    studentId: row.student_id,
    fullName: row.full_name,
    branch: row.branch || 'OTHER',
    section: row.section || '',
    officialEmail: row.official_email || '',
    phone: row.phone || '',
    status: row.status,
    createdAt: ms(row.created_at),
    activatedAt: ms(row.activated_at),
    lastLoginAt: ms(row.last_login_at),
  };
}

function adminPortalUserView(row) {
  const base = publicPortalUser(row);
  if (!base) return null;
  base.lockedUntil = ms(row.locked_until);
  base.resetExpiresAt = ms(row.reset_expires_at);
  base.classCode = row.class_code || '';
  base.seeded = Boolean(row.seeded);
  return base;
}

function classDisplay(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    branch: row.branch || 'ANY',
    active: Boolean(row.active),
    uses: row.uses || 0,
    maxUses: row.max_uses || null,
    expiresAt: row.expires_at ? ms(row.expires_at) : null,
    createdAt: ms(row.created_at),
    seeded: Boolean(row.seeded),
  };
}

function pendingPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    classCode: row.class_code || undefined,
    classLabel: row.class_label || undefined,
    fullName: row.full_name,
    branch: row.branch,
    section: row.section || '',
    email: row.contact_email || '',
    step: row.step,
    expiresAt: ms(row.expires_at),
    otpExpiresAt: ms(row.otp_expires_at),
  };
}

/* -------------------------------------------------------------------------- */
/* Cookies & sessions                                                         */
/* -------------------------------------------------------------------------- */

function cookieSecure() {
  return process.env.NODE_ENV === 'production' || process.env.PORTAL_COOKIE_SECURE === 'true';
}

function readCookie(req, name) {
  try {
    const cookies = parseCookieHeader(req.headers.cookie ?? '');
    const found = cookies.find((c) => c.name === name);
    return found ? decodeURIComponent(found.value) : '';
  } catch (err) {
    return '';
  }
}

function appendCookie(res, name, value, options) {
  if (res.headersSent) return;
  const header = serializeCookieHeader(name, value, options);
  if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', header);
  else res.setHeader('Set-Cookie', header);
}

function setSessionCookie(res, token, expiresAtMs) {
  appendCookie(res, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
    maxAge: Math.max(1, Math.floor((expiresAtMs - Date.now()) / 1000)),
  });
}

function setActivationCookie(res, activationId, expiresAtMs) {
  appendCookie(res, ACTIVATION_COOKIE, activationId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
    maxAge: Math.max(1, Math.floor((expiresAtMs - Date.now()) / 1000)),
  });
}

function clearSessionCookie(res) {
  appendCookie(res, SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}

function clearActivationCookie(res) {
  appendCookie(res, ACTIVATION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}

function sessionHoursFor(role) {
  return role === 'staff' ? SESSION_HOURS.staff : SESSION_HOURS.student;
}

async function createPortalSession(admin, account) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + sessionHoursFor(account.role) * 3600 * 1000;
  const { error } = await admin.from('portal_sessions').insert({
    token_hash: sha256Hex(token),
    user_id: account.id,
    role: account.role,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
  });
  if (error) throw portalError(error.message || 'Could not create session.', 500);
  return { token, session: { role: account.role, createdAt: now, expiresAt } };
}

async function attachPortalSession(req, res, next) {
  try {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) {
      req.portalAuth = null;
      return next();
    }
    const admin = createSupabaseAdminClient();
    if (!admin) {
      req.portalAuth = null;
      return next();
    }
    const tokenHash = sha256Hex(token);
    const { data: session, error: sessionErr } = await admin
      .from('portal_sessions')
      .select('token_hash, user_id, role, created_at, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (sessionErr || !session) {
      req.portalAuth = null;
      return next();
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      await admin.from('portal_sessions').delete().eq('token_hash', tokenHash);
      clearSessionCookie(res);
      req.portalAuth = null;
      return next();
    }
    const { data: account, error: accountErr } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('id', session.user_id)
      .maybeSingle();
    if (accountErr || !account || account.status !== 'active' || account.role !== session.role) {
      await admin.from('portal_sessions').delete().eq('token_hash', tokenHash);
      clearSessionCookie(res);
      req.portalAuth = null;
      return next();
    }
    req.portalAuth = {
      account,
      session: {
        role: session.role,
        createdAt: ms(session.created_at),
        expiresAt: ms(session.expires_at),
      },
      user: publicPortalUser(account),
      tokenHash,
    };
    return next();
  } catch (err) {
    console.error('[portal session]', err.message || err);
    req.portalAuth = null;
    return next();
  }
}

function requirePortalApi(req, res, next) {
  if (!req.portalAuth) return res.status(401).json({ ok: false, error: 'Authentication required.' });
  return next();
}

function requirePortalStaffApi(req, res, next) {
  if (!req.portalAuth) return res.status(401).json({ ok: false, error: 'Authentication required.' });
  if (req.portalAuth.user.role !== 'staff') {
    return res.status(403).json({ ok: false, error: 'Staff sign-in is required for this action.' });
  }
  return next();
}

function requirePortalStudentApi(req, res, next) {
  if (!req.portalAuth) return res.status(401).json({ ok: false, error: 'Authentication required.' });
  if (req.portalAuth.user.role !== 'student') {
    return res.status(403).json({ ok: false, error: 'Student sign-in is required for this action.' });
  }
  return next();
}

function portalPageNext(req, fallback) {
  const page = String((req && req.path) || '').replace(/^\/+/, '');
  return encodeURIComponent(page || fallback);
}

function requirePortalStudentPage(req, res, next) {
  if (!req.portalAuth) {
    return res.redirect(`/index.html?next=${portalPageNext(req, 'student-home/StudentHome.html')}&role=student`);
  }
  if (req.portalAuth.user.role !== 'student') {
    return res.redirect('/admin-panel/AdminPanel.html');
  }
  return next();
}

function requirePortalStaffPage(req, res, next) {
  if (!req.portalAuth) {
    return res.redirect(`/index.html?next=${portalPageNext(req, 'admin-panel/AdminPanel.html')}&role=staff`);
  }
  if (req.portalAuth.user.role !== 'staff') {
    return res.redirect('/student-home/StudentHome.html');
  }
  return next();
}

/* -------------------------------------------------------------------------- */
/* OTP delivery                                                               */
/* -------------------------------------------------------------------------- */

async function deliverPortalOtp(payload) {
  const webhookUrl = String(process.env.PORTAL_OTP_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      const token = String(process.env.PORTAL_OTP_WEBHOOK_TOKEN || '').trim();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        console.error('[portal otp] webhook returned', res.status);
        return { ok: false, error: 'We could not send the verification code. Please try again.' };
      }
      return { ok: true };
    } catch (err) {
      console.error('[portal otp] webhook failed:', err.message || err);
      return { ok: false, error: 'We could not send the verification code. Please try again.' };
    } finally {
      clearTimeout(timer);
    }
  }

  const echoSetting = process.env.PORTAL_OTP_ECHO;
  const echoEnabled = process.env.NODE_ENV !== 'production' && (echoSetting !== undefined
    ? String(echoSetting).toLowerCase() === 'true'
    : true);

  if (echoEnabled) {
    console.log(`[portal otp] ${payload.fullName} (${payload.classCode}): ${payload.code}`);
    return { ok: true, echoCode: payload.code };
  }

  return {
    ok: false,
    error: 'Verification codes are not configured yet. Please contact your faculty coordinator.',
  };
}

/* -------------------------------------------------------------------------- */
/* Bootstrap (initial staff account + class code from environment)            */
/* -------------------------------------------------------------------------- */

let bootstrapPromise = null;

/*
 * Creates or synchronises the master staff account. The account is a real
 * portal_accounts row with a salted scrypt password hash. Credentials come
 * from server-only configuration, never from browser code or the database.
 */
async function upsertPortalStaffAccount(admin, options) {
  const opts = options || {};
  const email = String(opts.email || '').trim().toLowerCase();
  const password = String(opts.password || '');

  if (!email && !password) return { ok: false, skipped: true, reason: 'missing' };
  if (!email) return { ok: false, error: 'PORTAL_ADMIN_EMAIL is required.' };
  if (!password) return { ok: false, error: 'PORTAL_ADMIN_PASSWORD is required.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'PORTAL_ADMIN_EMAIL is not a valid email address.' };
  }
  const pwErr = validatePassword(password);
  if (pwErr) return { ok: false, error: `PORTAL_ADMIN_PASSWORD rejected: ${pwErr}` };

  const displayName = cleanText(opts.displayName || 'Faculty Coordinator', 80) || 'Faculty Coordinator';
  const designation = cleanText(opts.designation || 'Faculty Coordinator', 80) || 'Faculty Coordinator';
  const department = cleanText(opts.department || 'First Year', 80) || 'First Year';
  const rawUser = String(opts.username || email.split('@')[0] || 'faculty')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');
  const requestedUsername = rawUser || 'faculty';

  const { data: existing, error: findErr } = await admin
    .from('portal_accounts')
    .select('*')
    .eq('email', email)
    .maybeSingle();
  if (findErr) throw findErr;

  if (existing) {
    if (existing.role !== 'staff') {
      return {
        ok: false,
        error: `An account with email ${email} already exists with role ${existing.role}; refusing to overwrite it.`,
      };
    }

    const passwordMatches = await verifyPassword(password, existing.password_hash, existing.password_salt);
    const patch = {};
    if (!passwordMatches) {
      const pw = await hashPassword(password);
      patch.password_hash = pw.hash;
      patch.password_salt = pw.salt;
      patch.failed_attempts = 0;
      patch.lockouts = 0;
      patch.locked_until = null;
    }
    if (existing.status !== 'active') patch.status = 'active';
    if (existing.display_name !== displayName) patch.display_name = displayName;
    if (existing.full_name !== displayName) patch.full_name = displayName;
    if (existing.designation !== designation) patch.designation = designation;
    if (existing.department !== department) patch.department = department;

    if (!Object.keys(patch).length) {
      return { ok: true, action: 'unchanged', account: existing };
    }

    const { data: updated, error: updateErr } = await admin
      .from('portal_accounts')
      .update(patch)
      .eq('id', existing.id)
      .select('*')
      .single();
    if (updateErr) throw updateErr;
    return {
      ok: true,
      action: passwordMatches ? 'updated' : 'password-reset',
      account: updated,
    };
  }

  let username = requestedUsername;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { data: clash, error: clashErr } = await admin
      .from('portal_accounts')
      .select('id')
      .eq('username', username)
      .maybeSingle();
    if (clashErr) throw clashErr;
    if (!clash) break;
    username = `${requestedUsername}${attempt + 2}`;
  }

  const pw = await hashPassword(password);
  const now = new Date().toISOString();
  const { data: created, error: insertErr } = await admin
    .from('portal_accounts')
    .insert({
      id: `staff-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      role: 'staff',
      email,
      username,
      full_name: displayName,
      display_name: displayName,
      designation,
      department,
      status: 'active',
      password_hash: pw.hash,
      password_salt: pw.salt,
      created_at: now,
      activated_at: now,
      last_login_at: now,
      seeded: false,
    })
    .select('*')
    .single();
  if (insertErr) throw insertErr;
  return { ok: true, action: 'created', account: created };
}

async function runPortalBootstrap(admin) {
  const email = String(process.env.PORTAL_ADMIN_EMAIL || '').trim();
  const password = String(process.env.PORTAL_ADMIN_PASSWORD || '');

  if (email || password) {
    const result = await upsertPortalStaffAccount(admin, {
      email,
      password,
      username: process.env.PORTAL_ADMIN_USERNAME,
      displayName: process.env.PORTAL_ADMIN_DISPLAY_NAME,
      designation: process.env.PORTAL_ADMIN_DESIGNATION,
      department: process.env.PORTAL_ADMIN_DEPARTMENT,
    });
    if (!result.ok) {
      console.warn(`[portal bootstrap] ${result.error || 'staff setup skipped.'}`);
    } else if (result.action !== 'unchanged') {
      console.log(
        `[portal bootstrap] staff account ${result.action}: ${result.account.username} <${result.account.email}>`
      );
    }
  }

  const codeEnv = String(process.env.PORTAL_BOOTSTRAP_CLASS_CODE || '').trim();
  if (codeEnv) {
    const code = normalizeClassDisplay(codeEnv);
    const compact = cleanCode(code);
    if (compact.length < 4 || compact.length > 24) {
      console.warn('[portal bootstrap] PORTAL_BOOTSTRAP_CLASS_CODE must be 4-24 letters/numbers; skipping.');
    } else {
      const { data: existing } = await admin
        .from('portal_class_codes')
        .select('id')
        .eq('code_compact', compact)
        .maybeSingle();
      if (!existing) {
        const branchRaw = String(process.env.PORTAL_BOOTSTRAP_CLASS_BRANCH || 'ANY').trim().toUpperCase();
        const branch = branchRaw === 'ANY' || BRANCHES.includes(branchRaw) ? branchRaw : 'ANY';
        const label = cleanText(process.env.PORTAL_BOOTSTRAP_CLASS_LABEL || 'First-Year class', 70) || 'First-Year class';
        const { error } = await admin.from('portal_class_codes').insert({
          id: `cls-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          code,
          code_compact: compact,
          label,
          branch,
          active: true,
          uses: 0,
          max_uses: null,
          created_at: new Date().toISOString(),
          created_by: 'system',
          seeded: false,
        });
        if (error) console.error('[portal bootstrap] class code setup failed:', error.message);
        else console.log(`[portal bootstrap] created class code ${code}`);
      }
    }
  }
}

async function ensurePortalBootstrap() {
  if (!bootstrapPromise) {
    const admin = createSupabaseAdminClient();
    if (!admin) return;
    bootstrapPromise = runPortalBootstrap(admin).catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  await bootstrapPromise;
}

/* -------------------------------------------------------------------------- */
/* Account helpers                                                            */
/* -------------------------------------------------------------------------- */

async function findAccountForIdentifier(admin, identifier) {
  const text = cleanText(identifier, 120);
  if (!text) return null;
  const lower = text.toLowerCase();

  if (text.includes('@')) {
    const { data, error } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('email', lower)
      .maybeSingle();
    if (error) throw error;
    if (data) return data;
    const { data: studentByEmail, error: studentEmailErr } = await admin
      .from('portal_accounts')
      .select('*')
      .eq('role', 'student')
      .eq('official_email', lower)
      .maybeSingle();
    if (studentEmailErr) throw studentEmailErr;
    return studentByEmail || null;
  }

  const compact = cleanIdentifier(text);
  const { data: student, error: studentErr } = await admin
    .from('portal_accounts')
    .select('*')
    .eq('role', 'student')
    .eq('student_id_compact', compact)
    .maybeSingle();
  if (studentErr) throw studentErr;
  if (student) return student;

  const { data: staff, error: staffErr } = await admin
    .from('portal_accounts')
    .select('*')
    .eq('role', 'staff')
    .eq('username', lower)
    .maybeSingle();
  if (staffErr) throw staffErr;
  return staff || null;
}

async function findDuplicateStudent(admin, dupKey) {
  const { data, error } = await admin
    .from('portal_accounts')
    .select('id')
    .eq('role', 'student')
    .eq('dup_key', dupKey)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function findStudentByEmail(admin, email) {
  if (!email) return null;
  const { data, error } = await admin
    .from('portal_accounts')
    .select('id')
    .eq('role', 'student')
    .eq('official_email', email)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function nextTempStudentId(admin) {
  const yy = String(new Date().getFullYear()).slice(-2);
  const prefix = `DBIT-FY${yy}-`;
  const { data, error } = await admin
    .from('portal_accounts')
    .select('student_id')
    .like('student_id', `${prefix}%`);
  if (error) throw error;
  let max = 0;
  (data || []).forEach((row) => {
    if (!row.student_id || !row.student_id.startsWith(prefix)) return;
    const n = parseInt(row.student_id.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  });
  return prefix + String(max + 1).padStart(4, '0');
}

async function getValidClassCode(admin, rawCode) {
  const compact = cleanCode(rawCode);
  if (!compact) {
    return { error: 'Enter the class code shared by your faculty coordinator.', field: 'classCode' };
  }
  const { data: rec, error } = await admin
    .from('portal_class_codes')
    .select('*')
    .eq('code_compact', compact)
    .maybeSingle();
  if (error) throw error;
  if (!rec) {
    return {
      error: 'This class code is not valid. Check the code shared by your faculty coordinator.',
      field: 'classCode',
    };
  }
  if (!rec.active) {
    return {
      error: 'This class code has been turned off. Ask your faculty coordinator for the current code.',
      field: 'classCode',
    };
  }
  if (rec.expires_at && ms(rec.expires_at) <= Date.now()) {
    return {
      error: 'This class code has expired. Ask your faculty coordinator for a new one.',
      field: 'classCode',
    };
  }
  if (rec.max_uses && (rec.uses || 0) >= rec.max_uses) {
    return {
      error: 'This class code has reached its limit. Ask your faculty coordinator for a new one.',
      field: 'classCode',
    };
  }
  return { rec };
}

function lockSecondsLeft(row) {
  const lockedUntil = ms(row.locked_until);
  if (!lockedUntil || lockedUntil <= Date.now()) return 0;
  return Math.ceil((lockedUntil - Date.now()) / 1000);
}

function formatWait(seconds) {
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} minute${seconds > 60 ? 's' : ''}`;
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

module.exports = {
  SESSION_COOKIE,
  ACTIVATION_COOKIE,
  BRANCHES,
  SECTIONS,
  SESSION_HOURS,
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
  nameKeyOf,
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
  pendingPublic,
  readCookie,
  setSessionCookie,
  setActivationCookie,
  clearSessionCookie,
  clearActivationCookie,
  createPortalSession,
  attachPortalSession,
  requirePortalApi,
  requirePortalStaffApi,
  requirePortalStudentApi,
  requirePortalStudentPage,
  requirePortalStaffPage,
  deliverPortalOtp,
  ensurePortalBootstrap,
  upsertPortalStaffAccount,
  findAccountForIdentifier,
  findDuplicateStudent,
  findStudentByEmail,
  nextTempStudentId,
  getValidClassCode,
  lockSecondsLeft,
  formatWait,
};
