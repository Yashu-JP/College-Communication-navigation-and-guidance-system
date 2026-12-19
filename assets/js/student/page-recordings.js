/* Student Recordings & Live controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var mediaFilter = 'all';
  var activeRecording = null;

  function mediaTypeOf(r) {
    if (r.type) return r.type;
    var c = String(r.cat || '').toLowerCase();
    if (c.indexOf('podcast') !== -1) return 'podcast';
    if (c.indexOf('workshop') !== -1 || c.indexOf('lecture') !== -1) return 'academic';
    return 'cultural';
  }

  function applyFilter() {
    document.querySelectorAll('.media-card').forEach(function (card) {
      var match = mediaFilter === 'all' || card.dataset.mediaType === mediaFilter;
      card.classList.toggle('hidden', !match);
    });
  }

  window.filterMedia = function (type, activeBtn) {
    mediaFilter = type;
    document.querySelectorAll('.media-filter').forEach(function (b) {
      var isActive = b === activeBtn;
      b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      b.className = isActive
        ? 'media-filter inline-flex items-center px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-lg'
        : 'media-filter inline-flex items-center px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant text-on-surface-variant font-label text-label-lg hover:bg-tertiary-container';
    });
    applyFilter();
  };

  function renderList(recordings) {
    var el = $('recordings-list');
    if (!el) return;
    if (!recordings.length) {
      el.innerHTML = H.emptyCard('podcasts', 'The archive is waiting for its first recording',
        'When faculty publish a lecture, podcast or event replay, it will land here ready to play.');
      return;
    }
    el.innerHTML = recordings.map(function (r) {
      var type = mediaTypeOf(r);
      var meta = [r.cat || 'Recording', r.dur || ''].filter(Boolean).join(' · ');
      return '<article class="media-card rounded-md bg-surface-container border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-md" data-media-type="' + esc(type) + '">' +
        '<button type="button" data-play="' + esc(r.id) + '" class="text-left min-w-0 flex-1 flex flex-col gap-gutter-xs">' +
        '<span class="font-mono text-mono-sm text-primary">' + esc(meta) + '</span>' +
        '<span class="font-title text-title-md text-on-surface">' + esc(r.title) + '</span>' +
        '<span class="font-body text-body-md text-on-surface-variant">' + esc(r.by || 'DBIT') + (r.fileName ? ' · ' + esc(r.fileName) : '') + '</span>' +
        '</button>' +
        '<span class="material-symbols-outlined text-title-lg text-primary shrink-0" aria-hidden="true">play_circle</span>' +
        '</article>';
    }).join('');
    applyFilter();
  }

  function selectRecording(rec) {
    if (!rec) return;
    activeRecording = rec;
    $('player-title').textContent = rec.title;
    $('player-host').textContent = (rec.by || 'DBIT') + ' · ' + (rec.cat || 'Session') + (rec.fileName ? ' · ' + rec.fileName : '');
    $('player-time').textContent = (rec.dur || '00:00') + ' / ' + (rec.dur || '00:00');
    $('player-badge').textContent = 'Selected · ' + (rec.cat || 'Session');

    var btn = $('main-play-btn');
    if (btn) {
      btn.disabled = false;
      btn.className = 'inline-flex items-center justify-center gap-gutter-xs px-gutter-xl py-gutter-sm rounded-full bg-primary text-on-primary font-label text-label-lg hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
      var icon = btn.querySelector('.material-symbols-outlined');
      var label = btn.querySelector('[data-design-text-token]');
      if (icon) icon.textContent = 'play_arrow';
      if (label) label.textContent = 'Play';
    }
    var playerSection = btn ? btn.closest('section') : null;
    var progress = playerSection ? playerSection.querySelector('.bg-primary.h-full') : null;
    if (progress) progress.style.width = '0%';
  }

  H.onReady(async function () {
    var auth = await H.getAuth('student');
    if (!auth) return;

    function refresh() {
      var recordings = DBIT.data.list('recordings').slice().sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      renderList(recordings);
      if (activeRecording) {
        var fresh = H.findById(recordings, activeRecording.id);
        if (!fresh) activeRecording = null;
      }
    }

    $('recordings-list').addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-play]') : null;
      if (!btn) return;
      var rec = H.findById(DBIT.data.list('recordings'), btn.getAttribute('data-play'));
      if (rec) selectRecording(rec);
    });

    var playBtn = $('main-play-btn');
    if (playBtn) {
      playBtn.addEventListener('click', function () {
        if (!activeRecording) return;
        U.toast('Playback needs the stored media file, which this offline demo does not host.');
      });
    }

    refresh();
    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.recordings) refresh();
    });
  });
})();
