/* Student Home controller */
(function () {
  'use strict';

  var H = window.DBITPages, $ = H.$, DBIT = window.DBIT, U = DBIT.utils;

  window.setChartMode = function (mode, activeBtn) {
    var lineView = $('chart-line-view');
    var barView = $('chart-bar-view');
    if (lineView && barView) {
      lineView.classList.toggle('hidden', mode !== 'line');
      barView.classList.toggle('hidden', mode !== 'bar');
    }
    document.querySelectorAll('.chart-mode-btn').forEach(function (b) {
      var isActive = b === activeBtn;
      b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      b.className = isActive
        ? 'chart-mode-btn px-gutter-sm py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-sm'
        : 'chart-mode-btn px-gutter-sm py-gutter-xs rounded-full bg-surface-container-low border border-outline-variant text-on-surface-variant font-label text-label-sm';
    });
  };

  H.onReady(async function () {
    var auth = await H.getAuth('student');
    if (!auth) return;
    var u = auth.user;

    var nameEl = $('student-name');
    if (nameEl) nameEl.textContent = u.fullName;

    var metaEl = $('student-meta');
    if (metaEl) {
      metaEl.textContent = '1st Semester · ' + DBIT.labels.branchShort(u.branch) + ' · ' +
        DBIT.labels.sectionText(u.section) + ' · ' + u.studentId;
    }

    var emailEl = $('student-email');
    if (emailEl) {
      emailEl.textContent = u.officialEmail ||
        'No college email yet — sign in with temporary ID ' + u.studentId;
    }

    var phoneEl = $('student-phone');
    if (phoneEl) phoneEl.textContent = u.phone || 'No phone number added yet';

    var avatar = document.querySelector('[data-component-id="avatar-editable"]');
    if (avatar) {
      avatar.addEventListener('click', function () {
        U.toast('Profile photo upload is not available in demo mode.');
      });
    }

    document.querySelectorAll('article button[data-component-type="chip"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        U.toast('Social links cannot be edited yet.');
      });
    });
  });
})();
