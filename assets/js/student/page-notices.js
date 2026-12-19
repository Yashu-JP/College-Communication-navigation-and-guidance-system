/* Student Noticeboard controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var noticeFilter = 'all';

  window.filterNotices = function (type, activeBtn) {
    noticeFilter = type;
    document.querySelectorAll('.notice-filter').forEach(function (b) {
      var isActive = b === activeBtn;
      b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      b.className = isActive
        ? 'notice-filter inline-flex items-center px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-lg'
        : 'notice-filter inline-flex items-center px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant text-on-surface-variant font-label text-label-lg hover:bg-tertiary-container';
    });
    document.querySelectorAll('.notice-card').forEach(function (card) {
      var match = type === 'all' || card.dataset.noticeType === type;
      card.classList.toggle('hidden', !match);
    });
  };

  H.onReady(async function () {
    var auth = await H.getAuth('student');
    if (!auth) return;

    var el = $('notices-list');
    if (!el) return;

    var notices = DBIT.data.list('notices').slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    if (!notices.length) {
      el.innerHTML = H.emptyCard('campaign', 'All quiet for now',
        'When the college posts a circular or an upcoming event, you’ll see it here first.');
      return;
    }

    el.innerHTML = notices.map(function (n) {
      var status = String(n.status || 'Ongoing');
      var type = status.toLowerCase() === 'upcoming' ? 'upcoming' : 'ongoing';
      return '<article class="notice-card rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs" data-notice-type="' + type + '">' +
        '<div class="flex flex-wrap items-center gap-gutter-xs">' +
        '<span class="font-label text-label-sm px-gutter-sm py-1 rounded-full bg-secondary-container text-on-secondary-container">' + esc(n.cat || 'Notice') + '</span>' +
        '<span class="font-label text-label-sm px-gutter-sm py-1 rounded-full bg-tertiary-container text-on-tertiary-container">' + esc(status) + '</span>' +
        '<span class="font-mono text-mono-sm text-on-surface-variant">' + esc(U.formatDate(n.createdAt)) + '</span>' +
        '</div>' +
        '<h2 class="font-title text-title-lg text-on-surface">' + esc(n.title) + '</h2>' +
        '<p class="font-body text-body-md text-on-surface-variant whitespace-pre-line">' + esc(n.body) + '</p>' +
        (n.fileName ? '<p class="font-label text-label-sm text-on-surface-variant">Attachment: ' + esc(n.fileName) + '</p>' : '') +
        (n.createdBy ? '<p class="font-label text-label-sm text-on-surface-variant">Posted by ' + esc(n.createdBy) + '</p>' : '') +
        '</article>';
    }).join('');

    document.querySelectorAll('.notice-card').forEach(function (card) {
      card.classList.toggle('hidden', noticeFilter !== 'all' && card.dataset.noticeType !== noticeFilter);
    });
  });
})();
