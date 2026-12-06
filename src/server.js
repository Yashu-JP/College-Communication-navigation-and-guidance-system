require('dotenv').config();
const path = require('path');
const express = require('express');
const {
  attachSession,
  requireStudentPage,
  requireAdminPage,
  requireStudentApi,
  requireAdminApi,
  isAdminOrFaculty,
} = require('./middleware/auth');
const authRouter = require('./routes/auth');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(attachSession);

// Auth API & OAuth routes
app.use(authRouter);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: '1% NEWS' });
});

// Role-protected API boundary examples for Student and Admin modules
app.get('/api/student/session', requireStudentApi, (req, res) => {
  res.json({
    ok: true,
    userId: req.auth.userId,
    email: req.auth.email,
    role: req.auth.role,
  });
});

app.get('/api/admin/session', requireAdminApi, (req, res) => {
  res.json({
    ok: true,
    userId: req.auth.userId,
    email: req.auth.email,
    role: req.auth.role,
  });
});

// Root redirect based on verified session
app.get('/', (req, res) => {
  if (!req.auth?.userId) {
    return res.redirect('/student-login/StudentLogin.html');
  }
  if (isAdminOrFaculty(req.auth.role)) {
    return res.redirect('/admin-panel/AdminPanel.html');
  }
  return res.redirect('/student-home/StudentHome.html');
});

// Public auth pages
app.get('/student-login/StudentLogin.html', (req, res) => {
  if (req.auth?.userId) {
    return res.redirect(
      isAdminOrFaculty(req.auth.role)
        ? '/admin-panel/AdminPanel.html'
        : '/student-home/StudentHome.html'
    );
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'student-login', 'StudentLogin.html'));
});

app.get('/admin-login/AdminLogin.html', (req, res) => {
  if (req.auth?.userId && isAdminOrFaculty(req.auth.role)) {
    return res.redirect('/admin-panel/AdminPanel.html');
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'admin-login', 'AdminLogin.html'));
});

// Protected Student Panel pages
const studentPages = [
  ['student-home', 'StudentHome.html'],
  ['clubs-directory', 'ClubsDirectory.html'],
  ['faculty-directory', 'FacultyDirectory.html'],
  ['live-recordings', 'LiveRecordings.html'],
  ['noticeboard', 'Noticeboard.html'],
  ['campus-map', 'CampusMap.html'],
];

studentPages.forEach(([dir, file]) => {
  app.get(`/${dir}/${file}`, requireStudentPage, (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, dir, file));
  });
});

// Protected Admin & Faculty Panel pages
const adminPages = [
  ['admin-panel', 'AdminPanel.html'],
  ['admin-chat', 'AdminFacultyChat.html'],
  ['admin-clubs', 'AdminClubs.html'],
  ['admin-recordings', 'AdminRecordings.html'],
  ['admin-notices', 'AdminNotices.html'],
  ['admin-map', 'AdminMap.html'],
];

adminPages.forEach(([dir, file]) => {
  app.get(`/${dir}/${file}`, requireAdminPage, (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, dir, file));
  });
});

// Fallback 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

app.listen(PORT, () => {
  console.log(`1% NEWS server running at http://localhost:${PORT}`);
});
