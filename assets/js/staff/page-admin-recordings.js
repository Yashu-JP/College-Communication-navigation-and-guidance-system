/* Admin Recordings controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;

    var listEl = $('ar-list');

    function render() {
      var list = DBIT.data.list('recordings').slice().sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      if (!list.length) {
        listEl.innerHTML = H.emptyCard('podcasts', 'Nothing in the archive yet',
          'Publish a lecture, podcast or event recording and it will appear here — and on every student’s Recordings tab.');
        return;
      }
      listEl.innerHTML = list.map(function (r) {
        var meta = [r.cat || 'Recording', r.dur || '', r.fileName || '', U.formatDate(r.createdAt)].filter(Boolean).join(' · ');
        return '<article class="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-md">' +
          '<div class="min-w-0 flex-1">' +
          '<h3 class="font-title text-title-md text-on-surface">' + esc(r.title) + '</h3>' +
          '<p class="font-mono text-mono-sm text-primary break-words">' + esc(meta) + '</p>' +
          '</div>' +
          '<button type="button" data-action="delete-recording" data-id="' + esc(r.id) + '" class="font-label text-label-sm text-primary hover:underline shrink-0">Delete</button>' +
          '</article>';
      }).join('');
    }

    listEl.addEventListener('click', async function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action="delete-recording"]') : null;
      if (!btn) return;
      if (!window.confirm('Delete this recording from the student archive?')) return;
      try {
        await DBIT.api.remove('recordings', btn.getAttribute('data-id'));
      } catch (err) {
        U.toast(err.message || 'Could not delete recording.', 'error');
        return;
      }
      render();
      U.toast('Recording deleted.', 'success');
    });

    window.publishRecording = async function (e) {
      e.preventDefault();
      if (window.publishRecording._busy) return;
      var sesh = DBIT.getSession();
      if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }
      var title = U.cleanText($('ar-title').value, 100);
      var cat = $('ar-cat').value;
      var dur = U.cleanText($('ar-dur').value, 16);
      var fileInput = $('ar-file');
      var file = fileInput && fileInput.files && fileInput.files[0];
      if (!title) { U.toast('Enter a session or event title.', 'error'); return; }

      var type = cat === 'Podcast' ? 'podcast' : (cat === 'Workshop' ? 'academic' : 'cultural');
      window.publishRecording._busy = true;
      try {
        await DBIT.api.create('recordings', {
          id: 'rec-' + Date.now().toString(36) + '-' + U.randomHex(3),
          title: title,
          cat: cat,
          type: type,
          dur: dur,
          fileName: file ? file.name.slice(0, 120) : '',
          fileSize: file ? file.size : 0
        });
      } catch (err) {
        U.toast(err.message || 'Could not publish recording.', 'error');
        return;
      } finally {
        window.publishRecording._busy = false;
      }
      e.target.reset();
      var label = $('ar-file-label');
      if (label) label.textContent = 'Select video or audio file';
      render();
      U.toast('Recording published to the student archive.', 'success');
    };

    render();
    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.recordings) render();
    });
  });
})();
