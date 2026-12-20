/* Faculty Inbox (admin chat) controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var activeThreadKey = null;
  var currentUser = null;

  function buildThreads() {
    var msgs = DBIT.data.list('messages').slice().sort(function (a, b) {
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    var map = {};
    var order = [];
    msgs.forEach(function (m) {
      if (!m || !m.studentId || !m.facultyId) return;
      var key = m.facultyId + '|' + m.studentId;
      if (!map[key]) {
        map[key] = {
          key: key,
          facultyId: m.facultyId,
          studentId: m.studentId,
          studentName: m.studentName || 'Student',
          studentTempId: m.studentTempId || '',
          facultyUsername: m.facultyUsername || '',
          messages: []
        };
        order.push(key);
      }
      var t = map[key];
      t.messages.push(m);
      if (m.studentName) t.studentName = m.studentName;
      if (m.studentTempId) t.studentTempId = m.studentTempId;
      if (m.facultyUsername) t.facultyUsername = m.facultyUsername;
    });
    return order.map(function (k) { return map[k]; }).sort(function (a, b) {
      var la = a.messages[a.messages.length - 1], lb = b.messages[b.messages.length - 1];
      return (lb.createdAt || 0) - (la.createdAt || 0);
    });
  }

  function findThread(key) {
    var threads = buildThreads();
    for (var i = 0; i < threads.length; i++) if (threads[i].key === key) return threads[i];
    return null;
  }

  function renderThreads() {
    var threads = buildThreads();
    var listEl = $('student-threads-list');
    var countEl = $('thread-count');
    if (countEl) countEl.textContent = threads.length + ' conversation' + (threads.length === 1 ? '' : 's');

    if (!threads.length) {
      activeThreadKey = null;
      listEl.className = 'rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-xl flex flex-col items-center text-center gap-gutter-xs';
      listEl.innerHTML = '<span class="material-symbols-outlined text-headline-md text-on-surface-variant" aria-hidden="true">inbox</span>' +
        '<p class="font-body text-body-md text-on-surface-variant">Your inbox is empty for now. Student questions will land here.</p>';
      return threads;
    }

    if (!activeThreadKey || !threads.some(function (t) { return t.key === activeThreadKey; })) {
      activeThreadKey = threads[0].key;
    }
    listEl.className = 'flex flex-col gap-gutter-sm';
    listEl.innerHTML = threads.map(function (t) {
      var active = t.key === activeThreadKey;
      var last = t.messages[t.messages.length - 1];
      var cls = active
        ? 'text-left rounded-md border p-gutter-md flex items-center justify-between gap-gutter-sm bg-tertiary-container border-primary'
        : 'text-left rounded-md border p-gutter-md flex items-center justify-between gap-gutter-sm bg-surface-container-lowest border-outline-variant hover:bg-surface-container';
      return '<button type="button" data-thread="' + esc(t.key) + '" class="' + cls + '">' +
        '<span class="min-w-0 flex-1">' +
        '<span class="block font-title text-title-md text-on-surface truncate">' + esc(t.studentName) + '</span>' +
        '<span class="block font-mono text-mono-sm text-primary truncate">' + esc(t.studentTempId || 'Student') + ' · ' + esc(t.facultyUsername || 'faculty') + '</span>' +
        '<span class="block font-body text-label-sm text-on-surface-variant truncate">' + esc(last ? last.text : '') + '</span>' +
        '</span>' +
        '<span class="font-label text-label-sm text-on-surface-variant shrink-0">' + esc(last ? U.timeAgo(last.createdAt) : '') + '</span>' +
        '</button>';
    }).join('');
    return threads;
  }

  function renderActiveChat(threads) {
    var box = $('teacher-chat-messages');
    var nameEl = $('active-student-name');
    var metaEl = $('active-student-meta');
    if (!box || !nameEl || !metaEl) return;

    var thread = null;
    threads.forEach(function (t) { if (t.key === activeThreadKey) thread = t; });

    if (!thread) {
      nameEl.textContent = 'Select a student thread';
      metaEl.textContent = 'Two-sided faculty & student chat';
      box.className = 'flex-1 min-h-[160px] flex flex-col justify-center gap-gutter-sm py-gutter-sm';
      box.innerHTML = '<p class="font-body text-body-md text-on-surface-variant text-center">Messages from students will appear here.</p>';
      return;
    }

    nameEl.textContent = thread.studentName;
    metaEl.textContent = (thread.studentTempId || 'First-year student') + ' · to ' + (thread.facultyUsername || 'faculty');
    box.className = 'flex-1 min-h-[160px] flex flex-col gap-gutter-sm py-gutter-sm';
    box.innerHTML = thread.messages.map(function (m) {
      var mine = m.from === 'faculty';
      var cls = mine
        ? 'self-end max-w-[85%] rounded-md bg-primary text-on-primary px-gutter-md py-gutter-sm'
        : 'self-start max-w-[85%] rounded-md bg-surface-container-lowest border border-outline-variant text-on-surface px-gutter-md py-gutter-sm';
      var meta = (mine ? 'You' : 'Student') + ' · ' + U.timeAgo(m.createdAt);
      return '<div class="' + cls + '">' +
        '<p class="font-body text-body-md whitespace-pre-wrap break-words">' + esc(m.text) + '</p>' +
        '<p class="font-label text-label-sm opacity-70 pt-gutter-xs">' + esc(meta) + '</p>' +
        '</div>';
    }).join('');
  }

  function refresh(focusReply) {
    var threads = renderThreads();
    renderActiveChat(threads);
    if (focusReply) {
      var input = $('teacher-reply-input');
      if (input) try { input.focus(); } catch (err) { /* ignore */ }
    }
  }

  window.sendTeacherReply = async function (e) {
    e.preventDefault();
    if (window.sendTeacherReply._busy) return;
    var sesh = DBIT.getSession();
    if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }
    var thread = findThread(activeThreadKey);
    if (!thread) { U.toast('Select a student thread first.', 'error'); return; }
    var input = $('teacher-reply-input');
    var text = input ? U.cleanText(input.value, 1000) : '';
    if (!text) { if (input) input.focus(); return; }

    window.sendTeacherReply._busy = true;
    try {
      await DBIT.api.create('messages', {
        id: 'msg-' + Date.now().toString(36) + '-' + U.randomHex(4),
        facultyId: thread.facultyId,
        studentId: thread.studentId,
        text: text
      });
    } catch (err) {
      U.toast(err.message || 'Could not send reply.', 'error');
      return;
    } finally {
      window.sendTeacherReply._busy = false;
    }
    input.value = '';
    refresh(false);
    var box = $('teacher-chat-messages');
    if (box && box.lastElementChild) {
      try { box.lastElementChild.scrollIntoView({ block: 'nearest' }); } catch (err) { /* ignore */ }
    }
    input.focus();
  };

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;
    currentUser = auth.user;

    // Show the username students should message.
    var own = DBIT.data.list('faculty').filter(function (f) { return f && f.ownerId === currentUser.id; })[0];
    var handleEl = document.querySelector('body > div > header span.font-mono');
    if (handleEl) handleEl.textContent = (own && own.username) ? own.username : '@' + (currentUser.username || 'faculty');

    $('student-threads-list').addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-thread]') : null;
      if (!btn) return;
      activeThreadKey = btn.getAttribute('data-thread');
      refresh(true);
    });

    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.messages || ev.key === DBIT.storageKeys.faculty) refresh(false);
    });

    refresh(false);
  });
})();
