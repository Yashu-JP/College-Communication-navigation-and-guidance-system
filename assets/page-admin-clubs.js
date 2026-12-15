/* Admin Clubs controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;

  function memberRowHtml(isFirst) {
    var inputCls = 'rounded-DEFAULT border border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs font-body text-body-md text-on-surface placeholder:text-outline focus:border-primary focus:ring-0';
    return '<div class="grid grid-cols-2 gap-gutter-xs">' +
      '<input type="text" required data-m-name placeholder="' + (isFirst ? 'Leader name' : 'Member name') + '" class="' + inputCls + '">' +
      '<input type="text" required data-m-role ' + (isFirst ? 'value="Club Leader" ' : '') + 'placeholder="Role" class="' + inputCls + '">' +
      '</div>';
  }

  window.addAdminMemberRow = function () {
    var wrap = $('ac-members-wrap');
    if (wrap) wrap.insertAdjacentHTML('beforeend', memberRowHtml(false));
  };

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;

    var listEl = $('ac-list');
    var requestsEl = $('ac-requests');

    function pendingCount(club) {
      return (Array.isArray(club.requests) ? club.requests : []).filter(function (r) { return r && r.status === 'pending'; }).length;
    }

    function renderClubs() {
      var clubs = DBIT.data.list('clubs').slice().sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      if (!clubs.length) {
        listEl.innerHTML = H.emptyCard('groups', 'No clubs published yet', 'Clubs you publish will appear here.');
        return;
      }
      listEl.innerHTML = clubs.map(function (c) {
        var memberCount = Array.isArray(c.members) ? c.members.length : 0;
        return '<article class="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-md">' +
          '<div class="min-w-0 flex-1">' +
          '<h3 class="font-title text-title-md text-on-surface truncate">' + esc(c.name) + ' · ' + esc(H.categoryLabel(c.cat)) + '</h3>' +
          '<p class="font-mono text-mono-sm text-primary truncate">' + esc(c.handle || '') + '</p>' +
          '<p class="font-body text-body-md text-on-surface-variant">' + esc(c.does || '') + '</p>' +
          '<p class="font-label text-label-sm text-on-surface-variant">' + memberCount + ' core member' + (memberCount === 1 ? '' : 's') + ' · ' + pendingCount(c) + ' pending request' + (pendingCount(c) === 1 ? '' : 's') + '</p>' +
          '</div>' +
          '<button type="button" data-action="delete-club" data-id="' + esc(c.id) + '" class="font-label text-label-sm text-primary hover:underline shrink-0">Delete</button>' +
          '</article>';
      }).join('');
    }

    function renderRequests() {
      var rows = [];
      DBIT.data.list('clubs').forEach(function (club) {
        (Array.isArray(club.requests) ? club.requests : []).forEach(function (req) {
          if (req) rows.push({ club: club, req: req });
        });
      });
      rows.sort(function (a, b) {
        var pa = a.req.status === 'pending' ? 0 : 1;
        var pb = b.req.status === 'pending' ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return (b.req.createdAt || 0) - (a.req.createdAt || 0);
      });

      if (!rows.length) {
        requestsEl.className = 'rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg text-center';
        requestsEl.innerHTML = '<p class="font-body text-body-md text-on-surface-variant">No pending membership requests.</p>';
        return;
      }
      requestsEl.className = 'flex flex-col gap-gutter-sm';
      requestsEl.innerHTML = rows.map(function (x) {
        var req = x.req, club = x.club;
        var status = req.status || 'pending';
        var badgeCls = status === 'approved'
          ? 'bg-tertiary-container text-on-tertiary-container'
          : (status === 'declined' ? 'bg-surface-container-high text-on-surface-variant' : 'bg-primary-container text-on-primary-container');
        var actions = status === 'pending'
          ? '<div class="flex items-center gap-gutter-md pt-gutter-xs">' +
            '<button type="button" data-action="approve-request" data-club="' + esc(club.id) + '" data-req="' + esc(req.id) + '" class="font-label text-label-sm text-primary hover:underline">Approve</button>' +
            '<button type="button" data-action="decline-request" data-club="' + esc(club.id) + '" data-req="' + esc(req.id) + '" class="font-label text-label-sm text-on-surface-variant hover:underline">Decline</button>' +
            '</div>'
          : '';
        return '<article class="rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">' +
          '<div class="flex items-start justify-between gap-gutter-sm">' +
          '<div class="min-w-0">' +
          '<h3 class="font-title text-title-md text-on-surface">' + esc(req.name || 'Student') + '</h3>' +
          '<p class="font-mono text-mono-sm text-primary">' + esc(req.usn || '') + ' · ' + esc(club.name) + '</p>' +
          (req.note ? '<p class="font-body text-body-md text-on-surface-variant">' + esc(req.note) + '</p>' : '') +
          '</div>' +
          '<span class="font-label text-label-sm px-gutter-sm py-1 rounded-full shrink-0 ' + badgeCls + '">' + esc(status) + '</span>' +
          '</div>' + actions + '</article>';
      }).join('');
    }

    function renderAll() { renderClubs(); renderRequests(); }

    function setRequestStatus(clubId, reqId, status) {
      var clubs = DBIT.data.list('clubs');
      var club = H.findById(clubs, clubId);
      if (!club) return;
      var req = H.findById(Array.isArray(club.requests) ? club.requests : [], reqId);
      if (!req) return;
      req.status = status;
      req.decidedAt = Date.now();
      DBIT.data.save('clubs', clubs);
      renderAll();
      U.toast(status === 'approved' ? 'Request approved.' : 'Request declined.', 'success');
    }

    listEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action="delete-club"]') : null;
      if (!btn) return;
      if (!window.confirm('Delete this club and its join requests?')) return;
      DBIT.data.remove('clubs', btn.getAttribute('data-id'));
      renderAll();
      U.toast('Club deleted.', 'success');
    });

    requestsEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action !== 'approve-request' && action !== 'decline-request') return;
      setRequestStatus(btn.getAttribute('data-club'), btn.getAttribute('data-req'),
        action === 'approve-request' ? 'approved' : 'declined');
    });

    window.publishAdminClub = async function (e) {
      e.preventDefault();
      var sesh = DBIT.getSession();
      if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }
      var name = U.cleanText($('ac-name').value, 70);
      var handleRaw = U.cleanText($('ac-handle').value, 40).replace(/^@+/, '').replace(/[^A-Za-z0-9_.-]/g, '');
      var cat = String($('ac-cat').value || 'technical').toLowerCase();
      var does = U.cleanText($('ac-does').value, 300);
      var specialty = U.cleanText($('ac-specialty').value, 140);
      var role = U.cleanText($('ac-role').value, 160);
      if (!name || !handleRaw || !does || !specialty || !role) {
        U.toast('Fill in the club name, handle, category details, specialty and role.', 'error');
        return;
      }

      var members = [];
      Array.prototype.slice.call(document.querySelectorAll('#ac-members-wrap > div')).forEach(function (row) {
        var nameInput = row.querySelector('[data-m-name]');
        var roleInput = row.querySelector('[data-m-role]');
        if (!nameInput) return;
        var mName = U.cleanText(nameInput.value, 60);
        if (!mName) return;
        members.push({
          name: mName,
          role: U.cleanText(roleInput ? roleInput.value : '', 60) || 'Core Member',
          photoUrl: ''
        });
      });
      if (!members.length) { U.toast('Add at least one leader or core team member.', 'error'); return; }

      DBIT.data.add('clubs', {
        id: 'club-' + Date.now().toString(36) + '-' + U.randomHex(3),
        name: name,
        handle: '@' + handleRaw,
        cat: cat === 'cultural' ? 'cultural' : 'technical',
        does: does,
        specialty: specialty,
        role: role,
        members: members,
        requests: [],
        createdAt: Date.now(),
        createdBy: sesh.user.displayName
      });

      e.target.reset();
      $('ac-members-wrap').innerHTML = memberRowHtml(true);
      renderAll();
      U.toast('Club published.', 'success');
    };

    renderAll();
    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.clubs) renderAll();
    });
  });
})();
