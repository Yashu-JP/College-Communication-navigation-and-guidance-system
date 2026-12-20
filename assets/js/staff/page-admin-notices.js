/* Admin Noticeboard controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;

    var listEl = $('an-list');

    function render() {
      var notices = DBIT.data.list('notices').slice().sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      if (!notices.length) {
        listEl.innerHTML = H.emptyCard('campaign', 'You haven’t posted anything yet',
          'New circulars will appear here the moment you publish them.');
        return;
      }
      listEl.innerHTML = notices.map(function (n) {
        var meta = [n.cat || 'Circular', n.status || 'Ongoing', U.formatDateTime(n.createdAt)];
        if (n.fileName) meta.push(n.fileName);
        return '<article class="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-md">' +
          '<div class="min-w-0 flex-1">' +
          '<p class="font-mono text-mono-sm text-primary">' + esc(meta.join(' · ')) + '</p>' +
          '<h3 class="font-title text-title-md text-on-surface">' + esc(n.title) + '</h3>' +
          '<p class="font-body text-body-md text-on-surface-variant whitespace-pre-line">' + esc(n.body) + '</p>' +
          '</div>' +
          '<button type="button" data-action="delete-notice" data-id="' + esc(n.id) + '" class="font-label text-label-sm text-primary hover:underline shrink-0">Delete</button>' +
          '</article>';
      }).join('');
    }

    listEl.addEventListener('click', async function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action="delete-notice"]') : null;
      if (!btn) return;
      if (!window.confirm('Delete this notice? Students will no longer see it.')) return;
      try {
        await DBIT.api.remove('notices', btn.getAttribute('data-id'));
      } catch (err) {
        U.toast(err.message || 'Could not delete notice.', 'error');
        return;
      }
      render();
      U.toast('Notice deleted.', 'success');
    });

    window.publishNotice = async function (e) {
      e.preventDefault();
      if (window.publishNotice._busy) return;
      var sesh = DBIT.getSession();
      if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }
      var title = U.cleanText($('an-title').value, 90);
      var cat = $('an-cat').value;
      var statusEl = $('an-status');
      var status = statusEl ? statusEl.value : 'Ongoing';
      var bodyEl = $('an-body');
      var body = String(bodyEl ? bodyEl.value : '').replace(/\r\n/g, '\n').trim().slice(0, 1200);
      var fileInput = $('an-file');
      var file = fileInput && fileInput.files && fileInput.files[0];
      if (!title || !body) { U.toast('Enter a notice title and details.', 'error'); return; }

      window.publishNotice._busy = true;
      try {
        await DBIT.api.create('notices', {
          id: 'notice-' + Date.now().toString(36) + '-' + U.randomHex(3),
          title: title,
          cat: cat,
          status: status,
          body: body,
          fileName: file ? file.name.slice(0, 100) : ''
        });
      } catch (err) {
        U.toast(err.message || 'Could not post notice.', 'error');
        return;
      } finally {
        window.publishNotice._busy = false;
      }
      e.target.reset();
      var label = $('an-file-label');
      if (label) label.textContent = 'Attach circular PDF or image';
      render();
      U.toast('Notice posted.', 'success');
    };

    render();
  });
})();
