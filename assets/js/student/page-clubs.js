/* Student Clubs directory controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var selectedClubId = null;
  var clubFilter = 'all';
  var currentUser = null;

  function initialsOf(name) {
    return String(name || '').trim().split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase() || 'CL';
  }

  window.filterClubs = function (category, activeBtn) {
    clubFilter = category;
    document.querySelectorAll('.filter-btn').forEach(function (b) {
      var isActive = b === activeBtn;
      b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      b.className = isActive
        ? 'filter-btn inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-lg transition-colors duration-state-change ease-state-change'
        : 'filter-btn inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant text-on-surface-variant font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-tertiary-container';
    });
    applyFilter();
  };

  function applyFilter() {
    document.querySelectorAll('.club-card').forEach(function (card) {
      var match = clubFilter === 'all' || card.dataset.category === clubFilter;
      card.classList.toggle('hidden', !match);
    });
  }

  function requestStatusFor(club, userId) {
    var reqs = Array.isArray(club.requests) ? club.requests : [];
    for (var i = reqs.length - 1; i >= 0; i--) {
      if (reqs[i] && reqs[i].userId === userId) return reqs[i];
    }
    return null;
  }

  function openClubProfile(clubId, shouldScroll) {
    var club = H.findById(DBIT.data.list('clubs'), clubId);
    if (!club) return;
    selectedClubId = clubId;

    var members = Array.isArray(club.members) ? club.members : [];
    var leader = members[0] || null;
    var leaderPhoto = leader ? H.safeImage(leader.photoUrl || '') : '';
    var initials = initialsOf(club.name);
    $('profile-avatar').innerHTML = leaderPhoto
      ? '<img src="' + esc(leaderPhoto) + '" alt="">'
      : '<span class="font-title text-title-md">' + esc(initials) + '</span>';
    $('profile-avatar').classList.add('profile-club-avatar');
    $('profile-club-name').textContent = club.name;
    $('profile-club-handle').textContent = club.handle || '';
    var catEl = $('profile-club-cat');
    catEl.textContent = H.categoryLabel(club.cat);
    catEl.classList.remove('hidden');

    $('profile-does').textContent = club.does || 'Not specified yet.';
    $('profile-specialty').textContent = club.specialty || 'Not specified yet.';
    $('profile-role').textContent = club.role || 'Not specified yet.';

    $('profile-team-count').textContent = members.length + ' member' + (members.length === 1 ? '' : 's');
    var grid = $('profile-team-grid');
    if (!members.length) {
      grid.innerHTML = '<p class="font-body text-body-md text-on-surface-variant">No leader or core team members listed yet.</p>';
    } else {
      grid.innerHTML = members.map(function (m) {
        var photo = H.safeImage(m.photoUrl);
        var avatar = photo
          ? '<div class="team-photo bg-secondary-container"><img src="' + esc(photo) + '" alt="' + esc(m.name || 'Member') + '"></div>'
          : '<div class="team-photo bg-secondary-container text-on-secondary-container flex items-center justify-center"><span class="material-symbols-outlined text-title-md" aria-hidden="true">person</span></div>';
        return '<div class="rounded-DEFAULT border border-outline-variant bg-surface p-gutter-sm flex items-center gap-gutter-md">' +
          avatar +
          '<div class="min-w-0 flex-1">' +
          '<p class="font-title text-title-md text-on-surface truncate">' + esc(m.name || 'Member') + '</p>' +
          '<p class="font-label text-label-sm text-on-surface-variant truncate">' + esc(m.role || 'Core Member') + '</p>' +
          '</div></div>';
      }).join('');
    }

    var statusEl = $('apply-status-text');
    var req = currentUser ? requestStatusFor(club, currentUser.id) : null;
    if (!req) {
      statusEl.textContent = 'No request submitted yet.';
    } else if (req.status === 'approved') {
      statusEl.textContent = 'Approved — you are a member of ' + club.name + '.';
    } else if (req.status === 'declined') {
      statusEl.textContent = 'Previous request was declined. You can apply again.';
    } else {
      statusEl.textContent = 'Pending approval for ' + club.name + '.';
    }

    if (shouldScroll !== false) {
      try { $('club-profile-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (err) { /* ignore */ }
    }
  }

  function renderClubs() {
    var section = $('clubs-list');
    if (!section) return;
    var clubs = DBIT.data.list('clubs').slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    var heading = '<h2 class="font-headline text-headline-md text-on-surface">Clubs on campus</h2>';
    if (!clubs.length) {
      section.innerHTML = heading + H.emptyCard('groups', 'No clubs published yet',
        'When staff add a club, it will show up here with its leader and team.');
      return;
    }
    section.innerHTML = heading + clubs.map(function (club) {
      var members = Array.isArray(club.members) ? club.members : [];
      var leader = members[0] || null;
      var leaderPhoto = leader ? H.safeImage(leader.photoUrl || '') : '';
      var catLabel = H.categoryLabel(club.cat);
      var cat = String(club.cat || 'technical').toLowerCase();
      var avatar = leaderPhoto
        ? '<div class="club-avatar"><img src="' + esc(leaderPhoto) + '" alt="' + esc(leader.name || 'Club leader') + '"></div>'
        : '<div class="club-avatar bg-secondary-container text-on-secondary-container flex items-center justify-center"><span class="font-title text-title-md">' + esc(initialsOf(club.name)) + '</span></div>';
      return '<article class="club-card rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col gap-gutter-sm cursor-pointer transition-colors hover:bg-surface-container-high" data-club-id="' + esc(club.id) + '" data-category="' + esc(cat) + '" role="button" tabindex="0">' +
        '<div class="flex items-center gap-gutter-md">' +
        avatar +
        '<div class="min-w-0 flex-1">' +
        '<h3 class="font-title text-title-md text-on-surface truncate">' + esc(club.name) + '</h3>' +
        '<p class="font-mono text-mono-sm text-primary truncate">' + esc(club.handle || '') + '</p>' +
        '</div>' +
        '<span class="font-label text-label-sm px-gutter-sm py-gutter-xs rounded-full bg-tertiary-container text-on-tertiary-container shrink-0">' + esc(catLabel) + '</span>' +
        '</div>' +
        '<p class="font-body text-body-md text-on-surface-variant">' + esc(club.does || '') + '</p>' +
        (leader && leader.name
          ? '<p class="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs"><span class="material-symbols-outlined text-label-sm" aria-hidden="true">person</span><span class="truncate">Led by ' + esc(leader.name) + '</span></p>'
          : '') +
        '<div class="flex items-center justify-between pt-gutter-xs">' +
        '<span class="font-label text-label-sm text-on-surface-variant">' + members.length + ' core team member' + (members.length === 1 ? '' : 's') + '</span>' +
        '<span class="font-label text-label-lg text-primary">View club</span>' +
        '</div>' +
        '</article>';
    }).join('');
    applyFilter();
  }

  window.submitJoinRequest = async function (e) {
    e.preventDefault();
    var sesh = DBIT.getSession();
    var statusEl = $('apply-status-text');
    if (!sesh || sesh.user.role !== 'student') {
      if (statusEl) statusEl.textContent = 'Please sign in as a student first.';
      return;
    }
    var user = sesh.user;
    if (!selectedClubId) {
      if (statusEl) statusEl.textContent = 'Select a club above first.';
      U.toast('Select a club first.', 'error');
      return;
    }
    var clubs = DBIT.data.list('clubs');
    var club = H.findById(clubs, selectedClubId);
    if (!club) {
      if (statusEl) statusEl.textContent = 'That club is no longer available.';
      return;
    }
    var reqs = Array.isArray(club.requests) ? club.requests : [];
    var existing = null;
    for (var i = reqs.length - 1; i >= 0; i--) if (reqs[i] && reqs[i].userId === user.id) { existing = reqs[i]; break; }
    if (existing && existing.status === 'pending') {
      statusEl.textContent = 'Your request is already pending approval.';
      return;
    }
    if (existing && existing.status === 'approved') {
      statusEl.textContent = 'You are already a member of ' + club.name + '.';
      return;
    }
    var noteInput = $('apply-note-input');
    reqs.push({
      id: 'req-' + Date.now().toString(36) + '-' + U.randomHex(3),
      userId: user.id,
      name: user.fullName,
      usn: user.studentId,
      note: noteInput ? U.cleanText(noteInput.value, 160) : '',
      status: 'pending',
      createdAt: Date.now()
    });
    club.requests = reqs;
    DBIT.data.save('clubs', clubs);
    if (noteInput) noteInput.value = '';
    statusEl.textContent = 'Pending approval for ' + club.name + '.';
    U.toast('Join request sent — the club leader will review it.', 'success');
  };

  H.onReady(async function () {
    var auth = await H.getAuth('student');
    if (!auth) return;
    currentUser = auth.user;

    var nameInput = $('apply-name-input');
    var usnInput = $('apply-usn-input');
    if (nameInput) { nameInput.value = currentUser.fullName; nameInput.readOnly = true; nameInput.classList.add('bg-surface-container-low'); }
    if (usnInput) { usnInput.value = currentUser.studentId; usnInput.readOnly = true; usnInput.classList.add('bg-surface-container-low'); }

    renderClubs();
    var firstClub = DBIT.data.list('clubs')[0];
    if (firstClub) openClubProfile(firstClub.id, false);

    $('clubs-list').addEventListener('click', function (ev) {
      var card = ev.target && ev.target.closest ? ev.target.closest('.club-card') : null;
      if (card) openClubProfile(card.getAttribute('data-club-id'));
    });
    $('clubs-list').addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var card = ev.target && ev.target.closest ? ev.target.closest('.club-card') : null;
      if (!card) return;
      ev.preventDefault();
      openClubProfile(card.getAttribute('data-club-id'));
    });

    // Keep the page in sync if admin changes data in another tab.
    window.addEventListener('storage', function (ev) {
      if (ev.key === DBIT.storageKeys.clubs) {
        renderClubs();
        if (selectedClubId) openClubProfile(selectedClubId, false);
      }
    });
  });
})();
