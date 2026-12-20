require('dotenv').config();
const path = require('path');
const express = require('express');
const { attachSession } = require('./middleware/auth');
const { checkSupabaseConnection } = require('./lib/supabase');
const {
  attachPortalSession,
  requirePortalStudentPage,
  requirePortalStaffPage,
} = require('./lib/portal');
const portalRouter = require('./routes/portal');
const authRouter = require('./routes/auth');
const approvalsRouter = require('./routes/approvals');
const studentRouter = require('./routes/student');
const clubsRouter = require('./routes/clubs');
const facultyRouter = require('./routes/faculty');
const recordingsRouter = require('./routes/recordings');
const noticesRouter = require('./routes/notices');
const campusMapRouter = require('./routes/campusMap');

const app = express();
const ROOT_DIR = path.join(__dirname, '..');

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Baseline security headers for HTML and API responses
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check (validates env config and live Supabase Auth/PostgREST connectivity)
// Registered before session middleware so it still reports config/Supabase outages
// instead of failing in attachSession().
app.get('/api/health', async (req, res) => {
  const supabase = await checkSupabaseConnection();
  res.status(supabase.ok ? 200 : 503).json({
    ok: supabase.ok,
    service: '1% NEWS',
    supabase,
    timestamp: new Date().toISOString(),
  });
});

// Root portal API (server-side sessions in HttpOnly cookies, data in Supabase)
app.use(attachPortalSession);
app.use('/api/portal', portalRouter);

// Root portal static assets and pages
app.use(
  '/assets',
  express.static(path.join(ROOT_DIR, 'assets'), {
    index: false,
    dotfiles: 'ignore',
    maxAge: 0,
  })
);

function sendPortalPage(dir, file) {
  const target = dir ? path.join(ROOT_DIR, dir, file) : path.join(ROOT_DIR, file);
  return (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(target);
  };
}

function redirectToPage(dir, file) {
  return (req, res) => res.redirect(`/${dir}/${file}`);
}

// Public sign-in pages
app.get('/', sendPortalPage('', 'index.html'));
app.get('/index.html', sendPortalPage('', 'index.html'));
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get('/student-login', redirectToPage('student-login', 'StudentLogin.html'));
app.get('/student-login/StudentLogin.html', sendPortalPage('student-login', 'StudentLogin.html'));
app.get('/admin-login', redirectToPage('admin-login', 'AdminLogin.html'));
app.get('/admin-login/AdminLogin.html', sendPortalPage('admin-login', 'AdminLogin.html'));

// Protected Student Portal pages
const studentPages = [
  ['student-home', 'StudentHome.html'],
  ['clubs-directory', 'ClubsDirectory.html'],
  ['faculty-directory', 'FacultyDirectory.html'],
  ['live-recordings', 'LiveRecordings.html'],
  ['noticeboard', 'Noticeboard.html'],
  ['campus-map', 'CampusMap.html'],
];

studentPages.forEach(([dir, file]) => {
  app.get(`/${dir}`, redirectToPage(dir, file));
  app.get(`/${dir}/${file}`, requirePortalStudentPage, sendPortalPage(dir, file));
});

// Protected Faculty / Admin pages
const adminPages = [
  ['admin-panel', 'AdminPanel.html'],
  ['admin-chat', 'AdminFacultyChat.html'],
  ['admin-clubs', 'AdminClubs.html'],
  ['admin-recordings', 'AdminRecordings.html'],
  ['admin-notices', 'AdminNotices.html'],
  ['admin-map', 'AdminMap.html'],
];

adminPages.forEach(([dir, file]) => {
  app.get(`/${dir}`, redirectToPage(dir, file));
  app.get(`/${dir}/${file}`, requirePortalStaffPage, sendPortalPage(dir, file));
});

// Legacy Supabase Auth session is only used by the /api/* backend modules below.
app.use(attachSession);

// Legacy module API routes
app.use(authRouter);
app.use(approvalsRouter);
app.use(studentRouter);
app.use(clubsRouter);
app.use(facultyRouter);
app.use(recordingsRouter);
app.use(noticesRouter);
app.use(campusMapRouter);

// Role-protected legacy API boundary endpoints
app.get('/api/student/session', (req, res, next) => {
  if (!req.auth?.userId) return res.status(401).json({ error: 'Authentication required.' });
  if (req.auth.role !== 'student' || req.auth.approvalStatus !== 'approved') {
    return res.status(403).json({ error: 'Student account required.' });
  }
  return res.json({
    ok: true,
    userId: req.auth.userId,
    email: req.auth.email,
    role: req.auth.role,
    rollNumber: req.auth.rollNumber,
    batchYear: req.auth.batchYear,
    section: req.auth.section,
    approvalStatus: req.auth.approvalStatus,
  });
});

app.get('/api/admin/session', (req, res) => {
  if (!req.auth?.userId) return res.status(401).json({ error: 'Authentication required.' });
  if (req.auth.role !== 'admin' && req.auth.role !== 'faculty') {
    return res.status(403).json({ error: 'Admin or faculty authorization required.' });
  }
  return res.json({
    ok: true,
    userId: req.auth.userId,
    email: req.auth.email,
    role: req.auth.role,
  });
});

// Fallback 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// JSON error handler for unexpected middleware/route failures
app.use((err, req, res, next) => {
  console.error('[server error]', err);
  if (res.headersSent) return next(err);
  const status = Number(err.status || err.statusCode || 500);
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status >= 500 ? 'Internal server error.' : (err.message || 'Request failed.'),
  });
});

module.exports = app;
