/* Student Faculty directory & private chat controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var currentUser = null;
  var activeFacultyId = null;

  function getFaculty() {
    return DBIT.data.list('faculty').filter(function (f) { return f && f.name; }).sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function renderFacultyList() {
    var el = $('faculty-list');
    if (!el) return;
    var list = getFaculty();
    if (!list.length) {
      el.innerHTML = H.emptyCard('school', 'No mentors have published yet',
        'Once faculty share their profile, you’ll find their degrees, portfolio and private chat right here.');
      return;
    }
    el.innerHTML = list.map(function (f) {
      var links = '';
      [['LinkedIn', f.linkedin], ['GitHub', f.github], ['Website', f.social]].forEach(function (pair) {
        var href = H.safeHref(pair[1]);
        if (!href) return;
        links += '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-surface-container-low text-on-surface-variant border border-outline-variant font-label text-label-sm hover:bg-tertiary-container">' + esc(pair[0]) + '</a>';
      });
      return '<article class="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">' +
        '<div class="flex items-start justify-between gap-gutter-sm">' +
        '<div class="min-w-0">' +
        '<h2 class="font-title text-title-lg text-on-surface">' + esc(f.name) + '</h2>' +
        '<p class="font-body text-body-md text-on-surface-variant">' + esc(f.role || 'Faculty') + ' · ' + esc(f.dept || 'DBIT') + '</p>' +
        '<p class="font-mono text-mono-sm text-primary">' + esc(f.username || '') + '</p>' +
        '</div>' +
        '<button type="button" data-chat-faculty="' + esc(f.id) + '" class="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-sm hover:bg-secondary shrink-0">' +
        '<span class="material-symbols-outlined text-title-sm" aria-hidden="true">chat</span><span>Message</span></button>' +
        '</div>' +
        (f.resumeName ? '<p class="font-label text-label-sm text-on-surface-variant">Resume / CV: ' + esc(f.resumeName) + '</p>' : '') +
        (links ? '<div class="flex flex-wrap gap-gutter-sm pt-gutter-xs">' + links + '</div>' : '') +
        '</article>';
    }).join('');
  }

  function renderMessages() {
    var box = $('chat-messages');
    if (!box) return;
    if (!activeFacultyId) {
      box.innerHTML = '<p class="font-body text-body-md text-on-surface-variant text-center">Select a faculty member above to start a private chat.</p>';
      return;
    }
    var msgs = DBIT.data.list('messages').filter(function (m) {
      return m && m.facultyId === activeFacultyId && m.studentId === currentUser.id;
    }).sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });

    if (!msgs.length) {
      box.innerHTML = '<p class="font-body text-body-md text-on-surface-variant text-center">No messages yet. Ask a question below — your phone number stays private.</p>';
      return;
    }
    box.innerHTML = msgs.map(function (m) {
      var mine = m.from === 'student';
      var cls = mine
        ? 'self-end max-w-[85%] rounded-md bg-primary text-on-primary px-gutter-md py-gutter-sm'
        : 'self-start max-w-[85%] rounded-md bg-surface-container border border-outline-variant text-on-surface px-gutter-md py-gutter-sm';
      var meta = (mine ? 'You' : (m.by || 'Faculty')) + ' · ' + U.timeAgo(m.createdAt);
      return '<div class="' + cls + '">' +
        '<p class="font-body text-body-md whitespace-pre-wrap break-words">' + esc(m.text) + '</p>' +
        '<p class="font-label text-label-sm opacity-70 pt-gutter-xs">' + esc(meta) + '</p>' +
        '</div>';
    }).join('');
  }

  function selectFaculty(id, shouldScroll) {
    var fac = H.findById(DBIT.data.list('faculty'), id);
    if (!fac) return;
    activeFacultyId = fac.id;
    var nameEl = $('chat-recipient');
    var metaEl = $('chat-dept');
    if (nameEl) nameEl.textContent = fac.name;
    if (metaEl) {
      metaEl.textContent = (fac.role ? fac.role + ' · ' : '') + (fac.dept || 'DBIT') +
        ' · ' + (fac.username || '') + ' · Private campus chat · Phone hidden';
    }
    var input = $('chat-input');
    if (input) input.placeholder = 'Ask ' + String(fac.name).split(/\s+/)[0] + ' a question...';
    renderMessages();
    if (shouldScroll) {
      try { $('chat-box').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (err) { /* ignore */ }
    }
  }

  window.openChat = function (id) { selectFaculty(id, true); };

  window.sendMsg = async function (e) {
    e.preventDefault();
    if (window.sendMsg._busy) return;
    var sesh = DBIT.getSession();
    if (!sesh || sesh.user.role !== 'student') { U.toast('Student sign-in required.', 'error'); return; }
    var input = $('chat-input');
    var text = input ? U.cleanText(input.value, 1000) : '';
    if (!text) { if (input) input.focus(); return; }
    var fac = H.findById(DBIT.data.list('faculty'), activeFacultyId);
    if (!fac) { U.toast('Select a faculty member first.', 'error'); return; }

    window.sendMsg._busy = true;
    try {
      await DBIT.api.create('messages', {
        id: 'msg-' + Date.now().toString(36) + '-' + U.randomHex(4),
        facultyId: fac.id,
        text: text
      });
    } catch (err) {
      U.toast(err.message || 'Could not send message.', 'error');
      return;
    } finally {
      window.sendMsg._busy = false;
    }
    input.value = '';
    renderMessages();
    var box = $('chat-messages');
    if (box && box.lastElementChild) {
      try { box.lastElementChild.scrollIntoView({ block: 'nearest' }); } catch (err) { /* ignore */ }
    }
  };

  H.onReady(async function () {
    var auth = await H.getAuth('student');
    if (!auth) return;
    currentUser = auth.user;

    renderFacultyList();
    var list = getFaculty();
    if (list.length) selectFaculty(list[0].id, false);

    $('faculty-list').addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-chat-faculty]') : null;
      if (btn) selectFaculty(btn.getAttribute('data-chat-faculty'), true);
    });

    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.messages) renderMessages();
      if (ev.key === DBIT.storageKeys.faculty) {
        renderFacultyList();
        if (activeFacultyId) selectFaculty(activeFacultyId, false);
      }
    });
  });
})();
