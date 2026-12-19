/* Admin Clubs controller: publish/edit clubs, leader photos, join requests */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var editingClubId = null;
  var inputCls = 'rounded-DEFAULT border border-outline-variant bg-surface-container-lowest px-gutter-sm py-gutter-xs font-body text-body-md text-on-surface placeholder:text-outline focus:border-primary focus:ring-0';

  function photoHtml(url) {
    return url
      ? '<img src="' + esc(url) + '" alt="">'
      : '<span class="material-symbols-outlined text-title-lg" aria-hidden="true">person</span>';
  }

  function memberRowHtml(isFirst, member) {
    var m = member || {};
    var photo = H.safeImage(m.photoUrl || '');
    var name = m.name ? esc(m.name) : '';
    var role = m.role ? esc(m.role) : (isFirst ? 'Club Leader' : '');
    var nameHint = isFirst ? 'Leader name' : 'Member name';
    var roleHint = isFirst ? 'Club Leader' : 'Role';
    var photoLabel = photo ? 'Change ' + (isFirst ? 'leader' : 'member') + ' photo' : 'Add ' + (isFirst ? 'leader' : 'member') + ' photo';

    return '<div class="member-row" data-member-row>' +
      '<div class="member-row-main">' +
        '<div class="member-photo-preview" data-m-preview aria-hidden="true">' + photoHtml(photo) + '</div>' +
        '<div class="grid grid-cols-2 gap-gutter-xs min-w-0 flex-1">' +
          '<input type="text" required data-m-name value="' + name + '" placeholder="' + nameHint + '" aria-label="' + nameHint + '" class="' + inputCls + '">' +
          '<input type="text" required data-m-role value="' + role + '" placeholder="' + roleHint + '" aria-label="' + (isFirst ? 'Leader role' : 'Member role') + '" class="' + inputCls + '">' +
        '</div>' +
      '</div>' +
      '<div class="member-row-actions">' +
        '<label class="member-photo-btn">' +
          '<span class="material-symbols-outlined" aria-hidden="true">add_a_photo</span>' +
          '<span data-photo-label>' + photoLabel + '</span>' +
          '<input type="file" accept="image/png,image/jpeg,image/webp" data-m-photo class="sr-only">' +
        '</label>' +
        (isFirst
          ? '<span class="font-label text-label-sm text-on-surface-variant">Square crop · max 5 MB</span>'
          : '<button type="button" class="member-remove-btn" data-remove-member>Remove</button>') +
      '</div>' +
    '</div>';
  }

  function renderMemberRows(members) {
    var wrap = $('ac-members-wrap');
    if (!wrap) return;
    var list = Array.isArray(members) && members.length ? members : [{}];
    wrap.innerHTML = list.map(function (m, i) { return memberRowHtml(i === 0, m); }).join('');
    var rows = wrap.querySelectorAll('[data-member-row]');
    list.forEach(function (m, i) {
      if (rows[i]) rows[i]._photoUrl = H.safeImage((m && m.photoUrl) || '');
    });
  }

  /* Resize and center-crop any chosen picture into a small square JPEG so the
     demo's localStorage stays light and the directory loads fast. */
  function readLeaderPhoto(file, done) {
    if (!file) { done(''); return; }
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) {
      done('Please choose a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      done('That photo is over 5 MB. Please pick a smaller image.');
      return;
    }
    var reader = new FileReader();
    reader.onerror = function () { done('Could not read that photo. Try another one.'); };
    reader.onload = function () {
      var img = new Image();
      img.onerror = function () { done('That file could not be opened as an image.'); };
      img.onload = function () {
        try {
          var size = 360;
          var sw = img.naturalWidth || img.width;
          var sh = img.naturalHeight || img.height;
          var side = Math.min(sw, sh);
          var canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#F7E9E0';
          ctx.fillRect(0, 0, size, size);
          ctx.drawImage(img, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, size, size);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          if (dataUrl.length > 140000) dataUrl = canvas.toDataURL('image/jpeg', 0.6);
          done('', dataUrl);
        } catch (err) {
          done('Could not prepare that photo. Try another image.');
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  window.addAdminMemberRow = function () {
    var wrap = $('ac-members-wrap');
    if (!wrap) return;
    wrap.insertAdjacentHTML('beforeend', memberRowHtml(false, {}));
    var rows = wrap.querySelectorAll('[data-member-row]');
    if (rows.length) {
      rows[rows.length - 1]._photoUrl = '';
      var input = rows[rows.length - 1].querySelector('[data-m-name]');
      if (input) { try { input.focus(); } catch (err) { /* ignore */ } }
    }
  };

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;

    var listEl = $('ac-list');
    var requestsEl = $('ac-requests');
    var form = $('admin-club-form');
    var wrap = $('ac-members-wrap');

    renderMemberRows([]);

    function pendingCount(club) {
      return (Array.isArray(club.requests) ? club.requests : []).filter(function (r) { return r && r.status === 'pending'; }).length;
    }

    function renderClubs() {
      var clubs = DBIT.data.list('clubs').slice().sort(function (a, b) {
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      if (!clubs.length) {
        listEl.innerHTML = H.emptyCard('groups', 'No clubs in the directory yet',
          'Add your first club above — students will see it right away on their Clubs page.');
        return;
      }
      listEl.innerHTML = clubs.map(function (c) {
        var members = Array.isArray(c.members) ? c.members : [];
        var leader = members[0] || {};
        var leaderPhoto = H.safeImage(leader.photoUrl || '');
        var avatar = leaderPhoto
          ? '<div class="club-avatar"><img src="' + esc(leaderPhoto) + '" alt="' + esc(leader.name || 'Club leader') + '"></div>'
          : '<div class="club-avatar bg-secondary-container text-on-secondary-container flex items-center justify-center"><span class="material-symbols-outlined text-title-lg" aria-hidden="true">groups</span></div>';
        var pending = pendingCount(c);
        var leaderLine = leader.name
          ? 'Leader: ' + esc(leader.name) + (leaderPhoto ? ' · photo added' : ' · no photo yet')
          : 'Leader not set';
        return '<article class="admin-club-card">' +
          avatar +
          '<div class="min-w-0 flex-1">' +
            '<h3 class="font-title text-title-md text-on-surface truncate">' + esc(c.name) + '</h3>' +
            '<p class="font-mono text-mono-sm text-primary truncate">' + esc(c.handle || '') + ' · ' + esc(H.categoryLabel(c.cat)) + '</p>' +
            '<p class="font-body text-body-md text-on-surface-variant">' + esc(c.does || '') + '</p>' +
            '<p class="font-label text-label-sm text-on-surface-variant pt-gutter-xs">' + memberCountText(members.length) + ' · ' + pending + ' pending request' + (pending === 1 ? '' : 's') + '</p>' +
            '<p class="font-label text-label-sm text-on-surface-variant">' + leaderLine + '</p>' +
          '</div>' +
          '<div class="admin-club-actions">' +
            '<button type="button" data-action="edit-club" data-id="' + esc(c.id) + '" class="px-gutter-sm py-1 rounded-full bg-surface-container-low border border-outline-variant font-label text-label-sm text-primary hover:bg-tertiary-container">Edit</button>' +
            '<button type="button" data-action="delete-club" data-id="' + esc(c.id) + '" class="font-label text-label-sm text-on-surface-variant hover:text-primary hover:underline">Delete</button>' +
          '</div>' +
        '</article>';
      }).join('');
    }

    function memberCountText(count) {
      return count + ' core member' + (count === 1 ? '' : 's');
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
        requestsEl.innerHTML = '<p class="font-body text-body-md text-on-surface-variant">No join requests yet. When a student asks to join a club, it will wait for you here.</p>';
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
            '<button type="button" data-action="approve-request" data-club="' + esc(club.id) + '" data-req="' + esc(req.id) + '" class="px-gutter-md py-1 rounded-full bg-primary text-on-primary font-label text-label-sm">Approve</button>' +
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

    function resetClubForm() {
      editingClubId = null;
      if (form) form.reset();
      renderMemberRows([]);
      var title = $('ac-form-title');
      var subtitle = $('ac-form-subtitle');
      var submit = $('ac-submit-btn');
      var cancel = $('ac-cancel-edit');
      if (title) title.textContent = 'Add a new club';
      if (subtitle) subtitle.textContent = 'A few details and a leader photo are enough to get a chapter noticed.';
      if (submit) submit.textContent = 'Add club to directory';
      if (cancel) cancel.classList.add('hidden');
    }

    function startEdit(club) {
      editingClubId = club.id;
      $('ac-name').value = club.name || '';
      $('ac-handle').value = club.handle || '';
      var cat = String(club.cat || 'technical').toLowerCase() === 'cultural' ? 'Cultural' : 'Technical';
      var catEl = $('ac-cat');
      if (catEl) catEl.value = cat;
      $('ac-does').value = club.does || '';
      $('ac-specialty').value = club.specialty || '';
      $('ac-role').value = club.role || '';
      renderMemberRows(Array.isArray(club.members) ? club.members : []);

      var title = $('ac-form-title');
      var subtitle = $('ac-form-subtitle');
      var submit = $('ac-submit-btn');
      var cancel = $('ac-cancel-edit');
      if (title) title.textContent = 'Editing ' + club.name;
      if (subtitle) subtitle.textContent = 'Update the club details or swap the leader photo, then save.';
      if (submit) submit.textContent = 'Save club changes';
      if (cancel) cancel.classList.remove('hidden');
      try { form.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { /* ignore */ }
    }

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
      U.toast(status === 'approved' ? 'Request approved — welcome them in.' : 'Request declined.', 'success');
    }

    listEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      var id = btn.getAttribute('data-id');
      if (action === 'edit-club') {
        var club = H.findById(DBIT.data.list('clubs'), id);
        if (club) startEdit(club);
        return;
      }
      if (action === 'delete-club') {
        if (!window.confirm('Delete this club and its join requests?')) return;
        DBIT.data.remove('clubs', id);
        if (editingClubId === id) resetClubForm();
        renderAll();
        U.toast('Club removed from the directory.', 'success');
      }
    });

    requestsEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action !== 'approve-request' && action !== 'decline-request') return;
      setRequestStatus(btn.getAttribute('data-club'), btn.getAttribute('data-req'),
        action === 'approve-request' ? 'approved' : 'declined');
    });

    if (wrap) {
      wrap.addEventListener('change', function (ev) {
        var input = ev.target && ev.target.closest ? ev.target.closest('[data-m-photo]') : null;
        if (!input) return;
        var row = input.closest('[data-member-row]');
        if (!row) return;
        var file = input.files && input.files[0];
        if (!file) return;
        var btn = row.querySelector('.member-photo-btn');
        var label = row.querySelector('[data-photo-label]');
        var preview = row.querySelector('[data-m-preview]');
        var isFirst = makeFirstCheck(row);
        if (btn) btn.classList.add('is-busy');
        if (label) label.textContent = 'Preparing photo…';
        readLeaderPhoto(file, function (err, dataUrl) {
          if (btn) btn.classList.remove('is-busy');
          input.value = '';
          if (err) {
            if (label) label.textContent = 'Add ' + (isFirst ? 'leader' : 'member') + ' photo';
            U.toast(err, 'error');
            return;
          }
          row._photoUrl = dataUrl;
          if (preview) preview.innerHTML = photoHtml(dataUrl);
          if (label) label.textContent = 'Change ' + (isFirst ? 'leader' : 'member') + ' photo';
        });
      });

      wrap.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-remove-member]') : null;
        if (!btn) return;
        var row = btn.closest('[data-member-row]');
        if (!row) return;
        if (wrap.querySelectorAll('[data-member-row]').length <= 1) {
          U.toast('Keep at least one member row for the club leader.', 'error');
          return;
        }
        row.remove();
      });
    }

    function makeFirstCheck(row) {
      if (!wrap) return true;
      var rows = Array.prototype.slice.call(wrap.querySelectorAll('[data-member-row]'));
      return rows.indexOf(row) === 0;
    }

    var cancelBtn = $('ac-cancel-edit');
    if (cancelBtn) cancelBtn.addEventListener('click', resetClubForm);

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
        U.toast('Fill in the club name, handle, what it does, specialty and campus role.', 'error');
        return;
      }

      var members = [];
      Array.prototype.slice.call(document.querySelectorAll('#ac-members-wrap [data-member-row]')).forEach(function (row, index) {
        var nameInput = row.querySelector('[data-m-name]');
        var roleInput = row.querySelector('[data-m-role]');
        if (!nameInput) return;
        var mName = U.cleanText(nameInput.value, 60);
        if (!mName) return;
        var photoUrl = H.safeImage(row._photoUrl || '');
        members.push({
          name: mName,
          role: U.cleanText(roleInput ? roleInput.value : '', 60) || (index === 0 ? 'Club Leader' : 'Core Member'),
          photoUrl: photoUrl
        });
      });
      if (!members.length) { U.toast('Add at least one club leader or core team member.', 'error'); return; }

      var clubs = DBIT.data.list('clubs');
      var existing = editingClubId ? H.findById(clubs, editingClubId) : null;
      if (existing) {
        existing.name = name;
        existing.handle = '@' + handleRaw;
        existing.cat = cat === 'cultural' ? 'cultural' : 'technical';
        existing.does = does;
        existing.specialty = specialty;
        existing.role = role;
        existing.members = members;
        existing.updatedAt = Date.now();
        existing.updatedBy = sesh.user.displayName;
        DBIT.data.save('clubs', clubs);
        resetClubForm();
        renderAll();
        U.toast('Club changes saved.', 'success');
        return;
      }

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

      resetClubForm();
      renderAll();
      U.toast('Club added to the directory.', 'success');
    };

    renderAll();
    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.clubs) renderAll();
    });
  });
})();
