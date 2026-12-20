/*
 * 1% NEWS — sign-in / activation UI controller.
 * Loaded by the unified root index.html and by the standalone
 * student-login/StudentLogin.html and admin-login/AdminLogin.html pages.
 */
(function () {
  'use strict';

  var DBIT = window.DBIT;
  if (!DBIT) return;
  var CFG = DBIT.config || {};

  var STUDENT_PAGES = [
    'student-home/StudentHome.html',
    'clubs-directory/ClubsDirectory.html',
    'faculty-directory/FacultyDirectory.html',
    'live-recordings/LiveRecordings.html',
    'noticeboard/Noticeboard.html',
    'campus-map/CampusMap.html'
  ];
  var STAFF_PAGES = [
    'admin-panel/AdminPanel.html',
    'admin-clubs/AdminClubs.html',
    'admin-recordings/AdminRecordings.html',
    'admin-notices/AdminNotices.html',
    'admin-map/AdminMap.html',
    'admin-chat/AdminFacultyChat.html'
  ];
  var ROLE_HOME = {
    student: 'student-home/StudentHome.html',
    staff: 'admin-panel/AdminPanel.html'
  };

  // The unified login lives at the site root; legacy login pages are one folder deep.
  function basePrefix() {
    return document.body && document.body.getAttribute('data-page') === 'unified-login' ? '' : '../';
  }

  function roleHome(role) {
    return basePrefix() + (ROLE_HOME[role] || ROLE_HOME.student);
  }

  var MSG_CLASSES = {
    error: 'rounded-DEFAULT bg-primary-container border border-outline-variant px-gutter-md py-gutter-sm font-body text-body-md text-on-primary-container',
    info: 'rounded-DEFAULT bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm font-body text-body-md text-on-surface-variant',
    success: 'rounded-DEFAULT bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm font-body text-body-md text-success'
  };

  function $(id) { return document.getElementById(id); }

  function showMsg(el, text, tone) {
    if (!el) return;
    el.textContent = text || '';
    el.className = MSG_CLASSES[tone || 'info'];
    el.classList.remove('hidden');
  }

  function hideMsg(el) {
    if (!el) return;
    el.textContent = '';
    el.className = 'hidden';
  }

  function showFlex(el) {
    if (!el) return;
    el.classList.remove('hidden');
    el.classList.add('flex');
  }

  function hideFlex(el) {
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
  }

  function focusLater(el) {
    if (!el) return;
    window.setTimeout(function () { try { el.focus(); } catch (err) { /* ignore */ } }, 60);
  }

  function getNextParam() {
    try {
      var next = new URLSearchParams(window.location.search).get('next') || '';
      next = next.replace(/^\/+/, '');
      return next;
    } catch (err) { return ''; }
  }

  function destinationFor(role, next) {
    var allowed = role === 'staff' ? STAFF_PAGES : STUDENT_PAGES;
    if (next && allowed.indexOf(next) !== -1) return basePrefix() + next;
    return roleHome(role);
  }

  function bindPasswordToggles() {
    document.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('[data-toggle-password]') : null;
      if (!btn) return;
      var input = $(btn.getAttribute('data-toggle-password'));
      var icon = btn.querySelector('span');
      if (!input || !icon) return;
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      icon.textContent = show ? 'visibility_off' : 'visibility';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  }

  function showLoggedOutNotice() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('loggedout') === '1') {
        showMsg($('login-notice'), 'You have been signed out.', 'info');
      } else if (params.get('expired') === '1') {
        showMsg($('login-notice'), 'Good to see you back. Sign in again to pick up where you left off.', 'info');
      }
    } catch (err) { /* ignore */ }
  }

  /* ====================================================================== */
  /* Student login page                                                     */
  /* ====================================================================== */

  function initStudentPage(initialPending) {
    var next = getNextParam();
    var state = { tab: 'signin', step: 1, pending: initialPending || null, success: false, resendTimer: null, resendLeft: 0 };

    var tabs = $('auth-tabs');
    var tabSignin = $('tab-signin');
    var tabActivate = $('tab-activate');
    var panelSignin = $('panel-signin');
    var panelActivate = $('panel-activate');
    var panelRecovery = $('panel-recovery');
    var stepForms = { 1: $('activate-step1'), 2: $('activate-step2'), 3: $('activate-step3') };
    var successPanel = $('activate-success');
    var stepBars = [$('step-bar-1'), $('step-bar-2'), $('step-bar-3')];
    var stepLabel = $('activation-step-label');

    /* ---- Tabs & panels ---- */
    function styleTab(btn, active) {
      if (!btn) return;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.className = active
        ? 'px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-lg transition-colors'
        : 'px-gutter-md py-gutter-xs rounded-full text-on-surface-variant font-label text-label-lg transition-colors hover:text-primary';
    }

    function showTab(mode) {
      if (state.success) mode = 'activate';
      state.tab = mode;
      var isSignin = mode === 'signin';
      hideFlex(panelRecovery);
      if (tabs) { tabs.classList.remove('hidden'); tabs.classList.add('grid'); }
      if (isSignin) {
        panelSignin.classList.remove('hidden');
        hideFlex(panelActivate);
      } else {
        panelSignin.classList.add('hidden');
        showFlex(panelActivate);
      }
      styleTab(tabSignin, isSignin);
      styleTab(tabActivate, !isSignin);
      hideMsg($('signin-msg'));
      hideMsg($('activate-step1-msg'));
    }

    if (tabSignin) tabSignin.addEventListener('click', function () { showTab('signin'); });
    if (tabActivate) tabActivate.addEventListener('click', function () {
      showTab('activate');
      if (state.step === 1) focusLater($('activate-class-code'));
    });

    /* ---- Populate selects ---- */
    var branchSelect = $('activate-branch');
    var sectionSelect = $('activate-section');
    (DBIT.labels.branches || []).forEach(function (b) {
      var opt = document.createElement('option');
      opt.value = b.code;
      opt.textContent = b.label;
      branchSelect.appendChild(opt);
    });
    var noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Not assigned yet';
    sectionSelect.appendChild(noneOpt);
    (DBIT.labels.sections || []).forEach(function (s) {
      if (!s) return;
      var opt = document.createElement('option');
      opt.value = s;
      opt.textContent = 'Section ' + s;
      sectionSelect.appendChild(opt);
    });

    /* ---- Activation wizard ---- */
    function stopResendTimer() {
      if (state.resendTimer) {
        window.clearInterval(state.resendTimer);
        state.resendTimer = null;
      }
    }

    function startResendCooldown(seconds) {
      stopResendTimer();
      var btn = $('activate-resend');
      if (btn) delete btn.dataset.restart;
      state.resendLeft = Math.max(0, Math.ceil(seconds || 0));
      function paint() {
        if (!btn) return;
        if (state.resendLeft > 0) {
          btn.disabled = true;
          btn.textContent = 'Resend in ' + state.resendLeft + 's';
        } else {
          btn.disabled = false;
          btn.textContent = 'Resend code';
          stopResendTimer();
        }
      }
      paint();
      if (state.resendLeft > 0) {
        state.resendTimer = window.setInterval(function () {
          state.resendLeft -= 1;
          paint();
        }, 1000);
      }
    }

    function paintStepBars(step) {
      var activeCount = step === 'success' ? 3 : step;
      stepBars.forEach(function (bar, idx) {
        if (!bar) return;
        bar.className = idx < activeCount
          ? 'h-1.5 rounded-full bg-primary transition-colors'
          : 'h-1.5 rounded-full bg-surface-container-high transition-colors';
      });
      var labels = {
        1: 'Step 1 of 3 · Find your class',
        2: 'Step 2 of 3 · Create your password',
        3: 'Step 3 of 3 · Verify your account',
        success: 'Activated · Your first-year pass is ready'
      };
      stepLabel.textContent = labels[step] || labels[1];
    }

    function setActivateStep(step) {
      state.step = step;
      Object.keys(stepForms).forEach(function (key) {
        var form = stepForms[key];
        if (Number(key) === step) showFlex(form); else hideFlex(form);
      });
      if (step === 'success') {
        hideFlex(successPanel);
        showFlex(successPanel);
        paintStepBars('success');
        focusLater($('activate-enter-btn'));
      } else {
        hideFlex(successPanel);
        paintStepBars(step);
        var focusIds = { 1: 'activate-class-code', 2: 'activate-password', 3: 'activate-otp' };
        focusLater($(focusIds[step]));
      }
    }

    function renderPendingSummary(pending) {
      var box = $('activate-summary');
      box.innerHTML = '';
      var title = document.createElement('p');
      title.className = 'font-label text-label-lg text-on-surface';
      title.textContent = pending.fullName;
      var meta = document.createElement('p');
      meta.className = 'font-body text-label-sm text-on-surface-variant';
      meta.textContent = '1st Semester · ' + DBIT.labels.branchShort(pending.branch) + ' · ' + DBIT.labels.sectionText(pending.section);
      var cls = document.createElement('p');
      cls.className = 'font-mono text-mono-sm text-primary pt-gutter-xs';
      cls.textContent = 'Class: ' + pending.classLabel + ' (' + pending.classCode + ')';
      box.appendChild(title);
      box.appendChild(meta);
      box.appendChild(cls);
      if (pending.email) {
        var emailLine = document.createElement('p');
        emailLine.className = 'font-body text-label-sm text-on-surface-variant pt-gutter-xs break-words';
        emailLine.textContent = (pending.step === 'otp' ? 'Code sent to: ' : 'Verification email: ') + pending.email;
        box.appendChild(emailLine);
      }
    }

    function resumePendingActivation() {
      if (!state.pending) return;
      showTab('activate');
      renderPendingSummary(state.pending);
      $('activate-password').value = '';
      $('activate-confirm').value = '';
      $('activate-otp').value = '';
      hideFlex($('dev-otp-box'));
      if (state.pending.step === 'otp') {
        var email = state.pending.email || 'your email';
        var expired = state.pending.otpExpiresAt && state.pending.otpExpiresAt <= Date.now();
        showMsg(
          $('activate-step3-msg'),
          expired ? 'Your code has expired. Tap "Resend code" to get a new one.'
            : 'Enter the 6-digit code sent to ' + email + '.',
          expired ? 'error' : 'info'
        );
        setActivateStep(3);
      } else {
        hideMsg($('activate-step2-msg'));
        setActivateStep(2);
      }
    }

    resumePendingActivation();

    $('activate-step1').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('activate-step1-msg'));
      var btn = $('activate-step1-submit');
      var payload = {
        classCode: $('activate-class-code').value,
        fullName: $('activate-full-name').value,
        branch: $('activate-branch').value,
        section: $('activate-section').value,
        email: $('activate-email') ? $('activate-email').value : ''
      };
      DBIT.utils.setBusy(btn, true, 'Checking…');
      try {
        var res = await DBIT.beginActivation(payload);
        if (!res.ok) {
          showMsg($('activate-step1-msg'), res.error, 'error');
          var fieldMap = { classCode: 'activate-class-code', fullName: 'activate-full-name', branch: 'activate-branch', section: 'activate-section', email: 'activate-email' };
          focusLater($(fieldMap[res.field] || 'activate-class-code'));
          return;
        }
        state.pending = res.pending;
        renderPendingSummary(res.pending);
        $('activate-password').value = '';
        $('activate-confirm').value = '';
        hideMsg($('activate-step2-msg'));
        setActivateStep(2);
      } catch (err) {
        showMsg($('activate-step1-msg'), err.message || 'Something went wrong. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });

    $('activate-step2-back').addEventListener('click', async function () {
      await DBIT.cancelActivation();
      state.pending = null;
      hideMsg($('activate-step2-msg'));
      setActivateStep(1);
    });

    $('activate-step2').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('activate-step2-msg'));
      var pw = $('activate-password').value;
      var confirm = $('activate-confirm').value;
      var policy = DBIT.validate.password(pw);
      if (policy) { showMsg($('activate-step2-msg'), policy, 'error'); focusLater($('activate-password')); return; }
      if (pw !== confirm) { showMsg($('activate-step2-msg'), 'Passwords do not match.', 'error'); focusLater($('activate-confirm')); return; }
      var btn = $('activate-step2-submit');
      DBIT.utils.setBusy(btn, true, 'Sending code…');
      try {
        var res = await DBIT.setActivationPassword(pw);
        if (!res.ok) {
          showMsg($('activate-step2-msg'), res.error, 'error');
          return;
        }
        state.pending = res.pending;
        $('activate-otp').value = '';
        hideMsg($('activate-step3-msg'));
        if (res.devCode) {
          $('dev-otp-code').textContent = res.devCode;
          showFlex($('dev-otp-box'));
        } else {
          hideFlex($('dev-otp-box'));
          var sentTo = res.pending && res.pending.email ? res.pending.email : 'your email';
          showMsg($('activate-step3-msg'), 'We sent a 6-digit code to ' + sentTo + '. Enter it below.', 'info');
        }
        setActivateStep(3);
        startResendCooldown((CFG.otp && CFG.otp.resendCooldownSeconds) || 20);
      } catch (err) {
        showMsg($('activate-step2-msg'), err.message || 'Could not send the code. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });

    $('activate-resend').addEventListener('click', async function () {
      var btn = $('activate-resend');
      if (btn.disabled) return;
      if (btn.dataset.restart === '1') {
        stopResendTimer();
        await DBIT.cancelActivation();
        state.pending = null;
        state.success = false;
        delete btn.dataset.restart;
        btn.textContent = 'Resend code';
        $('activate-step3-submit').disabled = false;
        hideFlex($('dev-otp-box'));
        hideMsg($('activate-step3-msg'));
        hideMsg($('activate-step2-msg'));
        setActivateStep(1);
        return;
      }
      hideMsg($('activate-step3-msg'));
      btn.disabled = true;
      btn.textContent = 'Sending…';
      try {
        var res = await DBIT.resendOtp();
        if (!res.ok) {
          showMsg($('activate-step3-msg'), res.error, 'error');
          if (res.retryIn) startResendCooldown(res.retryIn);
          else btn.disabled = false;
          return;
        }
        state.pending = res.pending;
        $('activate-otp').value = '';
        if (res.devCode) {
          $('dev-otp-code').textContent = res.devCode;
          showFlex($('dev-otp-box'));
        } else {
          hideFlex($('dev-otp-box'));
        }
        showMsg($('activate-step3-msg'), 'A new code has been generated. Enter it above.', 'success');
        startResendCooldown((CFG.otp && CFG.otp.resendCooldownSeconds) || 20);
        focusLater($('activate-otp'));
      } catch (err) {
        showMsg($('activate-step3-msg'), err.message || 'Could not resend the code.', 'error');
        btn.disabled = false;
        btn.textContent = 'Resend code';
      }
    });

    $('activate-step3-back').addEventListener('click', async function () {
      stopResendTimer();
      var res;
      try {
        res = await DBIT.restartPasswordStep();
      } catch (err) {
        showMsg($('activate-step3-msg'), err.message || 'Could not restart activation.', 'error');
        return;
      }
      if (!res || !res.ok) {
        showMsg($('activate-step3-msg'), (res && res.error) || 'Could not restart activation.', 'error');
        return;
      }
      state.pending = res.pending;
      $('activate-password').value = '';
      $('activate-confirm').value = '';
      $('activate-step3-submit').disabled = false;
      hideFlex($('dev-otp-box'));
      hideMsg($('activate-step3-msg'));
      hideMsg($('activate-step2-msg'));
      setActivateStep(2);
    });

    $('activate-step3').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('activate-step3-msg'));
      var btn = $('activate-step3-submit');
      DBIT.utils.setBusy(btn, true, 'Verifying…');
      try {
        var res = await DBIT.verifyOtp($('activate-otp').value);
        if (!res.ok) {
          showMsg($('activate-step3-msg'), res.error, 'error');
          if (res.locked) {
            stopResendTimer();
            $('activate-resend').disabled = false;
            $('activate-resend').textContent = 'Start again';
            $('activate-resend').dataset.restart = '1';
            $('activate-step3-submit').disabled = true;
          }
          focusLater($('activate-otp'));
          return;
        }
        stopResendTimer();
        state.success = true;
        state.pending = null;
        hideFlex($('dev-otp-box'));
        $('success-who').textContent = res.user.fullName + ' · 1st Semester · ' +
          DBIT.labels.branchShort(res.user.branch) + ' · ' + DBIT.labels.sectionText(res.user.section);
        $('success-temp-id').textContent = res.user.studentId;
        setActivateStep('success');
      } catch (err) {
        showMsg($('activate-step3-msg'), err.message || 'Could not verify the code. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });

    $('copy-temp-id-btn').addEventListener('click', function () {
      var text = $('success-temp-id').textContent;
      DBIT.utils.copyText(text).then(function (ok) {
        DBIT.utils.toast(ok ? 'Temporary ID copied.' : 'Copy failed — note the ID down manually.', ok ? 'success' : 'error');
      });
    });

    $('activate-enter-btn').addEventListener('click', function () {
      window.location.href = destinationFor('student', next);
    });

    /* ---- Sign in ---- */
    $('signin-form').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('signin-msg'));
      var btn = $('signin-submit');
      var identifier = $('signin-identifier').value;
      var password = $('signin-password').value;
      if (!identifier.trim()) {
        showMsg($('signin-msg'), 'Enter your temporary ID or college email.', 'error');
        focusLater($('signin-identifier'));
        return;
      }
      if (!password) {
        showMsg($('signin-msg'), 'Enter your password.', 'error');
        focusLater($('signin-password'));
        return;
      }
      DBIT.utils.setBusy(btn, true, 'Signing in…');
      try {
        var res = await DBIT.signIn(identifier, password);
        if (!res.ok) {
          showMsg($('signin-msg'), res.error, 'error');
          if (res.field === 'identifier') focusLater($('signin-identifier'));
          else focusLater($('signin-password'));
          return;
        }
        if (res.user.role !== 'student') {
          await DBIT.signOut();
          var staffHint = $('role-tab-staff')
            ? 'Switch to the “Faculty / Admin” tab above to sign in.'
            : 'Use the “Faculty or admin? Sign in here” link below.';
          showMsg($('signin-msg'), 'That’s a faculty/admin account. ' + staffHint, 'error');
          return;
        }
        window.location.href = destinationFor('student', next);
      } catch (err) {
        showMsg($('signin-msg'), err.message || 'Could not sign in right now. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });

    /* ---- Forgot password / recovery ---- */
    function openRecovery() {
      hideMsg($('signin-msg'));
      hideMsg($('recovery-msg'));
      if (tabs) tabs.classList.add('hidden');
      panelSignin.classList.add('hidden');
      hideFlex(panelActivate);
      showFlex(panelRecovery);
      $('recovery-id').value = $('signin-identifier').value.trim();
      $('recovery-code').value = '';
      $('recovery-password').value = '';
      $('recovery-confirm').value = '';
      focusLater($('recovery-id').value ? $('recovery-code') : $('recovery-id'));
    }

    function hideRecovery() {
      hideFlex(panelRecovery);
    }

    $('open-recovery-btn').addEventListener('click', openRecovery);

    $('close-recovery-btn').addEventListener('click', function () {
      hideRecovery();
      showTab('signin');
    });

    $('recovery-form').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('recovery-msg'));
      var pw = $('recovery-password').value;
      var confirm = $('recovery-confirm').value;
      var policy = DBIT.validate.password(pw);
      if (policy) { showMsg($('recovery-msg'), policy, 'error'); focusLater($('recovery-password')); return; }
      if (pw !== confirm) { showMsg($('recovery-msg'), 'Passwords do not match.', 'error'); focusLater($('recovery-confirm')); return; }
      var btn = $('recovery-submit');
      DBIT.utils.setBusy(btn, true, 'Updating…');
      try {
        var res = await DBIT.resetPasswordWithCode({
          studentId: $('recovery-id').value,
          code: $('recovery-code').value,
          newPassword: pw
        });
        if (!res.ok) {
          showMsg($('recovery-msg'), res.error, 'error');
          if (res.field === 'newPassword') focusLater($('recovery-password'));
          return;
        }
        hideRecovery();
        showTab('signin');
        $('signin-identifier').value = res.studentId;
        $('signin-password').value = '';
        showMsg($('signin-msg'), 'Password updated. Sign in with your new password.', 'success');
        focusLater($('signin-password'));
      } catch (err) {
        showMsg($('recovery-msg'), err.message || 'Could not update the password. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });
  }

  /* ====================================================================== */
  /* Staff login page                                                       */
  /* ====================================================================== */

  function initStaffPage() {
    var next = getNextParam();

    $('staff-signin-form').addEventListener('submit', async function (event) {
      event.preventDefault();
      hideMsg($('staff-signin-msg'));
      var btn = $('staff-signin-submit');
      var identifier = $('staff-email').value;
      var password = $('staff-password').value;
      if (!identifier.trim()) {
        showMsg($('staff-signin-msg'), 'Enter your college email or username.', 'error');
        focusLater($('staff-email'));
        return;
      }
      if (!password) {
        showMsg($('staff-signin-msg'), 'Enter your password.', 'error');
        focusLater($('staff-password'));
        return;
      }
      DBIT.utils.setBusy(btn, true, 'Signing in…');
      try {
        var res = await DBIT.signIn(identifier, password);
        if (!res.ok) {
          showMsg($('staff-signin-msg'), res.error, 'error');
          focusLater(res.field === 'identifier' ? $('staff-email') : $('staff-password'));
          return;
        }
        if (res.user.role !== 'staff') {
          // A student account should use the student portal, never staff pages.
          await DBIT.signOut();
          var studentHint = $('role-tab-student')
            ? 'Switch to the “Student” tab above to sign in.'
            : 'Please use the student sign-in instead.';
          showMsg($('staff-signin-msg'), 'That’s a student account. ' + studentHint, 'error');
          return;
        }
        window.location.href = destinationFor('staff', next);
      } catch (err) {
        showMsg($('staff-signin-msg'), err.message || 'Could not sign in right now. Please try again.', 'error');
      } finally {
        DBIT.utils.setBusy(btn, false);
      }
    });
  }

  /* ====================================================================== */
  /* Boot                                                                   */
  /* ====================================================================== */

  async function boot() {
    bindPasswordToggles();
    showLoggedOutNotice();

    try {
      await DBIT.init();
    } catch (err) {
      showMsg($('login-notice'), err.message || 'The app could not start.', 'error');
      return;
    }

    // If a valid session already exists, skip the login screen.
    var existing = DBIT.getSession();
    if (existing) {
      window.location.replace(destinationFor(existing.user.role, getNextParam()));
      return;
    }

    var page = document.body.getAttribute('data-page') || '';
    var hasStudentForm = !!$('signin-form');
    var hasStaffForm = !!$('staff-signin-form');
    var pendingActivation = null;
    if (hasStudentForm) {
      try {
        var actRes = await DBIT.loadActivation();
        if (actRes && actRes.ok && actRes.pending) pendingActivation = actRes.pending;
      } catch (err) { /* start fresh if activation resume is unavailable */ }
    }
    if (page === 'unified-login' || (hasStudentForm && hasStaffForm)) {
      // Both portals share one entry page but keep completely separate forms.
      if (hasStudentForm) initStudentPage(pendingActivation);
      if (hasStaffForm) initStaffPage();
    } else if (page === 'student-login' || hasStudentForm) {
      initStudentPage(pendingActivation);
    } else if (page === 'admin-login' || hasStaffForm) {
      initStaffPage();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
