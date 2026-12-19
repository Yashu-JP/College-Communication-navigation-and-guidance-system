/*
 * 1% NEWS — core app engine (client-side demo)
 * ---------------------------------------------------------------------------
 * Responsibilities:
 *   - local data store (localStorage with an in-memory fallback)
 *   - PBKDF2-SHA256 password hashing (Web Crypto)
 *   - first-year activation: class code -> password -> verification code
 *   - sign in / lockout / sessions / admin-assisted password reset
 *   - staff-only class code and first-year account management
 *   - protected page guard + sign-out controls injected into page headers
 *
 * The public surface is exposed as window.DBIT. Keep all storage keys and
 * method names here so this module can later be replaced by real API calls.
 */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var SCHEMA = 1;
  var K = {
    meta: 'dbit.v1.meta',
    users: 'dbit.v1.users',
    classes: 'dbit.v1.classes',
    sessions: 'dbit.v1.sessions',
    current: 'dbit.session.v1',
    pending: 'dbit.pending.v1',
    clubs: 'dbit.v1.clubs',
    faculty: 'dbit.v1.faculty',
    messages: 'dbit.v1.messages',
    recordings: 'dbit.v1.recordings',
    notices: 'dbit.v1.notices',
    stops: 'dbit.v1.stops'
  };

  /* ---------------------------------------------------------------------- */
  /* Storage                                                                */
  /* ---------------------------------------------------------------------- */

  var memory = {};
  var storageOk = true;

  try {
    var probe = '__dbit_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
  } catch (err) {
    storageOk = false;
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined) {
        return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : fallback;
      }
      return JSON.parse(raw);
    } catch (err) {
      return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : fallback;
    }
  }

  function writeJSON(key, value) {
    memory[key] = value;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      storageOk = true;
    } catch (err) {
      storageOk = false;
      // Keep working for this page even if storage is blocked or full.
    }
  }

  function removeKey(key) {
    delete memory[key];
    try { window.localStorage.removeItem(key); } catch (err) { /* ignore */ }
  }

  var memPending = null;

  function readPendingRaw() {
    try {
      var raw = window.sessionStorage.getItem(K.pending);
      if (raw) return JSON.parse(raw);
    } catch (err) { /* ignore */ }
    return memPending;
  }

  function writePendingRaw(value) {
    memPending = value || null;
    try {
      if (value) window.sessionStorage.setItem(K.pending, JSON.stringify(value));
      else window.sessionStorage.removeItem(K.pending);
    } catch (err) { /* ignore */ }
  }

  /* ---------------------------------------------------------------------- */
  /* Basic utilities                                                        */
  /* ---------------------------------------------------------------------- */

  function cleanText(value, max) {
    return String(value == null ? '' : value)
      .replace(/\u0000/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max || 160);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function randomHex(bytes) {
    var out = '';
    if (window.crypto && window.crypto.getRandomValues) {
      var arr = new Uint8Array(bytes);
      window.crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) out += ('0' + arr[i].toString(16)).slice(-2);
      return out;
    }
    for (var j = 0; j < bytes * 2; j++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  function randomDigits(length) {
    var out = '';
    if (window.crypto && window.crypto.getRandomValues) {
      var arr = new Uint32Array(length);
      window.crypto.getRandomValues(arr);
      for (var i = 0; i < length; i++) out += String(arr[i] % 10);
      return out;
    }
    for (var j = 0; j < length; j++) out += String(Math.floor(Math.random() * 10));
    return out;
  }

  function randomToken(length) {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    if (window.crypto && window.crypto.getRandomValues) {
      var arr = new Uint8Array(length);
      window.crypto.getRandomValues(arr);
      for (var i = 0; i < length; i++) out += alphabet[arr[i] % alphabet.length];
      return out;
    }
    for (var j = 0; j < length; j++) out += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    return out;
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += ('0' + bytes[i].toString(16)).slice(-2);
    return out;
  }

  function hexToBytes(hex) {
    var clean = String(hex || '').replace(/[^0-9a-f]/gi, '');
    var len = Math.floor(clean.length / 2);
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
    return out;
  }

  function timingSafeEqual(a, b) {
    a = String(a || '');
    b = String(b || '');
    if (a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function formatDate(ts) {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (err) { return '—'; }
  }

  function formatDateTime(ts) {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (err) { return '—'; }
  }

  function timeAgo(ts) {
    var diff = Date.now() - Number(ts || 0);
    if (!ts || diff < 0) return 'just now';
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    var days = Math.floor(hrs / 24);
    if (days < 7) return days + 'd ago';
    return formatDate(ts);
  }

  function toast(message, tone) {
    if (typeof document === 'undefined') return;
    var el = document.querySelector('.dbit-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'dbit-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.setAttribute('data-tone', tone || 'info');
    el.classList.add('is-visible');
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(function () { el.classList.remove('is-visible'); }, 2600);
  }

  function copyText(text) {
    var value = String(text == null ? '' : text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).then(function () { return true; }, function () { return fallbackCopy(value); });
    }
    return Promise.resolve(fallbackCopy(value));
  }

  function fallbackCopy(value) {
    try {
      var area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch (err) { return false; }
  }

  function setBusy(button, busy, busyText) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.classList.add('dbit-busy');
      if (busyText) button.textContent = busyText;
    } else {
      button.disabled = false;
      button.classList.remove('dbit-busy');
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Labels & validation                                                    */
  /* ---------------------------------------------------------------------- */

  var branches = CFG.branches || [
    { code: 'CSE', label: 'Computer Science & Engineering (CSE)' },
    { code: 'OTHER', label: 'Other / not sure yet' }
  ];
  var sections = CFG.sections || ['A', 'B', 'C', 'D', ''];

  function branchLabel(code) {
    for (var i = 0; i < branches.length; i++) if (branches[i].code === code) return branches[i].label;
    return code || '—';
  }

  function branchShort(code) {
    return code ? (code === 'OTHER' ? 'First Year' : code) : '—';
  }

  function sectionText(section) {
    return section ? 'Section ' + section : 'Section not assigned';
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
    var name = cleanText(fullName, 80);
    if (name.length < 2) return 'Enter your full name as it appears on your admission records.';
    if (name.length > 60) return 'Name is too long. Use the name on your admission records.';
    var namePattern = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
    try {
      if (!namePattern.test(name)) return 'Use letters, spaces, dots, apostrophes or hyphens only.';
    } catch (err) {
      if (!/^[A-Za-z][A-Za-z .'-]*$/.test(name)) return 'Use letters, spaces, dots, apostrophes or hyphens only.';
    }
    return '';
  }

  function validatePassword(password) {
    var minLen = (CFG.password && CFG.password.minLength) || 8;
    var maxLen = (CFG.password && CFG.password.maxLength) || 128;
    var pw = String(password == null ? '' : password);
    if (pw.length < minLen) return 'Use at least ' + minLen + ' characters.';
    if (pw.length > maxLen) return 'Password is too long (maximum ' + maxLen + ' characters).';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Include at least one letter and one number.';
    return '';
  }

  function normalizeClassInput(value) {
    return String(value == null ? '' : value).trim().toUpperCase().replace(/\s+/g, '');
  }

  function normalizeClassDisplay(value) {
    return normalizeClassInput(value).replace(/[^A-Z0-9-]/g, '');
  }

  function normalizeSection(value) {
    var s = String(value == null ? '' : value).trim().toUpperCase();
    if (sections.indexOf(s) === -1) return null;
    return s;
  }

  function validBranch(code) {
    for (var i = 0; i < branches.length; i++) if (branches[i].code === code) return true;
    return false;
  }

  /* ---------------------------------------------------------------------- */
  /* Hashing                                                                */
  /* ---------------------------------------------------------------------- */

  function subtleCrypto() {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Secure password hashing is not available in this browser. Open the app over http://localhost or HTTPS.');
    }
    return window.crypto.subtle;
  }

  async function derivePassword(password, saltHex, iterations) {
    var subtle = subtleCrypto();
    var encoder = new TextEncoder();
    var keyMaterial = await subtle.importKey('raw', encoder.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    var bits = await subtle.deriveBits({
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: iterations,
      hash: 'SHA-256'
    }, keyMaterial, 256);
    return bytesToHex(new Uint8Array(bits));
  }

  function iterationCount() {
    return (CFG.password && CFG.password.pbkdf2Iterations) || 150000;
  }

  async function makePasswordRecord(password) {
    var salt = randomHex(16);
    var iterations = iterationCount();
    var hash = await derivePassword(password, salt, iterations);
    return { passwordHash: hash, passwordSalt: salt, passwordIterations: iterations };
  }

  async function checkPassword(password, record) {
    if (!record || !record.passwordSalt || !record.passwordHash) return false;
    var hash = await derivePassword(password, record.passwordSalt, record.passwordIterations || iterationCount());
    return timingSafeEqual(hash, record.passwordHash);
  }

  async function dummyPasswordCheck(password) {
    try {
      await derivePassword(String(password || 'x'), '00112233445566778899aabbccddeeff', iterationCount());
    } catch (err) { /* ignore */ }
  }

  /* ---------------------------------------------------------------------- */
  /* Seeding                                                                */
  /* ---------------------------------------------------------------------- */

  var initPromise = null;

  function init() {
    if (!initPromise) initPromise = doInit();
    return initPromise;
  }

  async function doInit() {
    var meta = readJSON(K.meta, null);
    if (!meta || meta.schema !== SCHEMA) {
      await seedFresh();
    }
    if (readJSON(K.sessions, null) === null) writeJSON(K.sessions, {});
    if (readJSON(K.users, null) === null) writeJSON(K.users, []);
    if (readJSON(K.classes, null) === null) writeJSON(K.classes, []);
    return true;
  }

  async function seedFresh() {
    var now = Date.now();
    var users = [];
    var classes = [];
    var demo = CFG.demo || {};

    if (CFG.demoMode && demo.staff) {
      var staffPw = await makePasswordRecord(demo.staff.password);
      users.push(Object.assign({
        id: 'staff-demo-001',
        role: 'staff',
        email: String(demo.staff.email || '').toLowerCase(),
        username: String(demo.staff.username || 'faculty').toLowerCase(),
        displayName: demo.staff.displayName || 'Faculty Coordinator',
        designation: demo.staff.designation || 'Faculty Coordinator',
        department: demo.staff.department || 'First Year',
        status: 'active',
        createdAt: now,
        activatedAt: now,
        lastLoginAt: 0,
        failedAttempts: 0,
        lockouts: 0,
        lockedUntil: 0,
        seeded: true
      }, staffPw));
    }

    if (CFG.demoMode && demo.student) {
      var studentPw = await makePasswordRecord(demo.student.password);
      var sName = cleanText(demo.student.fullName, 60);
      users.push(Object.assign({
        id: 'stu-demo-0001',
        role: 'student',
        studentId: demo.student.studentId,
        fullName: sName,
        nameKey: nameKeyOf(sName),
        branch: demo.student.branch || 'CSE',
        section: demo.student.section || '',
        dupKey: dupKeyOf(sName, demo.student.branch || 'CSE', demo.student.section || ''),
        status: 'active',
        officialEmail: '',
        phone: '',
        createdAt: now,
        activatedAt: now,
        lastLoginAt: 0,
        failedAttempts: 0,
        lockouts: 0,
        lockedUntil: 0,
        seeded: true
      }, studentPw));
    }

    if (CFG.demoMode && demo.classCode) {
      var code = normalizeClassDisplay(demo.classCode.code || 'DBIT-FY26');
      classes.push({
        id: 'cls-demo-001',
        code: code,
        codeCompact: cleanCode(code),
        label: demo.classCode.label || 'First-Year demo class',
        branch: demo.classCode.branch || 'ANY',
        active: true,
        uses: 0,
        maxUses: null,
        expiresAt: null,
        createdAt: now,
        createdBy: 'staff-demo-001',
        seeded: true
      });
    }

    writeJSON(K.users, users);
    writeJSON(K.classes, classes);
    writeJSON(K.sessions, {});
    writeJSON(K.meta, { schema: SCHEMA, seededAt: now, demoMode: !!CFG.demoMode });
    if (!CFG.demoMode) {
      // No demo accounts: start with empty content collections too.
      writeJSON(K.clubs, []);
      writeJSON(K.faculty, []);
      writeJSON(K.messages, []);
      writeJSON(K.recordings, []);
      writeJSON(K.notices, []);
      writeJSON(K.stops, []);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Users & sessions                                                       */
  /* ---------------------------------------------------------------------- */

  function publicUser(u) {
    if (!u) return null;
    if (u.role === 'staff') {
      return {
        id: u.id,
        role: 'staff',
        email: u.email,
        username: u.username,
        displayName: u.displayName,
        designation: u.designation,
        department: u.department,
        status: u.status
      };
    }
    return {
      id: u.id,
      role: 'student',
      studentId: u.studentId,
      fullName: u.fullName,
      branch: u.branch,
      section: u.section || '',
      officialEmail: u.officialEmail || '',
      phone: u.phone || '',
      status: u.status,
      createdAt: u.createdAt,
      activatedAt: u.activatedAt,
      lastLoginAt: u.lastLoginAt || 0
    };
  }

  function adminUserView(u) {
    var base = publicUser(u);
    if (!base) return null;
    base.lockedUntil = u.lockedUntil || 0;
    base.resetExpiresAt = u.resetExpiresAt || 0;
    base.classCode = u.classCode || '';
    base.seeded = !!u.seeded;
    return base;
  }

  function getSession() {
    var current = readJSON(K.current, null);
    if (!current || typeof current.token !== 'string' || typeof current.userId !== 'string') return null;
    var sessions = readJSON(K.sessions, {}) || {};
    var rec = sessions[current.token];
    var now = Date.now();
    if (!rec || rec.userId !== current.userId || rec.role !== current.role || rec.expiresAt <= now) {
      clearCurrentSession(current.token);
      return null;
    }
    var users = readJSON(K.users, []) || [];
    var raw = null;
    for (var i = 0; i < users.length; i++) if (users[i].id === rec.userId) { raw = users[i]; break; }
    if (!raw || raw.role !== rec.role || raw.status !== 'active') {
      clearCurrentSession(current.token);
      return null;
    }
    return { session: Object.assign({}, rec), user: publicUser(raw) };
  }

  function clearCurrentSession(token) {
    try {
      if (token) {
        var sessions = readJSON(K.sessions, {}) || {};
        delete sessions[token];
        writeJSON(K.sessions, sessions);
      }
    } catch (err) { /* ignore */ }
    removeKey(K.current);
  }

  function createSession(rawUser) {
    var sessions = readJSON(K.sessions, {}) || {};
    var now = Date.now();
    Object.keys(sessions).forEach(function (token) {
      if (!sessions[token] || sessions[token].expiresAt <= now) delete sessions[token];
    });
    var hours = rawUser.role === 'staff'
      ? ((CFG.session && CFG.session.staffHours) || 8)
      : ((CFG.session && CFG.session.studentHours) || 12);
    var token = randomHex(24);
    var rec = { token: token, userId: rawUser.id, role: rawUser.role, createdAt: now, expiresAt: now + hours * 3600 * 1000 };
    sessions[token] = rec;
    writeJSON(K.sessions, sessions);
    var current = { token: token, userId: rawUser.id, role: rawUser.role, expiresAt: rec.expiresAt };
    writeJSON(K.current, current);
    return current;
  }

  function signOut() {
    var current = readJSON(K.current, null);
    clearCurrentSession(current && current.token);
    writePendingRaw(null);
  }

  function requireStaff() {
    var auth = getSession();
    if (!auth || !auth.user || auth.user.role !== 'staff') {
      throw new Error('Staff sign-in is required for this action.');
    }
    return auth;
  }

  /* ---------------------------------------------------------------------- */
  /* Class codes                                                            */
  /* ---------------------------------------------------------------------- */

  function classCodeError(rec) {
    if (!rec) return 'This class code is not valid. Check the code shared by your faculty coordinator.';
    if (!rec.active) return 'This class code has been turned off. Ask your faculty coordinator for the current code.';
    if (rec.expiresAt && Date.now() > rec.expiresAt) return 'This class code has expired. Ask your faculty coordinator for a new one.';
    if (rec.maxUses && (rec.uses || 0) >= rec.maxUses) return 'This class code has reached its limit. Ask your faculty coordinator for a new one.';
    return '';
  }

  function findClassByCode(codeInput) {
    var compact = cleanCode(codeInput);
    if (!compact) return null;
    var classes = readJSON(K.classes, []) || [];
    for (var i = 0; i < classes.length; i++) {
      if (classes[i].codeCompact === compact) return classes[i];
    }
    return null;
  }

  function classDisplay(rec) {
    if (!rec) return null;
    return {
      id: rec.id,
      code: rec.code,
      label: rec.label,
      branch: rec.branch,
      active: !!rec.active,
      uses: rec.uses || 0,
      maxUses: rec.maxUses || null,
      expiresAt: rec.expiresAt || null,
      createdAt: rec.createdAt,
      seeded: !!rec.seeded
    };
  }

  function demoClassHint() {
    if (!CFG.demoMode || !CFG.demo || !CFG.demo.classCode) return null;
    var rec = findClassByCode(CFG.demo.classCode.code);
    if (!rec || classCodeError(rec)) return null;
    return { code: rec.code, label: rec.label };
  }

  /* ---------------------------------------------------------------------- */
  /* First-year activation                                                  */
  /* ---------------------------------------------------------------------- */

  function pendingPublic(p) {
    if (!p) return null;
    return {
      id: p.id,
      classCode: p.classCode,
      classLabel: p.classLabel,
      fullName: p.fullName,
      branch: p.branch,
      section: p.section || '',
      step: p.step,
      expiresAt: p.expiresAt,
      otpExpiresAt: p.otpExpiresAt || 0
    };
  }

  function getPending() {
    var p = readPendingRaw();
    if (!p) return null;
    if (!p.expiresAt || Date.now() > p.expiresAt) {
      writePendingRaw(null);
      return null;
    }
    return p;
  }

  async function beginActivation(input) {
    await init();
    input = input || {};
    var classInput = normalizeClassInput(input.classCode);
    if (!classInput) return { ok: false, field: 'classCode', error: 'Enter the class code shared by your faculty coordinator.' };

    var rec = findClassByCode(classInput);
    var codeErr = classCodeError(rec);
    if (codeErr) return { ok: false, field: 'classCode', error: codeErr };

    var branch = String(input.branch || '').trim().toUpperCase();
    if (!validBranch(branch)) return { ok: false, field: 'branch', error: 'Select your branch.' };

    var section = normalizeSection(input.section);
    if (section === null) section = '';

    var fullName = cleanText(input.fullName, 60);
    var nameErr = validateFullName(fullName);
    if (nameErr) return { ok: false, field: 'fullName', error: nameErr };

    var users = readJSON(K.users, []) || [];
    var dup = dupKeyOf(fullName, branch, section);
    for (var i = 0; i < users.length; i++) {
      if (users[i].role === 'student' && users[i].dupKey === dup) {
        return {
          ok: false,
          field: 'fullName',
          error: 'An account already exists for this name in this branch and section. Sign in if it is yours, or ask faculty to reset or remove that account.'
        };
      }
    }

    var completeMinutes = (CFG.otp && CFG.otp.completeMinutes) || 10;
    var pending = {
      id: 'act-' + randomHex(8),
      classCodeId: rec.id,
      classCode: rec.code,
      classLabel: rec.label,
      fullName: fullName,
      branch: branch,
      section: section,
      step: 'password',
      createdAt: Date.now(),
      expiresAt: Date.now() + completeMinutes * 60 * 1000
    };
    writePendingRaw(pending);
    return { ok: true, pending: pendingPublic(pending) };
  }

  async function deliverOtp(pending) {
    if (CFG.demoMode) {
      return { ok: true, demoCode: pending.otpCode, expiresAt: pending.otpExpiresAt };
    }
    if (typeof window.DBIT_OTP_SENDER === 'function') {
      try {
        await window.DBIT_OTP_SENDER({
          code: pending.otpCode,
          fullName: pending.fullName,
          branch: pending.branch,
          section: pending.section,
          classCode: pending.classCode
        });
        return { ok: true, expiresAt: pending.otpExpiresAt };
      } catch (err) {
        return { ok: false, error: 'We could not send the verification code. Please try again.' };
      }
    }
    return { ok: false, error: 'Verification codes are not configured yet. Please contact your faculty coordinator.' };
  }

  function attachFreshOtp(pending) {
    var otp = CFG.otp || {};
    var len = Math.max(4, Math.min(8, otp.length || 6));
    var now = Date.now();
    pending.otpCode = randomDigits(len);
    pending.otpLength = len;
    pending.otpExpiresAt = now + (otp.ttlSeconds || 600) * 1000;
    pending.otpSentAt = now;
    pending.otpAttempts = 0;
  }

  async function setActivationPassword(password) {
    await init();
    var pending = getPending();
    if (!pending) return { ok: false, error: 'Your activation session has expired. Please start again.' };

    var pwErr = validatePassword(password);
    if (pwErr) return { ok: false, field: 'password', error: pwErr };

    var rec = (readJSON(K.classes, []) || []).filter(function (c) { return c.id === pending.classCodeId; })[0];
    var codeErr = classCodeError(rec);
    if (codeErr) return { ok: false, error: codeErr };

    var pwRecord;
    try {
      pwRecord = await makePasswordRecord(password);
    } catch (err) {
      return { ok: false, error: err.message || 'Could not secure your password. Please try again.' };
    }

    pending.passwordHash = pwRecord.passwordHash;
    pending.passwordSalt = pwRecord.passwordSalt;
    pending.passwordIterations = pwRecord.passwordIterations;
    attachFreshOtp(pending);
    pending.step = 'otp';

    var delivery = await deliverOtp(pending);
    if (!delivery.ok) {
      // Do not strand the student on a verification step they cannot complete.
      pending.step = 'password';
      delete pending.otpCode;
      delete pending.passwordHash;
      delete pending.passwordSalt;
      writePendingRaw(pending);
      return { ok: false, error: delivery.error };
    }

    writePendingRaw(pending);
    return {
      ok: true,
      pending: pendingPublic(pending),
      demoCode: delivery.demoCode,
      expiresAt: pending.otpExpiresAt
    };
  }

  async function resendOtp() {
    await init();
    var pending = getPending();
    if (!pending || pending.step !== 'otp') return { ok: false, error: 'Start activation again to request a new code.' };
    var otp = CFG.otp || {};
    var cooldown = (otp.resendCooldownSeconds || 20) * 1000;
    var wait = (pending.otpSentAt || 0) + cooldown - Date.now();
    if (wait > 0) return { ok: false, error: 'Please wait ' + Math.ceil(wait / 1000) + 's before resending.', retryIn: Math.ceil(wait / 1000) };

    attachFreshOtp(pending);
    var delivery = await deliverOtp(pending);
    if (!delivery.ok) return { ok: false, error: delivery.error };
    writePendingRaw(pending);
    return {
      ok: true,
      pending: pendingPublic(pending),
      demoCode: delivery.demoCode,
      expiresAt: pending.otpExpiresAt
    };
  }

  function restartPasswordStep() {
    var pending = getPending();
    if (!pending) return { ok: false, error: 'Your activation session has expired. Please start again.' };
    pending.step = 'password';
    delete pending.otpCode;
    delete pending.passwordHash;
    delete pending.passwordSalt;
    delete pending.otpExpiresAt;
    writePendingRaw(pending);
    return { ok: true, pending: pendingPublic(pending) };
  }

  function cancelActivation() {
    writePendingRaw(null);
  }

  function nextTempId(users) {
    var yy = String(new Date().getFullYear()).slice(-2);
    var prefix = 'DBIT-FY' + yy + '-';
    var max = 0;
    (users || []).forEach(function (u) {
      if (u.role === 'student' && u.studentId && u.studentId.indexOf(prefix) === 0) {
        var n = parseInt(u.studentId.slice(prefix.length), 10);
        if (!isNaN(n) && n > max) max = n;
      }
    });
    return prefix + ('000' + (max + 1)).slice(-4);
  }

  async function verifyOtp(codeInput) {
    await init();
    var pending = getPending();
    if (!pending) return { ok: false, error: 'Your activation session has expired. Please start again.' };
    if (pending.step !== 'otp' || !pending.otpCode) return { ok: false, error: 'Create your password first.' };

    var otp = CFG.otp || {};
    var now = Date.now();
    if (now > pending.otpExpiresAt) {
      return { ok: false, error: 'This code has expired. Tap "Resend code" to get a new one.', expired: true };
    }
    if ((pending.otpAttempts || 0) >= (otp.maxAttempts || 5)) {
      return { ok: false, error: 'Too many incorrect codes. Start activation again to get a fresh code.', locked: true };
    }

    var entered = cleanDigits(codeInput);
    var expected = cleanDigits(pending.otpCode);
    if (entered.length !== expected.length) {
      return { ok: false, field: 'otp', error: 'Enter the ' + (String(pending.otpLength || expected.length)) + '-digit code.' };
    }
    if (!timingSafeEqual(entered, expected)) {
      pending.otpAttempts = (pending.otpAttempts || 0) + 1;
      writePendingRaw(pending);
      var left = (otp.maxAttempts || 5) - pending.otpAttempts;
      if (left <= 0) return { ok: false, error: 'Too many incorrect codes. Start activation again to get a fresh code.', locked: true };
      return { ok: false, field: 'otp', error: 'Incorrect code. ' + left + ' attempt' + (left === 1 ? '' : 's') + ' remaining.' };
    }

    var classes = readJSON(K.classes, []) || [];
    var rec = classes.filter(function (c) { return c.id === pending.classCodeId; })[0];
    var codeErr = classCodeError(rec);
    if (codeErr) return { ok: false, error: codeErr };

    var users = readJSON(K.users, []) || [];
    var dup = dupKeyOf(pending.fullName, pending.branch, pending.section || '');
    for (var i = 0; i < users.length; i++) {
      if (users[i].role === 'student' && users[i].dupKey === dup) {
        return { ok: false, error: 'An account already exists for this name in this branch and section. Please sign in or contact faculty.' };
      }
    }

    var studentId = nextTempId(users);
    var completedAt = Date.now();
    var newUser = {
      id: 'stu-' + completedAt.toString(36) + '-' + randomHex(3),
      role: 'student',
      studentId: studentId,
      fullName: pending.fullName,
      nameKey: nameKeyOf(pending.fullName),
      branch: pending.branch,
      section: pending.section || '',
      dupKey: dup,
      classCode: rec.code,
      status: 'active',
      officialEmail: '',
      phone: '',
      passwordHash: pending.passwordHash,
      passwordSalt: pending.passwordSalt,
      passwordIterations: pending.passwordIterations,
      createdAt: completedAt,
      activatedAt: completedAt,
      lastLoginAt: completedAt,
      failedAttempts: 0,
      lockouts: 0,
      lockedUntil: 0
    };
    users.push(newUser);
    writeJSON(K.users, users);

    rec.uses = (rec.uses || 0) + 1;
    writeJSON(K.classes, classes);

    writePendingRaw(null);
    var current = createSession(newUser);
    return { ok: true, user: publicUser(newUser), session: current, studentId: studentId };
  }

  /* ---------------------------------------------------------------------- */
  /* Sign in, lockout, recovery                                             */
  /* ---------------------------------------------------------------------- */

  function findUserForIdentifier(identifier) {
    var users = readJSON(K.users, []) || [];
    var text = cleanText(identifier, 120);
    if (!text) return null;
    var lower = text.toLowerCase();

    if (text.indexOf('@') !== -1) {
      for (var i = 0; i < users.length; i++) {
        var u = users[i];
        if (u.role === 'staff' && u.email && u.email.toLowerCase() === lower) return u;
        if (u.role === 'student' && u.officialEmail && u.officialEmail.toLowerCase() === lower) return u;
      }
      return null;
    }

    var compact = cleanIdentifier(text);
    for (var j = 0; j < users.length; j++) {
      var x = users[j];
      if (x.role === 'student' && x.studentId && cleanIdentifier(x.studentId) === compact) return x;
    }
    for (var k = 0; k < users.length; k++) {
      var y = users[k];
      if (y.role === 'staff' && y.username && y.username.toLowerCase() === lower) return y;
    }
    return null;
  }

  function lockSecondsLeft(u) {
    if (!u.lockedUntil || u.lockedUntil <= Date.now()) return 0;
    return Math.ceil((u.lockedUntil - Date.now()) / 1000);
  }

  function formatWait(seconds) {
    if (seconds >= 60) return Math.ceil(seconds / 60) + ' minute' + (seconds > 60 ? 's' : '');
    return seconds + ' second' + (seconds === 1 ? '' : 's');
  }

  async function signIn(identifier, password) {
    await init();
    var idText = cleanText(identifier, 120);
    if (!idText) return { ok: false, field: 'identifier', error: 'Enter your temporary ID, college email, or staff username.' };
    if (!password) return { ok: false, field: 'password', error: 'Enter your password.' };

    var users = readJSON(K.users, []) || [];
    var user = findUserForIdentifier(idText);
    var generic = 'Incorrect ID/email or password.';

    if (!user) {
      await dummyPasswordCheck(password);
      return { ok: false, error: generic };
    }

    var wait = lockSecondsLeft(user);
    if (wait > 0) {
      return { ok: false, locked: true, error: 'Too many incorrect attempts. Try again in ' + formatWait(wait) + '.' };
    }

    var passwordOk = false;
    try {
      passwordOk = await checkPassword(password, user);
    } catch (err) {
      return { ok: false, error: err.message || 'Could not verify password right now.' };
    }

    if (!passwordOk) {
      var loginCfg = CFG.login || {};
      var maxAttempts = loginCfg.maxFailedAttempts || 5;
      var baseLock = (loginCfg.lockoutSeconds || 60) * 1000;
      user.failedAttempts = (user.failedAttempts || 0) + 1;
      var message = generic;
      if (user.failedAttempts >= maxAttempts) {
        var factor = Math.pow(2, Math.min(user.lockouts || 0, 2));
        var lockFor = Math.round((baseLock * factor) / 1000);
        user.lockouts = (user.lockouts || 0) + 1;
        user.failedAttempts = 0;
        user.lockedUntil = Date.now() + lockFor * 1000;
        message = 'Too many incorrect attempts. Try again in ' + formatWait(lockFor) + '.';
      }
      writeJSON(K.users, users);
      return { ok: false, error: message };
    }

    if (user.status !== 'active') {
      return { ok: false, error: 'This account has been disabled. Contact your faculty coordinator.' };
    }

    user.failedAttempts = 0;
    user.lockouts = 0;
    user.lockedUntil = 0;
    user.lastLoginAt = Date.now();
    writeJSON(K.users, users);

    var current = createSession(user);
    return { ok: true, user: publicUser(user), session: current };
  }

  async function resetPasswordWithCode(input) {
    await init();
    input = input || {};
    var sid = cleanIdentifier(input.studentId);
    if (!sid) return { ok: false, field: 'studentId', error: 'Enter your temporary student ID.' };
    var code = cleanDigits(input.code);
    if (!code) return { ok: false, field: 'code', error: 'Enter the reset code from your faculty coordinator.' };
    var pwErr = validatePassword(input.newPassword);
    if (pwErr) return { ok: false, field: 'newPassword', error: pwErr };

    var users = readJSON(K.users, []) || [];
    var user = null;
    for (var i = 0; i < users.length; i++) {
      if (users[i].role === 'student' && users[i].studentId && cleanIdentifier(users[i].studentId) === sid) { user = users[i]; break; }
    }
    var generic = 'Temporary ID or reset code is incorrect.';
    if (!user) return { ok: false, error: generic };
    if (user.status !== 'active') return { ok: false, error: 'This account has been disabled. Contact your faculty coordinator.' };
    if (!user.resetCode || !user.resetExpiresAt || Date.now() > user.resetExpiresAt) {
      return { ok: false, error: 'This reset code has expired or was not requested. Ask faculty for a new code.' };
    }
    if (!timingSafeEqual(cleanDigits(user.resetCode), code)) return { ok: false, error: generic };

    var pwRecord;
    try {
      pwRecord = await makePasswordRecord(input.newPassword);
    } catch (err) {
      return { ok: false, error: err.message || 'Could not secure your new password. Please try again.' };
    }

    user.passwordHash = pwRecord.passwordHash;
    user.passwordSalt = pwRecord.passwordSalt;
    user.passwordIterations = pwRecord.passwordIterations;
    delete user.resetCode;
    delete user.resetExpiresAt;
    user.failedAttempts = 0;
    user.lockouts = 0;
    user.lockedUntil = 0;
    writeJSON(K.users, users);

    // Sign out any existing sessions for this account after a reset.
    var sessions = readJSON(K.sessions, {}) || {};
    var current = readJSON(K.current, null);
    Object.keys(sessions).forEach(function (token) {
      if (sessions[token] && sessions[token].userId === user.id) {
        delete sessions[token];
        if (current && current.token === token) removeKey(K.current);
      }
    });
    writeJSON(K.sessions, sessions);

    return { ok: true, studentId: user.studentId };
  }

  /* ---------------------------------------------------------------------- */
  /* Staff / admin operations                                               */
  /* ---------------------------------------------------------------------- */

  async function adminListStudents() {
    await init();
    requireStaff();
    var users = readJSON(K.users, []) || [];
    return users.filter(function (u) { return u.role === 'student'; })
      .map(adminUserView)
      .sort(function (a, b) { return (b.activatedAt || 0) - (a.activatedAt || 0); });
  }

  async function adminGenerateResetCode(userId) {
    await init();
    requireStaff();
    var users = readJSON(K.users, []) || [];
    var user = null;
    for (var i = 0; i < users.length; i++) if (users[i].id === userId && users[i].role === 'student') { user = users[i]; break; }
    if (!user) throw new Error('Student account not found.');
    if (user.status !== 'active') throw new Error('Enable this account before generating a reset code.');
    var minutes = 15;
    user.resetCode = randomDigits(6);
    user.resetExpiresAt = Date.now() + minutes * 60 * 1000;
    writeJSON(K.users, users);
    return { ok: true, code: user.resetCode, expiresAt: user.resetExpiresAt, minutes: minutes, studentId: user.studentId };
  }

  async function adminSetStudentStatus(userId, status) {
    await init();
    requireStaff();
    if (status !== 'active' && status !== 'revoked') throw new Error('Unknown account status.');
    var users = readJSON(K.users, []) || [];
    var user = null;
    for (var i = 0; i < users.length; i++) if (users[i].id === userId && users[i].role === 'student') { user = users[i]; break; }
    if (!user) throw new Error('Student account not found.');
    if (user.seeded && status !== 'active') throw new Error('The built-in demo student account cannot be disabled.');
    user.status = status;
    if (status === 'revoked') {
      delete user.resetCode;
      delete user.resetExpiresAt;
      var sessions = readJSON(K.sessions, {}) || {};
      var current = readJSON(K.current, null);
      Object.keys(sessions).forEach(function (token) {
        if (sessions[token] && sessions[token].userId === user.id) {
          delete sessions[token];
          if (current && current.token === token) removeKey(K.current);
        }
      });
      writeJSON(K.sessions, sessions);
    }
    writeJSON(K.users, users);
    return { ok: true, user: adminUserView(user) };
  }

  async function adminDeleteStudent(userId) {
    await init();
    requireStaff();
    var users = readJSON(K.users, []) || [];
    var user = null;
    for (var i = 0; i < users.length; i++) if (users[i].id === userId && users[i].role === 'student') { user = users[i]; break; }
    if (!user) throw new Error('Student account not found.');
    if (user.seeded) throw new Error('The built-in demo student account cannot be removed.');
    users = users.filter(function (u) { return u.id !== userId; });
    writeJSON(K.users, users);

    var sessions = readJSON(K.sessions, {}) || {};
    var current = readJSON(K.current, null);
    Object.keys(sessions).forEach(function (token) {
      if (sessions[token] && sessions[token].userId === userId) {
        delete sessions[token];
        if (current && current.token === token) removeKey(K.current);
      }
    });
    writeJSON(K.sessions, sessions);
    return { ok: true };
  }

  async function adminListClassCodes() {
    await init();
    requireStaff();
    return (readJSON(K.classes, []) || []).slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).map(classDisplay);
  }

  async function adminCreateClassCode(input) {
    await init();
    var auth = requireStaff();
    input = input || {};
    var label = cleanText(input.label, 70);
    if (label.length < 2) throw new Error('Give this class a name, e.g. "CSE 1st Sem – Section A".');

    var code = input.code ? normalizeClassDisplay(input.code) : ('DBIT-' + randomToken(6));
    var compact = cleanCode(code);
    if (compact.length < 4) throw new Error('Custom codes need at least 4 letters or numbers.');
    if (compact.length > 24) throw new Error('Custom codes can be at most 24 characters.');

    var classes = readJSON(K.classes, []) || [];
    for (var i = 0; i < classes.length; i++) {
      if (classes[i].codeCompact === compact) throw new Error('That class code already exists. Use a different code.');
    }

    var branch = String(input.branch || 'ANY').trim().toUpperCase();
    if (branch !== 'ANY' && !validBranch(branch)) branch = 'ANY';

    var days = Number(input.expiresInDays);
    var expiresAt = null;
    if (input.expiresInDays !== '' && input.expiresInDays !== null && input.expiresInDays !== undefined && !isNaN(days) && days > 0) {
      expiresAt = Date.now() + Math.min(365, Math.round(days)) * 24 * 3600 * 1000;
    }

    var maxUses = null;
    var rawMax = input.maxUses;
    if (rawMax !== '' && rawMax !== null && rawMax !== undefined) {
      var n = Number(rawMax);
      if (isNaN(n) || n < 1 || Math.floor(n) !== n) throw new Error('Use limit must be a whole number, or leave it empty for unlimited.');
      maxUses = Math.min(5000, n);
    }

    var rec = {
      id: 'cls-' + Date.now().toString(36) + '-' + randomHex(3),
      code: code,
      codeCompact: compact,
      label: label,
      branch: branch,
      active: true,
      uses: 0,
      maxUses: maxUses,
      expiresAt: expiresAt,
      createdAt: Date.now(),
      createdBy: auth.user.id,
      seeded: false
    };
    classes.push(rec);
    writeJSON(K.classes, classes);
    return { ok: true, classCode: classDisplay(rec) };
  }

  async function adminUpdateClassCode(id, patch) {
    await init();
    requireStaff();
    var classes = readJSON(K.classes, []) || [];
    var rec = null;
    for (var i = 0; i < classes.length; i++) if (classes[i].id === id) { rec = classes[i]; break; }
    if (!rec) throw new Error('Class code not found.');
    if (patch && typeof patch.active === 'boolean') rec.active = patch.active;
    if (patch && typeof patch.label === 'string') {
      var label = cleanText(patch.label, 70);
      if (label.length >= 2) rec.label = label;
    }
    writeJSON(K.classes, classes);
    return { ok: true, classCode: classDisplay(rec) };
  }

  async function adminDeleteClassCode(id) {
    await init();
    requireStaff();
    var classes = readJSON(K.classes, []) || [];
    var rec = null;
    for (var i = 0; i < classes.length; i++) if (classes[i].id === id) { rec = classes[i]; break; }
    if (!rec) throw new Error('Class code not found.');
    if (rec.seeded) throw new Error('The demo class code can be switched off but not deleted.');
    classes = classes.filter(function (c) { return c.id !== id; });
    writeJSON(K.classes, classes);
    return { ok: true };
  }

  /* ---------------------------------------------------------------------- */
  /* Generic content collections                                            */
  /* ---------------------------------------------------------------------- */

  var DATA_KEYS = { clubs: K.clubs, faculty: K.faculty, messages: K.messages, recordings: K.recordings, notices: K.notices, stops: K.stops };

  var data = {
    list: function (name) {
      if (!DATA_KEYS[name]) return [];
      var v = readJSON(DATA_KEYS[name], []);
      return Array.isArray(v) ? v : [];
    },
    save: function (name, arr) {
      if (!DATA_KEYS[name]) return;
      writeJSON(DATA_KEYS[name], Array.isArray(arr) ? arr : []);
    },
    add: function (name, item) {
      var arr = data.list(name);
      arr.push(item);
      data.save(name, arr);
      return item;
    },
    update: function (name, id, patch) {
      var arr = data.list(name);
      var found = null;
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === id) { arr[i] = Object.assign({}, arr[i], patch); found = arr[i]; break; }
      }
      if (found) data.save(name, arr);
      return found;
    },
    remove: function (name, id) {
      var arr = data.list(name).filter(function (x) { return x.id !== id; });
      data.save(name, arr);
    }
  };

  /* ---------------------------------------------------------------------- */
  /* Route guard, header chrome, logout                                     */
  /* ---------------------------------------------------------------------- */

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  var portalLogin = '../index.html';
  var roleHomes = { student: '../student-home/StudentHome.html', staff: '../admin-panel/AdminPanel.html' };

  function pageRelativePath() {
    try {
      var parts = window.location.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) return parts.slice(-2).join('/');
    } catch (err) { /* ignore */ }
    return '';
  }

  var resolvePageAuth;
  var pageAuthPromise = new Promise(function (resolve) { resolvePageAuth = resolve; });

  function getPageAuth() { return pageAuthPromise; }

  function makeLogoutButton(role) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-dbit-logout', '');
    btn.setAttribute('aria-label', 'Sign out');
    btn.title = 'Sign out';
    btn.className = 'inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container text-on-surface border border-outline-variant transition-colors hover:bg-tertiary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary shrink-0';
    btn.innerHTML = '<span class="material-symbols-outlined text-title-lg" aria-hidden="true">logout</span>';
    return btn;
  }

  function installHeaderChrome(auth) {
    var header = document.querySelector('body > div > header');
    if (!header || header.dataset.dbitChrome === '1') return;
    header.dataset.dbitChrome = '1';

    if (auth.user.role === 'student') {
      var notif = header.querySelector('button[aria-label="Open campus notifications"]');
      if (notif) {
        var link = document.createElement('a');
        link.href = '../noticeboard/Noticeboard.html';
        link.setAttribute('aria-label', 'Open noticeboard');
        link.title = 'Noticeboard';
        link.className = notif.className;
        link.innerHTML = notif.innerHTML;
        notif.replaceWith(link);
      }
      var brand = header.firstElementChild;
      var actions = document.createElement('div');
      actions.className = 'flex items-center gap-gutter-xs';
      Array.prototype.slice.call(header.children).forEach(function (el) {
        if (el !== brand) actions.appendChild(el);
      });
      actions.appendChild(makeLogoutButton('student'));
      header.appendChild(actions);
      return;
    }

    // Staff pages: reuse an existing "Sign out" link when the page has one.
    var existing = header.querySelector('a[data-dbit-logout-link], a[href*="AdminLogin.html"]');
    if (existing) {
      existing.setAttribute('href', '#');
      existing.setAttribute('role', 'button');
      existing.setAttribute('data-dbit-logout', '');
      return;
    }
    var first = header.firstElementChild;
    var rest = Array.prototype.slice.call(header.children).filter(function (el) { return el !== first; });
    var right = document.createElement('div');
    right.className = 'flex items-center gap-gutter-xs';
    rest.forEach(function (el) { right.appendChild(el); });
    right.appendChild(makeLogoutButton('staff'));
    header.appendChild(right);
  }

  onReady(async function () {
    var role = document.documentElement.getAttribute('data-dbit-role');
    if (!role) {
      resolvePageAuth(null);
      return;
    }

    var auth = null;
    try {
      await init();
      auth = getSession();
    } catch (err) {
      console.error('[DBIT] init failed', err);
    }

    if (!auth) {
      document.documentElement.classList.remove('auth-pending');
      var page = pageRelativePath();
      var params = [];
      if (page) params.push('next=' + encodeURIComponent(page));
      params.push('role=' + encodeURIComponent(role || 'student'));
      window.location.replace(portalLogin + '?' + params.join('&'));
      resolvePageAuth(null);
      return;
    }

    if (auth.user.role !== role) {
      document.documentElement.classList.remove('auth-pending');
      window.location.replace(roleHomes[auth.user.role] || roleHomes.student);
      resolvePageAuth(null);
      return;
    }

    try {
      installHeaderChrome(auth);
    } catch (err) { console.error('[DBIT] header chrome failed', err); }
    document.documentElement.classList.remove('auth-pending');
    resolvePageAuth(auth);
  });

  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-dbit-logout]') : null;
    if (!target) return;
    event.preventDefault();
    var auth = getSession();
    var role = auth && auth.user ? auth.user.role : (document.documentElement.getAttribute('data-dbit-role') || 'student');
    signOut();
    window.location.replace(portalLogin + '?loggedout=1&role=' + encodeURIComponent(role === 'staff' ? 'staff' : 'student'));
  });

  /* ---------------------------------------------------------------------- */
  /* Public API                                                             */
  /* ---------------------------------------------------------------------- */

  var api = {
    version: '1.0.0',
    config: CFG,
    storageOk: storageOk,
    storageKeys: K,
    init: init,
    getSession: getSession,
    signIn: signIn,
    signOut: signOut,
    requireStaff: requireStaff,
    getPageAuth: getPageAuth,

    beginActivation: beginActivation,
    setActivationPassword: setActivationPassword,
    resendOtp: resendOtp,
    verifyOtp: verifyOtp,
    restartPasswordStep: restartPasswordStep,
    cancelActivation: cancelActivation,
    getPending: function () { return pendingPublic(getPending()); },
    resetPasswordWithCode: resetPasswordWithCode,
    demoClassHint: demoClassHint,

    admin: {
      listStudents: adminListStudents,
      generateResetCode: adminGenerateResetCode,
      setStudentStatus: adminSetStudentStatus,
      deleteStudent: adminDeleteStudent,
      listClassCodes: adminListClassCodes,
      createClassCode: adminCreateClassCode,
      updateClassCode: adminUpdateClassCode,
      deleteClassCode: adminDeleteClassCode
    },

    data: data,

    labels: {
      branches: branches,
      sections: sections,
      branchLabel: branchLabel,
      branchShort: branchShort,
      sectionText: sectionText
    },

    validate: {
      password: validatePassword,
      fullName: validateFullName,
      cleanText: cleanText,
      cleanCode: cleanCode,
      cleanIdentifier: cleanIdentifier
    },

    utils: {
      escapeHtml: escapeHtml,
      formatDate: formatDate,
      formatDateTime: formatDateTime,
      timeAgo: timeAgo,
      toast: toast,
      copyText: copyText,
      setBusy: setBusy,
      randomHex: randomHex,
      randomDigits: randomDigits,
      randomToken: randomToken,
      cleanText: cleanText,
      cleanDigits: cleanDigits,
      timingSafeEqual: timingSafeEqual
    }
  };

  window.DBIT = api;

  // Start seeding/hydrating immediately so login pages can await DBIT.init().
  init().catch(function (err) {
    console.error('[DBIT] startup failed', err);
  });
})();
