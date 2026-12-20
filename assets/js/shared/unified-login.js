/*
 * 1% NEWS — unified sign-in role switcher (root index.html only).
 * Toggles the Student and Faculty/Admin panels without touching either
 * portal's authentication logic in assets/js/shared/auth-pages.js.
 */
(function () {
  'use strict';

  var STUDENT_PAGES = [
    'student-home/StudentHome.html',
    'clubs-directory/ClubsDirectory.html',
    'faculty-directory/FacultyDirectory.html',
    'live-recordings/LiveRecordings.html',
    'noticeboard/Noticeboard.html',
    'campus-map/CampusMap.html'
  ];

  var TAB_BASE = 'dbit-role-tab inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full font-label text-label-lg transition-colors ';
  var TAB_ACTIVE = TAB_BASE + 'bg-primary text-on-primary shadow-sm';
  var TAB_IDLE = TAB_BASE + 'text-on-surface-variant hover:text-primary';

  var COPY = {
    student: {
      title: 'Welcome to DBIT. Let’s get you in.',
      copy: 'New to campus? Activate with your class code and verify your email to get a temporary ID — no USN needed yet. Faculty and admin use the same sign-in.'
    },
    staff: {
      title: 'Faculty & admin, right this way.',
      copy: 'One sign-in for DBIT teachers and campus staff. Admin is simply the faculty workspace with full campus controls.'
    }
  };

  function $(id) { return document.getElementById(id); }
  function showFlex(el) { if (!el) return; el.classList.remove('hidden'); el.classList.add('flex'); }
  function hideFlex(el) { if (!el) return; el.classList.add('hidden'); el.classList.remove('flex'); }

  function init() {
    var tabStudent = $('role-tab-student');
    var tabStaff = $('role-tab-staff');
    var studentSection = $('student-access-section');
    var staffSection = $('staff-access-section');
    if (!tabStudent || !tabStaff || !studentSection || !staffSection) return;

    var title = $('portal-hero-title');
    var copy = $('portal-hero-copy');

    function styleTab(btn, active) {
      btn.className = active ? TAB_ACTIVE : TAB_IDLE;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }

    function syncUrl(role) {
      try {
        var params = new URLSearchParams(window.location.search);
        params.set('role', role);
        params.delete('loggedout');
        params.delete('expired');
        var qs = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
      } catch (err) { /* URL sync is optional */ }
    }

    function selectRole(role, options) {
      var isStaff = role === 'staff';
      styleTab(tabStudent, !isStaff);
      styleTab(tabStaff, isStaff);
      if (isStaff) {
        hideFlex(studentSection);
        showFlex(staffSection);
      } else {
        showFlex(studentSection);
        hideFlex(staffSection);
      }
      if (title) title.textContent = COPY[isStaff ? 'staff' : 'student'].title;
      if (copy) copy.textContent = COPY[isStaff ? 'staff' : 'student'].copy;
      if (options && options.sync) syncUrl(isStaff ? 'staff' : 'student');
      if (options && options.focus) {
        window.setTimeout(function () {
          try { (isStaff ? $('staff-email') : $('signin-identifier')).focus(); } catch (err) { /* ignore */ }
        }, 40);
      }
    }

    tabStudent.addEventListener('click', function () { selectRole('student', { sync: true, focus: true }); });
    tabStaff.addEventListener('click', function () { selectRole('staff', { sync: true, focus: true }); });

    var switcher = $('role-switch');
    if (switcher) {
      switcher.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        var nextRole = tabStudent.getAttribute('aria-selected') === 'true' ? 'staff' : 'student';
        // Keep keyboard focus on the tab (do not jump into the form field).
        selectRole(nextRole, { sync: true });
        try { (nextRole === 'staff' ? tabStaff : tabStudent).focus(); } catch (err) { /* ignore */ }
      });
    }

    var initial = 'student';
    try {
      var params = new URLSearchParams(window.location.search);
      var requested = params.get('role');
      var next = (params.get('next') || '').replace(/^\/+/, '');
      if (requested === 'staff' || requested === 'student') initial = requested;
      else if (next && STUDENT_PAGES.indexOf(next) === -1) initial = 'staff';
    } catch (err) { /* default to student */ }

    selectRole(initial);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
