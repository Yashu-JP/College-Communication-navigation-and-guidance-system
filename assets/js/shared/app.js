/*
 * 1% NEWS — core app engine (server-backed)
 * ---------------------------------------------------------------------------
 * Responsibilities:
 *   - API client for /api/portal (HttpOnly cookie sessions, credentials included)
 *   - synchronous in-memory cache of collections for page rendering
 *     (hydrated from the server on every page load; writes go through the API)
 *   - first-year activation: class code -> email -> password -> verification code
 *   - sign in / lockout / password reset / staff-only management
 *   - protected page guard + sign-out controls injected into page headers
 *
 * The public surface is exposed as window.DBIT.
 */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var API_BASE = '/api/portal';
  var COLLECTIONS = ['clubs', 'faculty', 'messages', 'recordings', 'notices', 'stops'];
  var DATA_KEYS = {
    clubs: 'dbit.v1.clubs',
    faculty: 'dbit.v1.faculty',
    messages: 'dbit.v1.messages',
    recordings: 'dbit.v1.recordings',
    notices: 'dbit.v1.notices',
    stops: 'dbit.v1.stops'
  };
  var STATE = {
    auth: null,
    pending: null,
    cache: { clubs: [], faculty: [], messages: [], recordings: [], notices: [], stops: [] },
    initPromise: null,
    focusInstalled: false
  };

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

  function cleanDigits(value) {
    return String(value == null ? '' : value).replace(/[^0-9]/g, '');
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

  /* ---------------------------------------------------------------------- */
  /* API client                                                             */
  /* ---------------------------------------------------------------------- */

  function pageRelativePath() {
    try {
      var parts = window.location.pathname.split('/').filter(Boolean);
      if (parts.length >= 2) return parts.slice(-2).join('/');
    } catch (err) { /* ignore */ }
    return '';
  }

  function redirectToLogin(role, extraParams) {
    var params = [];
    var page = pageRelativePath();
    if (page) params.push('next=' + encodeURIComponent(page));
    params.push('role=' + encodeURIComponent(role || 'student'));
    if (extraParams && extraParams.expired) params.push('expired=1');
    window.location.replace('../index.html?' + params.join('&'));
  }

  function apiError(data, status) {
    var err = new Error((data && (data.error || data.message)) || ('Request failed (' + status + ').'));
    err.status = status;
    if (data && typeof data === 'object') {
      ['field', 'locked', 'expired', 'retryIn'].forEach(function (key) {
        if (data[key] !== undefined) err[key] = data[key];
      });
      err.data = data;
    }
    return err;
  }

  function apiRequest(path, options) {
    options = options || {};
    var headers = { Accept: 'application/json' };
    if (options.headers) {
      Object.keys(options.headers).forEach(function (k) { headers[k] = options.headers[k]; });
    }
    var fetchOpts = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: headers
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(options.body);
    }

    return fetch(API_BASE + path, fetchOpts)
      .catch(function () {
        var netErr = new Error('Could not reach the server. Check your connection and try again.');
        netErr.status = 0;
        throw netErr;
      })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          if (text) {
            try { data = JSON.parse(text); }
            catch (err) { data = { ok: false, error: text.slice(0, 200) }; }
          }
          if (!res.ok) {
            var err = apiError(data, res.status);
            if (res.status === 401 && path.indexOf('/auth/') !== 0 && path !== '/bootstrap') {
              STATE.auth = null;
              var pageRole = document.documentElement.getAttribute('data-dbit-role');
              if (pageRole && window.setTimeout) {
                window.setTimeout(function () { redirectToLogin(pageRole, { expired: true }); }, 40);
              }
            }
            throw err;
          }
          return data || { ok: true };
        });
      });
  }

  function authFailure(err) {
    var out = { ok: false, error: (err && err.message) || 'Request failed. Please try again.' };
    if (err) {
      ['field', 'locked', 'expired', 'retryIn'].forEach(function (key) {
        if (err[key] !== undefined) out[key] = err[key];
      });
    }
    return out;
  }

  async function authCall(path, method, body) {
    try {
      return await apiRequest(path, { method: method || 'POST', body: body });
    } catch (err) {
      return authFailure(err);
    }
  }

  function applyAuthPayload(res) {
    if (res && res.auth) {
      STATE.auth = res.auth;
    } else if (res && res.user) {
      STATE.auth = { user: res.user, session: res.session || null };
    } else {
      STATE.auth = null;
    }
    return STATE.auth;
  }

  function clearAuthState() {
    STATE.auth = null;
    STATE.pending = null;
    COLLECTIONS.forEach(function (name) { STATE.cache[name] = []; });
  }

  /* ---------------------------------------------------------------------- */
  /* Server data cache                                                      */
  /* ---------------------------------------------------------------------- */

  function emitDataChange(name) {
    try {
      var key = DATA_KEYS[name] || name;
      if (typeof window.StorageEvent === 'function') {
        window.dispatchEvent(new StorageEvent('storage', { key: key }));
      } else {
        var ev = document.createEvent('Event');
        ev.initEvent('storage', false, false);
        ev.key = key;
        window.dispatchEvent(ev);
      }
    } catch (err) { /* storage events are best-effort */ }
  }

  function setCollection(name, items, notify) {
    if (!Object.prototype.hasOwnProperty.call(STATE.cache, name)) return;
    var list = Array.isArray(items) ? items : [];
    STATE.cache[name] = list;
    if (notify) emitDataChange(name);
  }

  var data = {
    list: function (name) {
      if (!Object.prototype.hasOwnProperty.call(STATE.cache, name)) return [];
      return STATE.cache[name].slice();
    }
  };

  var dataApi = {
    refresh: async function (name) {
      if (COLLECTIONS.indexOf(name) === -1) throw new Error('Unknown collection.');
      var res = await apiRequest('/data/' + encodeURIComponent(name));
      setCollection(name, res.items, true);
      return STATE.cache[name].slice();
    },

    create: async function (name, item) {
      if (COLLECTIONS.indexOf(name) === -1) throw new Error('Unknown collection.');
      var res = await apiRequest('/data/' + encodeURIComponent(name), { method: 'POST', body: item || {} });
      var list = (STATE.cache[name] || []).slice();
      var idx = -1;
      for (var i = 0; i < list.length; i++) {
        if (list[i] && res.item && list[i].id === res.item.id) { idx = i; break; }
      }
      if (res.item) {
        if (idx >= 0) list[idx] = res.item;
        else list.push(res.item);
        setCollection(name, list, true);
      }
      return res.item;
    },

    update: async function (name, id, patch) {
      if (COLLECTIONS.indexOf(name) === -1) throw new Error('Unknown collection.');
      var res = await apiRequest('/data/' + encodeURIComponent(name) + '/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: patch || {}
      });
      var list = (STATE.cache[name] || []).slice();
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === id && res.item) { list[i] = res.item; break; }
      }
      setCollection(name, list, true);
      return res.item;
    },

    remove: async function (name, id) {
      if (COLLECTIONS.indexOf(name) === -1) throw new Error('Unknown collection.');
      await apiRequest('/data/' + encodeURIComponent(name) + '/' + encodeURIComponent(id), { method: 'DELETE' });
      var list = (STATE.cache[name] || []).filter(function (x) { return !x || x.id !== id; });
      setCollection(name, list, true);
    },

    joinClub: async function (clubId, note) {
      var res = await apiRequest('/data/clubs/' + encodeURIComponent(clubId) + '/join', {
        method: 'POST',
        body: { note: note || '' }
      });
      await dataApi.refresh('clubs');
      return res.request;
    },

    decideClubRequest: async function (clubId, reqId, status) {
      var res = await apiRequest(
        '/data/clubs/' + encodeURIComponent(clubId) + '/requests/' + encodeURIComponent(reqId),
        { method: 'PATCH', body: { status: status } }
      );
      await dataApi.refresh('clubs');
      return res.request;
    }
  };

  var refreshInFlight = false;

  async function refreshCollections() {
    if (!STATE.auth || !STATE.auth.user || refreshInFlight) return;
    refreshInFlight = true;
    try {
      var results = await Promise.all(
        COLLECTIONS.map(function (name) {
          return apiRequest('/data/' + encodeURIComponent(name)).then(
            function (res) { return { name: name, items: res.items }; },
            function () { return null; }
          );
        })
      );
      results.forEach(function (result) {
        if (result) setCollection(result.name, result.items, true);
      });
    } finally {
      refreshInFlight = false;
    }
  }

  function installFocusRefresh() {
    if (STATE.focusInstalled) return;
    STATE.focusInstalled = true;
    window.addEventListener('focus', function () { refreshCollections(); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshCollections();
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Init, sessions, auth state                                             */
  /* ---------------------------------------------------------------------- */

  function init() {
    if (!STATE.initPromise) STATE.initPromise = doInit();
    return STATE.initPromise;
  }

  async function doInit() {
    var pageRole = document.documentElement.getAttribute('data-dbit-role');
    if (pageRole) {
      try {
        var boot = await apiRequest('/bootstrap');
        applyAuthPayload(boot);
        if (boot && boot.data) {
          COLLECTIONS.forEach(function (name) {
            STATE.cache[name] = Array.isArray(boot.data[name]) ? boot.data[name] : [];
          });
        }
      } catch (err) {
        if (err.status !== 401) console.error('[DBIT] bootstrap failed', err);
        clearAuthState();
      }
    } else {
      try {
        var sessionRes = await apiRequest('/auth/session');
        applyAuthPayload(sessionRes);
      } catch (err) {
        console.error('[DBIT] session check failed', err);
        clearAuthState();
      }
    }

    if (STATE.auth && STATE.auth.user && pageRole) installFocusRefresh();
    return true;
  }

  function getSession() {
    if (!STATE.auth || !STATE.auth.user) return null;
    return STATE.auth;
  }

  async function signIn(identifier, password) {
    var res = await authCall('/auth/signin', 'POST', { identifier: identifier, password: password });
    if (res.ok) applyAuthPayload(res);
    return res;
  }

  async function signOut() {
    clearAuthState();
    try {
      await apiRequest('/auth/signout', { method: 'POST', body: {} });
    } catch (err) { /* local state is already cleared */ }
    return { ok: true };
  }

  function requireStaff() {
    var auth = getSession();
    if (!auth || !auth.user || auth.user.role !== 'staff') {
      throw new Error('Staff sign-in is required for this action.');
    }
    return auth;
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
      email: p.email || '',
      step: p.step,
      expiresAt: p.expiresAt,
      otpExpiresAt: p.otpExpiresAt || 0
    };
  }

  function getPending() {
    return STATE.pending;
  }

  async function beginActivation(input) {
    input = input || {};
    var res = await authCall('/auth/activation/begin', 'POST', {
      classCode: input.classCode,
      fullName: input.fullName,
      branch: input.branch,
      section: input.section,
      email: input.email
    });
    if (res.ok) STATE.pending = res.pending || null;
    return res;
  }

  async function setActivationPassword(password) {
    var res = await authCall('/auth/activation/password', 'POST', { password: password });
    if (res.ok) STATE.pending = res.pending || STATE.pending;
    return res;
  }

  async function resendOtp() {
    var res = await authCall('/auth/activation/resend', 'POST', {});
    if (res.ok) STATE.pending = res.pending || STATE.pending;
    return res;
  }

  async function restartPasswordStep() {
    var res = await authCall('/auth/activation/restart', 'POST', {});
    if (res.ok) STATE.pending = res.pending || null;
    return res;
  }

  async function loadActivation() {
    var res = await authCall('/auth/activation', 'GET');
    if (res.ok) STATE.pending = res.pending || null;
    return res;
  }

  function cancelActivation() {
    STATE.pending = null;
    return apiRequest('/auth/activation/cancel', { method: 'POST', body: {} }).catch(function () { return { ok: true }; });
  }

  async function verifyOtp(codeInput) {
    var res = await authCall('/auth/activation/verify', 'POST', { code: cleanDigits(codeInput) });
    if (res.ok) {
      STATE.pending = null;
      applyAuthPayload(res);
    }
    return res;
  }

  async function resetPasswordWithCode(input) {
    input = input || {};
    return authCall('/auth/reset-password', 'POST', {
      studentId: input.studentId,
      code: input.code,
      newPassword: input.newPassword
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Staff / admin operations                                               */
  /* ---------------------------------------------------------------------- */

  async function adminListStudents() {
    var res = await apiRequest('/admin/students');
    return Array.isArray(res.students) ? res.students : [];
  }

  async function adminGenerateResetCode(userId) {
    return apiRequest('/admin/students/' + encodeURIComponent(userId) + '/reset-code', {
      method: 'POST',
      body: {}
    });
  }

  async function adminSetStudentStatus(userId, status) {
    return apiRequest('/admin/students/' + encodeURIComponent(userId) + '/status', {
      method: 'PATCH',
      body: { status: status }
    });
  }

  async function adminDeleteStudent(userId) {
    return apiRequest('/admin/students/' + encodeURIComponent(userId), { method: 'DELETE' });
  }

  async function adminListClassCodes() {
    var res = await apiRequest('/admin/class-codes');
    return Array.isArray(res.classCodes) ? res.classCodes : [];
  }

  async function adminCreateClassCode(input) {
    return apiRequest('/admin/class-codes', { method: 'POST', body: input || {} });
  }

  async function adminUpdateClassCode(id, patch) {
    return apiRequest('/admin/class-codes/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: patch || {}
    });
  }

  async function adminDeleteClassCode(id) {
    return apiRequest('/admin/class-codes/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  /* ---------------------------------------------------------------------- */
  /* Route guard, header chrome, logout                                     */
  /* ---------------------------------------------------------------------- */

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  var portalLogin = '../index.html';
  var roleHomes = { student: '../student-home/StudentHome.html', staff: '../admin-panel/AdminPanel.html' };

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
      redirectToLogin(role || 'student', { expired: true });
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
    var destRole = role === 'staff' ? 'staff' : 'student';
    signOut().then(function () {
      window.location.replace(portalLogin + '?loggedout=1&role=' + encodeURIComponent(destRole));
    });
  });

  /* ---------------------------------------------------------------------- */
  /* Public API                                                             */
  /* ---------------------------------------------------------------------- */

  var api = {
    version: '2.0.0',
    config: CFG,
    storageKeys: DATA_KEYS,
    init: init,
    getSession: getSession,
    signIn: signIn,
    signOut: signOut,
    requireStaff: requireStaff,
    getPageAuth: getPageAuth,

    beginActivation: beginActivation,
    loadActivation: loadActivation,
    setActivationPassword: setActivationPassword,
    resendOtp: resendOtp,
    verifyOtp: verifyOtp,
    restartPasswordStep: restartPasswordStep,
    cancelActivation: cancelActivation,
    getPending: function () { return pendingPublic(getPending()); },
    resetPasswordWithCode: resetPasswordWithCode,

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

    api: dataApi,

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
      cleanText: cleanText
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
      cleanText: cleanText,
      cleanDigits: cleanDigits
    }
  };

  window.DBIT = api;

  // Start hydrating session/data immediately so pages can await DBIT.init().
  init().catch(function (err) {
    console.error('[DBIT] startup failed', err);
  });
})();
