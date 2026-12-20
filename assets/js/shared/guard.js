/*
 * Pre-paint route guard for protected pages.
 * ---------------------------------------------------------------------------
 * This script intentionally does not read localStorage or any other value
 * controlled by the browser. Sessions live in server-verified HttpOnly
 * cookies, so the authoritative checks are:
 *   1. the Express page guard (runs before the HTML is served), and
 *   2. assets/js/shared/app.js (verifies /api/portal/auth/session or
 *      /api/portal/bootstrap before revealing the page).
 *
 * Here we only mark the expected role and keep the page hidden until app.js
 * finishes that check, preventing a flash of protected content.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script) return;

  var role = script.getAttribute('data-role');
  if (!role) return;

  var html = document.documentElement;
  html.setAttribute('data-dbit-role', role);

  // Hide the page until app.js finishes the server-verified guard.
  html.classList.add('auth-pending');
  window.setTimeout(function () {
    html.classList.remove('auth-pending');
  }, 8000);
})();
