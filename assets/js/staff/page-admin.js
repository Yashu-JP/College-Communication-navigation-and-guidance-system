/* Admin & Faculty Panel controller: portfolio, class codes, first-year accounts */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils, esc = U.escapeHtml;
  var currentUser = null;
  var classCache = [];
  var studentCache = [];

  function normalizeLink(value) {
    var s = U.cleanText(value, 240);
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    return H.safeHref(s);
  }

  function showOutput(el, title, code, note, isError) {
    if (!el) return;
    el.classList.remove('hidden');
    el.innerHTML = '<div class="flex items-start justify-between gap-gutter-sm">' +
      '<div class="min-w-0">' +
      '<p class="font-label text-label-sm uppercase tracking-wide ' + (isError ? 'text-primary' : 'text-on-surface-variant') + '">' + esc(title) + '</p>' +
      (code
        ? '<div class="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">' +
          '<span class="font-mono text-headline-md text-primary tracking-wide">' + esc(code) + '</span>' +
          '<button type="button" data-copy="' + esc(code) + '" class="px-gutter-md py-gutter-xs rounded-full bg-surface-container border border-outline-variant font-label text-label-sm text-primary hover:bg-tertiary-container">Copy</button>' +
          '</div>'
        : '') +
      (note ? '<p class="font-body text-body-md ' + (isError ? 'text-primary' : 'text-on-surface-variant') + ' pt-gutter-xs break-words">' + esc(note) + '</p>' : '') +
      '</div>' +
      '<button type="button" data-dismiss-output aria-label="Dismiss message" class="inline-flex items-center justify-center w-8 h-8 rounded-full text-on-surface-variant hover:text-primary shrink-0">' +
      '<span class="material-symbols-outlined text-title-md" aria-hidden="true">close</span></button>' +
      '</div>';
  }

  /* ---------------------------------------------------------------------- */
  /* Faculty portfolio                                                      */
  /* ---------------------------------------------------------------------- */

  function ownProfile() {
    return DBIT.data.list('faculty').filter(function (f) { return f && f.ownerId === currentUser.id; })[0] || null;
  }

  function fillPortfolioForm(rec) {
    var map = {
      'fac-name-input': rec ? rec.name : '',
      'fac-username-input': rec ? rec.username : '',
      'fac-dept-input': rec ? rec.dept : '',
      'fac-role-input': rec ? rec.role : '',
      'fac-linkedin-input': rec ? rec.linkedin : '',
      'fac-github-input': rec ? rec.github : '',
      'fac-social-input': rec ? rec.social : ''
    };
    Object.keys(map).forEach(function (id) { var el = $(id); if (el) el.value = map[id] || ''; });
    var resume = $('fac-resume-status');
    if (resume) resume.textContent = rec && rec.resumeName ? 'Current file: ' + rec.resumeName : 'No resume uploaded yet.';
    var status = $('fac-save-status');
    if (status) status.textContent = rec ? 'Last saved ' + U.formatDateTime(rec.updatedAt) + '.' : 'Portfolio not saved yet.';
  }

  function renderPortfolioList() {
    var container = $('faculty-saved-list');
    if (!container) return;
    var list = DBIT.data.list('faculty').filter(function (f) { return f && f.name; }).slice().sort(function (a, b) {
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    if (!list.length) {
      container.innerHTML = H.emptyCard('description', 'No portfolios on the wall yet',
        'Save your portfolio on the left and it will appear here and on the student Faculty page.');
      return;
    }
    container.innerHTML = list.map(function (f) {
      return '<article class="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-md">' +
        '<div class="min-w-0 flex-1">' +
        '<h3 class="font-title text-title-md text-on-surface truncate">' + esc(f.name) + ' · ' + esc(f.dept) + '</h3>' +
        '<p class="font-body text-body-md text-on-surface-variant">' + esc(f.role || 'Faculty') + (f.username ? ' · ' + esc(f.username) : '') + '</p>' +
        (f.resumeName ? '<p class="font-mono text-mono-sm text-primary truncate">' + esc(f.resumeName) + '</p>' : '') +
        '<p class="font-label text-label-sm text-on-surface-variant">' + esc(U.formatDateTime(f.updatedAt)) + (f.ownerId === currentUser.id ? ' · You' : '') + '</p>' +
        '</div>' +
        '<button type="button" data-action="delete-faculty" data-id="' + esc(f.id) + '" class="font-label text-label-sm text-primary hover:underline shrink-0">Delete</button>' +
        '</article>';
    }).join('');
  }

  window.updateResumeLabel = function (input) {
    var label = $('fac-resume-status');
    if (!label) return;
    label.textContent = input.files && input.files[0] ? 'Selected: ' + input.files[0].name : 'No resume uploaded yet.';
  };

  window.saveFacultyProfile = async function (e) {
    e.preventDefault();
    var sesh = DBIT.getSession();
    if (!sesh || sesh.user.role !== 'staff') { U.toast('Staff sign-in required.', 'error'); return; }

    var name = U.cleanText($('fac-name-input').value, 80);
    var userRaw = U.cleanText($('fac-username-input').value, 40).replace(/^@+/, '').replace(/[^A-Za-z0-9_.-]/g, '').toLowerCase();
    var dept = U.cleanText($('fac-dept-input').value, 60);
    var role = U.cleanText($('fac-role-input').value, 60);
    var status = $('fac-save-status');
    if (!name || !dept || !role) {
      if (status) status.textContent = 'Name, department and designation are required.';
      U.toast('Fill in name, department and designation.', 'error');
      return;
    }
    var username = '@' + (userRaw || sesh.user.username || 'faculty');
    var existing = ownProfile();
    var fileInput = $('fac-resume-file');
    var picked = fileInput && fileInput.files && fileInput.files[0];
    var resumeName = picked ? picked.name.slice(0, 100) : ((existing && existing.resumeName) || '');

    var rec = {
      id: existing ? existing.id : ('fac-' + sesh.user.id),
      ownerId: sesh.user.id,
      name: name,
      username: username,
      dept: dept,
      role: role,
      linkedin: normalizeLink($('fac-linkedin-input') ? $('fac-linkedin-input').value : ''),
      github: normalizeLink($('fac-github-input') ? $('fac-github-input').value : ''),
      social: normalizeLink($('fac-social-input') ? $('fac-social-input').value : ''),
      resumeName: resumeName
    };
    if (window.saveFacultyProfile._busy) return;
    window.saveFacultyProfile._busy = true;
    var saved;
    try {
      saved = existing
        ? await DBIT.api.update('faculty', existing.id, rec)
        : await DBIT.api.create('faculty', rec);
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not save the portfolio.';
      U.toast(err.message || 'Could not save the portfolio.', 'error');
      return;
    } finally {
      window.saveFacultyProfile._busy = false;
    }

    e.target.reset();
    fillPortfolioForm(saved);
    renderPortfolioList();
    U.toast('Portfolio saved and published to students.', 'success');
  };

  /* ---------------------------------------------------------------------- */
  /* Class codes                                                            */
  /* ---------------------------------------------------------------------- */

  function statusText(c) {
    if (!c.active) return 'Off';
    if (c.expiresAt && c.expiresAt < Date.now()) return 'Expired';
    return 'Active';
  }

  function renderClasses() {
    var listEl = $('class-code-list');
    if (!listEl) return;
    if (!classCache.length) {
      listEl.innerHTML = '<p class="font-body text-body-md text-on-surface-variant">No class codes yet. Generate one above for your first-year students.</p>';
      return;
    }
    listEl.innerHTML = classCache.map(function (c) {
      var st = statusText(c);
      var branch = c.branch === 'ANY' ? 'All branches' : DBIT.labels.branchShort(c.branch);
      var uses = c.uses + (c.maxUses ? ' / ' + c.maxUses : '') + ' student' + (c.uses === 1 ? '' : 's');
      var meta = branch + ' · ' + uses + (c.expiresAt ? ' · expires ' + U.formatDate(c.expiresAt) : '');
      var badge = st === 'Active'
        ? 'bg-tertiary-container text-on-tertiary-container'
        : 'bg-surface-container-high text-on-surface-variant';
      return '<article class="rounded-DEFAULT bg-surface-container-low border border-outline-variant p-gutter-md flex items-start justify-between gap-gutter-sm">' +
        '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-center gap-gutter-xs">' +
        '<span class="font-mono text-title-md text-primary">' + esc(c.code) + '</span>' +
        '<span class="font-label text-label-sm px-gutter-sm py-1 rounded-full ' + badge + '">' + st + '</span>' +
        '</div>' +
        '<p class="font-body text-body-md text-on-surface">' + esc(c.label) + '</p>' +
        '<p class="font-mono text-mono-sm text-on-surface-variant">' + esc(meta) + '</p>' +
        '</div>' +
        '<div class="flex flex-col items-end gap-gutter-xs shrink-0">' +
        '<button type="button" data-action="toggle-class" data-id="' + esc(c.id) + '" class="font-label text-label-sm text-primary hover:underline">' + (c.active ? 'Turn off' : 'Turn on') + '</button>' +
        (!c.seeded ? '<button type="button" data-action="delete-class" data-id="' + esc(c.id) + '" class="font-label text-label-sm text-primary hover:underline">Delete</button>' : '') +
        '</div></article>';
    }).join('');
  }

  async function refreshClasses() {
    try {
      classCache = await DBIT.admin.listClassCodes();
    } catch (err) {
      classCache = [];
      U.toast(err.message || 'Could not load class codes.', 'error');
    }
    renderClasses();
  }

  /* ---------------------------------------------------------------------- */
  /* First-year student accounts                                            */
  /* ---------------------------------------------------------------------- */

  function renderStudents() {
    var listEl = $('students-list');
    if (!listEl) return;
    var countEl = $('student-count');
    if (countEl) countEl.textContent = studentCache.length + ' account' + (studentCache.length === 1 ? '' : 's');

    if (!studentCache.length) {
      listEl.innerHTML = H.emptyCard('school', 'No first-year accounts yet',
        'Students who activate with a class code will appear here.');
      return;
    }
    listEl.innerHTML = studentCache.map(function (s) {
      var locked = s.lockedUntil && s.lockedUntil > Date.now();
      var badgeText = s.status === 'active' ? (locked ? 'Locked' : 'Active') : 'Disabled';
      var badgeCls = s.status === 'active'
        ? 'bg-tertiary-container text-on-tertiary-container'
        : 'bg-surface-container-high text-on-surface-variant';
      var extra = [];
      if (s.classCode) extra.push('Class ' + s.classCode);
      if (s.seeded) extra.push('Built-in account');
      if (s.resetExpiresAt && s.resetExpiresAt > Date.now()) extra.push('Reset code active until ' + U.formatDateTime(s.resetExpiresAt));
      return '<article class="rounded-DEFAULT bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">' +
        '<div class="flex items-start justify-between gap-gutter-sm">' +
        '<div class="min-w-0 flex-1">' +
        '<h3 class="font-title text-title-md text-on-surface truncate">' + esc(s.fullName) + '</h3>' +
        '<p class="font-mono text-mono-sm text-on-surface-variant">' + esc(s.studentId) + '</p>' +
        '<p class="font-body text-body-md text-on-surface-variant">' + esc(DBIT.labels.branchLabel(s.branch)) + ' · ' + esc(DBIT.labels.sectionText(s.section)) + '</p>' +
        (extra.length ? '<p class="font-label text-label-sm text-on-surface-variant">' + esc(extra.join(' · ')) + '</p>' : '') +
        '</div>' +
        '<span class="font-label text-label-sm px-gutter-sm py-1 rounded-full shrink-0 ' + badgeCls + '">' + badgeText + '</span>' +
        '</div>' +
        '<div class="flex flex-wrap items-center gap-gutter-md">' +
        (s.status === 'active' ? '<button type="button" data-action="reset-student" data-id="' + esc(s.id) + '" class="font-label text-label-sm text-primary hover:underline">Generate reset code</button>' : '') +
        (!s.seeded ? '<button type="button" data-action="toggle-student" data-id="' + esc(s.id) + '" data-status="' + (s.status === 'active' ? 'revoked' : 'active') + '" class="font-label text-label-sm text-primary hover:underline">' + (s.status === 'active' ? 'Disable' : 'Enable') + '</button>' : '') +
        (!s.seeded ? '<button type="button" data-action="delete-student" data-id="' + esc(s.id) + '" class="font-label text-label-sm text-primary hover:underline">Delete</button>' : '') +
        '</div></article>';
    }).join('');
  }

  async function refreshStudents() {
    try {
      studentCache = await DBIT.admin.listStudents();
    } catch (err) {
      studentCache = [];
      U.toast(err.message || 'Could not load student accounts.', 'error');
    }
    renderStudents();
  }

  /* ---------------------------------------------------------------------- */
  /* Init                                                                   */
  /* ---------------------------------------------------------------------- */

  H.onReady(async function () {
    var auth = await H.getAuth('staff');
    if (!auth) return;
    currentUser = auth.user;

    var signedEl = $('admin-signed-in');
    if (signedEl) {
      var rolePart = currentUser.designation && currentUser.designation !== currentUser.displayName
        ? ' · ' + currentUser.designation : '';
      signedEl.textContent = 'Signed in as ' + currentUser.displayName + rolePart +
        ' · @' + (currentUser.username || 'faculty');
    }

    // Portfolio
    fillPortfolioForm(ownProfile());
    renderPortfolioList();
    var savedList = $('faculty-saved-list');
    if (savedList) {
      savedList.addEventListener('click', async function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action="delete-faculty"]') : null;
        if (!btn) return;
        var rec = H.findById(DBIT.data.list('faculty'), btn.getAttribute('data-id'));
        if (!rec) return;
        if (!window.confirm('Delete the portfolio for ' + rec.name + '?')) return;
        try {
          await DBIT.api.remove('faculty', rec.id);
        } catch (err) {
          U.toast(err.message || 'Could not delete portfolio.', 'error');
          return;
        }
        if (rec.ownerId === currentUser.id) fillPortfolioForm(null);
        renderPortfolioList();
        U.toast('Portfolio deleted.', 'success');
      });
    }

    // Class code branch options
    var branchSel = $('cc-branch');
    if (branchSel && !branchSel.options.length) {
      var anyOpt = document.createElement('option');
      anyOpt.value = 'ANY';
      anyOpt.textContent = 'All branches';
      branchSel.appendChild(anyOpt);
      (DBIT.labels.branches || []).forEach(function (b) {
        var opt = document.createElement('option');
        opt.value = b.code;
        opt.textContent = b.label;
        branchSel.appendChild(opt);
      });
    }

    // Dismissible output boxes
    ['cc-output', 'admin-reset-output'].forEach(function (id) {
      var box = $(id);
      if (!box) return;
      box.addEventListener('click', function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('[data-dismiss-output]')) box.classList.add('hidden');
      });
    });

    // Create class code
    var ccForm = $('cc-form');
    if (ccForm) {
      ccForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var out = $('cc-output');
        var btn = $('cc-submit');
        var labelVal = $('cc-label') ? $('cc-label').value : '';
        var codeVal = $('cc-code') ? $('cc-code').value : '';
        var branchVal = $('cc-branch') ? $('cc-branch').value : 'ANY';
        var daysVal = $('cc-days') ? $('cc-days').value : '';
        var maxVal = $('cc-max') ? $('cc-max').value : '';
        U.setBusy(btn, true, 'Generating…');
        try {
          var res = await DBIT.admin.createClassCode({
            label: labelVal, code: codeVal, branch: branchVal, expiresInDays: daysVal, maxUses: maxVal
          });
          ccForm.reset();
          showOutput(out, 'Class code ready to share', res.classCode.code,
            'Share this code with first-year students. They enter it on the “I’m new here” tab along with their full name, branch and section.');
          await refreshClasses();
          U.toast('Class code created.', 'success');
        } catch (err) {
          showOutput(out, 'Could not create class code', '', err.message || 'Please try again.', true);
        } finally {
          U.setBusy(btn, false);
        }
      });
    }

    var ccList = $('class-code-list');
    if (ccList) {
      ccList.addEventListener('click', async function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        var rec = H.findById(classCache, btn.getAttribute('data-id'));
        if (!rec) return;
        try {
          if (action === 'toggle-class') {
            await DBIT.admin.updateClassCode(rec.id, { active: !rec.active });
            await refreshClasses();
            U.toast(!rec.active ? 'Class code turned on.' : 'Class code turned off. New activations are blocked.', 'success');
          } else if (action === 'delete-class') {
            if (!window.confirm('Delete class code ' + rec.code + '? Students who already activated keep their accounts.')) return;
            await DBIT.admin.deleteClassCode(rec.id);
            await refreshClasses();
            U.toast('Class code deleted.', 'success');
          }
        } catch (err) {
          U.toast(err.message || 'Action failed.', 'error');
        }
      });
    }

    // Student account actions
    var studentsList = $('students-list');
    if (studentsList) {
      studentsList.addEventListener('click', async function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        var student = H.findById(studentCache, btn.getAttribute('data-id'));
        if (!student) return;
        var out = $('admin-reset-output');
        try {
          if (action === 'reset-student') {
            var res = await DBIT.admin.generateResetCode(student.id);
            showOutput(out, 'Password reset code for ' + student.fullName, res.code,
              'Give this code to the student in person. It works for ' + res.minutes + ' minutes with temporary ID ' + res.studentId + ' on the Forgot password screen.');
            await refreshStudents();
            U.toast('Reset code generated.', 'success');
          } else if (action === 'toggle-student') {
            var nextStatus = btn.getAttribute('data-status');
            if (nextStatus === 'revoked' && !window.confirm('Disable ' + student.fullName + "'s account? They will be signed out and cannot sign in.")) return;
            await DBIT.admin.setStudentStatus(student.id, nextStatus);
            await refreshStudents();
            U.toast(nextStatus === 'revoked' ? 'Account disabled.' : 'Account enabled.', 'success');
          } else if (action === 'delete-student') {
            if (!window.confirm('Permanently delete ' + student.fullName + ' (' + student.studentId + ')? This frees the name to activate again.')) return;
            await DBIT.admin.deleteStudent(student.id);
            await refreshStudents();
            U.toast('Student account deleted.', 'success');
          }
        } catch (err) {
          U.toast(err.message || 'Action failed.', 'error');
        }
      });
    }

    await refreshClasses();
    await refreshStudents();
  });
})();
