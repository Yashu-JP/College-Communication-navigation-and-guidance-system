const { createSupabaseServerClient, fetchUserAuthProfile } = require('../lib/supabase');

/**
 * Attaches verified Supabase client, JWT claims (via getClaims), and role/approval status to req.auth.
 */
async function attachSession(req, res, next) {
  try {
    const supabase = createSupabaseServerClient(req, res);
    req.supabase = supabase;

    const { data, error } = await supabase.auth.getClaims();
    if (error || !data?.claims?.sub) {
      req.auth = null;
      return next();
    }

    const claims = data.claims;
    const authProfile = await fetchUserAuthProfile(supabase, claims.sub);

    req.auth = {
      userId: claims.sub,
      email: authProfile?.email || claims.email || null,
      role: authProfile?.role || 'student',
      username: authProfile?.username || null,
      fullName: authProfile?.fullName || null,
      rollNumber: authProfile?.rollNumber || null,
      batchYear: authProfile?.batchYear || null,
      section: authProfile?.section || null,
      approvalStatus: authProfile?.approvalStatus || 'pending',
      approvalSource: authProfile?.approvalSource || null,
      claims,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

function isAdminOrFaculty(role) {
  return role === 'admin' || role === 'faculty';
}

function getStudentBlockedRedirect(auth) {
  if (!auth?.rollNumber) {
    return '/student-login/StudentLogin.html?complete_roll=1';
  }
  if (auth.approvalStatus === 'rejected') {
    return '/student-login/StudentLogin.html?rejected=1';
  }
  return '/student-login/StudentLogin.html?pending=1';
}

function requireStudentPage(req, res, next) {
  if (!req.auth?.userId) {
    return res.redirect('/student-login/StudentLogin.html');
  }
  if (isAdminOrFaculty(req.auth.role)) {
    return res.redirect('/admin-panel/AdminPanel.html');
  }
  if (req.auth.approvalStatus !== 'approved') {
    return res.redirect(getStudentBlockedRedirect(req.auth));
  }
  return next();
}

function requireAdminPage(req, res, next) {
  if (!req.auth?.userId) {
    return res.redirect('/admin-login/AdminLogin.html');
  }
  if (!isAdminOrFaculty(req.auth.role)) {
    return res
      .status(403)
      .type('html')
      .send(
        '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>Access Restricted — 1% NEWS</title></head>' +
          '<body style="font-family:Lato,sans-serif;background:#E8E4E1;color:#1C1B1A;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;">' +
          '<div style="max-width:420px;background:#FFFFFF;border:1px solid #DFBFBC;border-radius:16px;padding:24px;text-align:center;">' +
          '<h1 style="font-family:Crimson Pro,serif;color:#73070E;margin:0 0 8px;">403 · Access Restricted</h1>' +
          '<p style="color:#58413F;font-size:14px;line-height:1.5;margin:0 0 16px;">Student accounts cannot access Admin or Faculty pages.</p>' +
          '<a href="/student-home/StudentHome.html" style="display:inline-block;padding:10px 20px;border-radius:9999px;background:#73070E;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:13px;">Return to Student Home</a>' +
          '</div></body></html>'
      );
  }
  return next();
}

function requireAuthApi(req, res, next) {
  if (!req.auth?.userId) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  return next();
}

function requireStudentApi(req, res, next) {
  if (!req.auth?.userId) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.auth.role !== 'student') {
    return res.status(403).json({ error: 'Student account required.' });
  }
  if (req.auth.approvalStatus !== 'approved') {
    return res.status(403).json({
      error: 'Student account is awaiting Class Teacher approval.',
      approvalStatus: req.auth.approvalStatus,
    });
  }
  return next();
}

function requireAdminApi(req, res, next) {
  if (!req.auth?.userId) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (!isAdminOrFaculty(req.auth.role)) {
    return res.status(403).json({ error: 'Admin or faculty authorization required.' });
  }
  return next();
}

function requireSuperAdminApi(req, res, next) {
  if (!req.auth?.userId) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.auth.role !== 'admin') {
    return res.status(403).json({ error: 'Main Admin authorization required for this action.' });
  }
  return next();
}

module.exports = {
  attachSession,
  requireStudentPage,
  requireAdminPage,
  requireAuthApi,
  requireStudentApi,
  requireAdminApi,
  requireSuperAdminApi,
  isAdminOrFaculty,
};
