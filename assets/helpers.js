/* Shared helpers for protected page controllers (window.DBITPages). */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function pageFile() {
    try { return (window.location.pathname.split('/').filter(Boolean).pop() || '').toLowerCase(); }
    catch (err) { return ''; }
  }

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  function getAuth(role) {
    var DBIT = window.DBIT;
    if (!DBIT) return Promise.resolve(null);
    return DBIT.getPageAuth().then(function (auth) {
      return auth && auth.user && auth.user.role === role ? auth : null;
    });
  }

  function findById(list, id) {
    for (var i = 0; i < (list || []).length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  function safeHref(url) {
    var s = String(url || '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function safeImage(url) {
    var s = String(url || '').trim();
    return /^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);base64,)/i.test(s) ? s : '';
  }

  function categoryLabel(cat) {
    var c = String(cat || '').toLowerCase();
    if (c === 'technical') return 'Technical';
    if (c === 'cultural') return 'Cultural';
    return String(cat || 'Club');
  }

  function emptyCard(icon, title, text) {
    var DBIT = window.DBIT;
    var esc = DBIT ? DBIT.utils.escapeHtml : function (v) { return String(v == null ? '' : v); };
    return '<div class="rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-xl flex flex-col items-center text-center gap-gutter-xs w-full">' +
      '<span class="material-symbols-outlined text-headline-md text-on-surface-variant" aria-hidden="true">' + esc(icon) + '</span>' +
      '<p class="font-title text-title-md text-on-surface">' + esc(title) + '</p>' +
      '<p class="font-body text-body-md text-on-surface-variant">' + esc(text || '') + '</p>' +
      '</div>';
  }

  // Copy buttons rendered by controllers: <button data-copy="TEXT">.
  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-copy]') : null;
    if (!btn) return;
    var DBIT = window.DBIT;
    if (!DBIT) return;
    var text = btn.getAttribute('data-copy') || '';
    DBIT.utils.copyText(text).then(function (ok) {
      DBIT.utils.toast(ok ? 'Copied: ' + text : 'Copy failed — note it down manually.', ok ? 'success' : 'error');
    });
  });

  window.DBITPages = {
    $: $,
    pageFile: pageFile,
    onReady: onReady,
    getAuth: getAuth,
    findById: findById,
    safeHref: safeHref,
    safeImage: safeImage,
    categoryLabel: categoryLabel,
    emptyCard: emptyCard
  };
})();
