/*
 * Quick pre-paint route guard for protected pages.
 * This is a UX guard only (prevents a flash of protected content). The
 * authoritative guard lives in assets/js/shared/app.js, which checks the server-style
 * session record and the user account before showing the page.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script) return;

  var role = script.getAttribute('data-role');
  if (!role) return;

  var loginUrl = script.getAttribute('data-login') || '../index.html';
  var html = document.documentElement;
  html.setAttribute('data-dbit-role', role);

  // Hide the page until app.js finishes the authoritative guard.
  html.classList.add('auth-pending');
  window.setTimeout(function () {
    html.classList.remove('auth-pending');
  }, 3000);

  var next = '';
  try {
    var parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) next = parts.slice(-2).join('/');
  } catch (err) { /* ignore */ }

  var session = null;
  try {
    session = JSON.parse(window.localStorage.getItem('dbit.session.v1') || 'null');
  } catch (err) {
    session = null;
  }

  var validShape = session && typeof session.token === 'string' &&
    typeof session.userId === 'string' && typeof session.expiresAt === 'number';

  if (!validShape || session.expiresAt <= Date.now()) {
    try { window.localStorage.removeItem('dbit.session.v1'); } catch (err) { /* ignore */ }
    // One login URL for both portals. `role` opens the right tab and `next`
    // returns the person to the protected page they asked for after sign-in.
    var params = [];
    if (next) params.push('next=' + encodeURIComponent(next));
    if (role) params.push('role=' + encodeURIComponent(role));
    var target = loginUrl;
    if (params.length) target += (target.indexOf('?') === -1 ? '?' : '&') + params.join('&');
    window.location.replace(target);
    return;
  }

  if (session.role !== role) {
    // A signed-in student cannot open staff pages (and vice versa). Send the
    // person to the home of the role they are actually signed in with — never
    // to this page's own data-home, which would redirect back here in a loop.
    var home = session.role === 'staff'
      ? '../admin-panel/AdminPanel.html'
      : '../student-home/StudentHome.html';
    window.location.replace(home);
  }
})();
