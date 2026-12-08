const express = require('express');
const multer = require('multer');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi } = require('../middleware/auth');

const router = express.Router();

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Avatar must be a PNG, JPEG, or WebP image.'));
    }
    return cb(null, true);
  },
});

const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== 'application/pdf') {
      return cb(new Error('Resume must be a PDF file (max 5 MB).'));
    }
    return cb(null, true);
  },
});

function sanitizeHttpUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return null;
  try {
    const u = new URL(val.startsWith('http://') || val.startsWith('https://') ? val : `https://${val}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch (err) {
    return null;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanStringList(input) {
  if (Array.isArray(input)) {
    return input.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 40);
  }
  return String(input || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);
}

function cleanObjectList(input, fields) {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const cleaned = {};
      let hasValue = false;
      fields.forEach((f) => {
        const v = String(item[f] || '').trim().slice(0, 300);
        if (v) hasValue = true;
        cleaned[f] = v;
      });
      return hasValue ? cleaned : null;
    })
    .filter(Boolean)
    .slice(0, 30);
}

async function computeActivityMetrics(supabase, userId) {
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);

  // Log daily portal check-in once per calendar day
  const { data: todayRows } = await supabase
    .from('student_activity_logs')
    .select('id')
    .eq('user_id', userId)
    .eq('activity_date', todayStr)
    .eq('session_type', 'portal_checkin')
    .limit(1);

  if (!todayRows || todayRows.length === 0) {
    await supabase.from('student_activity_logs').insert({
      user_id: userId,
      activity_date: todayStr,
      session_type: 'portal_checkin',
      label: 'Portal session',
    });
  }

  const thirtyDaysAgo = new Date(today.getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const { data: logs } = await supabase
    .from('student_activity_logs')
    .select('activity_date, session_type')
    .eq('user_id', userId)
    .gte('activity_date', thirtyDaysAgo)
    .order('activity_date', { ascending: true });

  const countsByDate = new Map();
  (logs || []).forEach((row) => {
    const d = String(row.activity_date).slice(0, 10);
    countsByDate.set(d, (countsByDate.get(d) || 0) + 1);
  });

  // Build 7-day series ending today
  const days = [];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today.getTime() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    days.push({
      date: key,
      label: dayNames[d.getUTCDay()],
      count: countsByDate.get(key) || 0,
    });
  }

  // Consecutive day streak ending today
  let streakDays = 0;
  for (let i = 0; i < 30; i += 1) {
    const d = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    if ((countsByDate.get(d) || 0) > 0) {
      streakDays += 1;
    } else {
      break;
    }
  }

  const totalSessions = (logs || []).length;
  return { days, totalSessions, streakDays };
}

// 1. Hydrate Student Home
router.get('/api/student/home', requireStudentApi, async (req, res) => {
  try {
    const userId = req.auth.userId;
    const [{ data: userProfile }, { data: studentProfile }] = await Promise.all([
      req.supabase
        .from('user_profiles')
        .select('email, username, full_name, roll_number, batch_year, section')
        .eq('id', userId)
        .maybeSingle(),
      req.supabase
        .from('student_profiles')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    const activity = await computeActivityMetrics(req.supabase, userId);

    let avatarUrl = null;
    let resumePdfUrl = null;
    const adminClient = createSupabaseAdminClient();
    if (adminClient && studentProfile) {
      if (studentProfile.avatar_path) {
        const { data } = await adminClient.storage
          .from('student-avatars')
          .createSignedUrl(studentProfile.avatar_path, 3600);
        avatarUrl = data?.signedUrl || null;
      }
      if (studentProfile.resume_pdf_path) {
        const { data } = await adminClient.storage
          .from('student-resumes')
          .createSignedUrl(studentProfile.resume_pdf_path, 3600);
        resumePdfUrl = data?.signedUrl || null;
      }
    }

    return res.json({
      profile: {
        fullName: userProfile?.full_name || '',
        username: userProfile?.username || '',
        email: userProfile?.email || req.auth.email || '',
        rollNumber: userProfile?.roll_number || '',
        batchYear: userProfile?.batch_year || '',
        section: userProfile?.section || '',
        year: studentProfile?.year || '',
        branch: studentProfile?.branch || '',
        usn: studentProfile?.usn || '',
        phone: studentProfile?.phone || '',
        githubUrl: studentProfile?.github_url || '',
        linkedinUrl: studentProfile?.linkedin_url || '',
        socialUrl: studentProfile?.social_url || '',
        avatarUrl,
        resumePdfName: studentProfile?.resume_pdf_name || '',
        resumePdfUrl,
        resumeSummary: studentProfile?.resume_summary || {},
      },
      activity,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load Student Home data.' });
  }
});

// 2. Update Student Profile & Social Links
router.put('/api/student/profile', requireStudentApi, async (req, res) => {
  try {
    const userId = req.auth.userId;
    const body = req.body || {};

    const fullName = String(body.fullName || '').trim().slice(0, 120);
    const year = String(body.year || '').trim().slice(0, 40);
    const branch = String(body.branch || '').trim().slice(0, 60);
    const usn = String(body.usn || '').trim().toUpperCase().slice(0, 30);
    const phone = String(body.phone || '').trim().slice(0, 24);
    const githubUrl = sanitizeHttpUrl(body.githubUrl);
    const linkedinUrl = sanitizeHttpUrl(body.linkedinUrl);
    const socialUrl = sanitizeHttpUrl(body.socialUrl);

    if (fullName) {
      await req.supabase
        .from('user_profiles')
        .update({ full_name: fullName, updated_at: new Date().toISOString() })
        .eq('id', userId);
    }

    const { error } = await req.supabase.from('student_profiles').upsert(
      {
        user_id: userId,
        year,
        branch,
        usn,
        phone,
        github_url: githubUrl,
        linkedin_url: linkedinUrl,
        social_url: socialUrl,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save student profile.' });
  }
});

// 3. Upload Student Avatar
router.post('/api/student/avatar', requireStudentApi, (req, res) => {
  avatarUpload.single('avatar')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Select an image file to upload.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Storage secret key not configured.' });
    }

    try {
      const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
      const ext = extMap[req.file.mimetype] || 'png';
      const storagePath = `${req.auth.userId}/avatar.${ext}`;

      const { error: storageErr } = await adminClient.storage
        .from('student-avatars')
        .upload(storagePath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: true,
        });

      if (storageErr) {
        return res.status(500).json({ error: storageErr.message });
      }

      await req.supabase.from('student_profiles').upsert(
        {
          user_id: req.auth.userId,
          avatar_path: storagePath,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );

      const { data: signed } = await adminClient.storage
        .from('student-avatars')
        .createSignedUrl(storagePath, 3600);

      return res.json({ ok: true, avatarUrl: signed?.signedUrl || null });
    } catch (err) {
      return res.status(500).json({ error: 'Avatar upload failed.' });
    }
  });
});

// 4. Upload Student Resume PDF (max 5 MB)
router.post('/api/student/resume-pdf', requireStudentApi, (req, res) => {
  resumeUpload.single('resume')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Select a PDF file (max 5 MB) to upload.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Storage secret key not configured.' });
    }

    try {
      const storagePath = `${req.auth.userId}/resume.pdf`;
      const { error: storageErr } = await adminClient.storage
        .from('student-resumes')
        .upload(storagePath, req.file.buffer, {
          contentType: 'application/pdf',
          upsert: true,
        });

      if (storageErr) {
        return res.status(500).json({ error: storageErr.message });
      }

      const fileName = String(req.file.originalname || 'resume.pdf').slice(0, 120);
      await req.supabase.from('student_profiles').upsert(
        {
          user_id: req.auth.userId,
          resume_pdf_path: storagePath,
          resume_pdf_name: fileName,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );

      await req.supabase.from('student_activity_logs').insert({
        user_id: req.auth.userId,
        session_type: 'resume_update',
        label: 'Uploaded resume PDF',
      });

      const { data: signed } = await adminClient.storage
        .from('student-resumes')
        .createSignedUrl(storagePath, 3600);

      return res.json({
        ok: true,
        resumePdfName: fileName,
        resumePdfUrl: signed?.signedUrl || null,
      });
    } catch (err) {
      return res.status(500).json({ error: 'Resume PDF upload failed.' });
    }
  });
});

// 4B. Delete Student Resume PDF from Storage & Database
router.delete('/api/student/resume-pdf', requireStudentApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Storage secret key not configured.' });
    }

    const { data: studentProfile } = await adminClient
      .from('student_profiles')
      .select('resume_pdf_path')
      .eq('user_id', req.auth.userId)
      .maybeSingle();

    if (studentProfile?.resume_pdf_path) {
      await adminClient.storage.from('student-resumes').remove([studentProfile.resume_pdf_path]);
    }

    const { error } = await adminClient
      .from('student_profiles')
      .update({
        resume_pdf_path: null,
        resume_pdf_name: null,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', req.auth.userId);

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete resume PDF.' });
  }
});

// 5. Save Digital Resume & Development Tracker Summary (Module 4)
router.put('/api/student/resume-summary', requireStudentApi, async (req, res) => {
  try {
    const body = req.body || {};
    const summary = {
      headline: String(body.headline || '').trim().slice(0, 160),
      careerObjective: String(body.careerObjective || '').trim().slice(0, 800),
      technicalSkills: cleanStringList(body.technicalSkills),
      softSkills: cleanStringList(body.softSkills),
      certifications: cleanObjectList(body.certifications, ['title', 'issuer', 'year']),
      workshopsAttended: cleanObjectList(body.workshopsAttended, ['title', 'organizer', 'date']),
      eventsCompetitions: cleanObjectList(body.eventsCompetitions, ['title', 'role', 'date']),
      projects: cleanObjectList(body.projects, ['title', 'techStack', 'description', 'link']),
      internships: cleanObjectList(body.internships, ['company', 'role', 'duration', 'description']),
      achievements: cleanObjectList(body.achievements, ['title', 'description', 'date']),
    };

    const { error } = await req.supabase.from('student_profiles').upsert(
      {
        user_id: req.auth.userId,
        resume_summary: summary,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    await req.supabase.from('student_activity_logs').insert({
      user_id: req.auth.userId,
      session_type: 'resume_update',
      label: 'Updated digital resume',
    });

    return res.json({ ok: true, resumeSummary: summary });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update digital resume.' });
  }
});

// 6. Export Printable / Save-as-PDF Digital Resume
router.get('/api/student/resume-export', requireStudentApi, async (req, res) => {
  try {
    const userId = req.auth.userId;
    const [{ data: userProfile }, { data: studentProfile }] = await Promise.all([
      req.supabase
        .from('user_profiles')
        .select('email, full_name, roll_number, batch_year, section')
        .eq('id', userId)
        .maybeSingle(),
      req.supabase
        .from('student_profiles')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    const s = studentProfile?.resume_summary || {};
    const name = escapeHtml(userProfile?.full_name || 'Student');
    const subline = [
      studentProfile?.year,
      studentProfile?.branch,
      studentProfile?.usn || userProfile?.roll_number,
    ]
      .filter(Boolean)
      .map(escapeHtml)
      .join(' · ');

    const renderTags = (arr) =>
      Array.isArray(arr) && arr.length
        ? `<div class="tags">${arr.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div>`
        : '<p class="empty">None added yet.</p>';

    const renderList = (arr, formatter) =>
      Array.isArray(arr) && arr.length
        ? `<ul>${arr.map(formatter).join('')}</ul>`
        : '<p class="empty">None added yet.</p>';

    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${name} — Digital Resume</title>
<style>
  body { font-family: Lato, Arial, sans-serif; color: #1C1B1A; background: #E8E4E1; margin: 0; padding: 24px; }
  .sheet { max-width: 760px; margin: 0 auto; background: #FFFFFF; border: 1px solid #DFBFBC; border-radius: 12px; padding: 32px; }
  .actions { max-width: 760px; margin: 0 auto 12px; display: flex; justify-content: flex-end; gap: 8px; }
  .btn { background: #73070E; color: #FFFFFF; border: 0; border-radius: 9999px; padding: 8px 18px; font-weight: 700; cursor: pointer; text-decoration: none; font-size: 13px; }
  h1 { font-family: Georgia, serif; color: #73070E; margin: 0 0 4px; font-size: 28px; }
  h2 { font-family: Georgia, serif; color: #611A15; font-size: 16px; border-bottom: 1px solid #DFBFBC; padding-bottom: 4px; margin: 20px 0 8px; }
  .meta { color: #58413F; font-size: 13px; margin: 0 0 8px; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; }
  .tags span { background: #FFEDE8; border: 1px solid #DFBFBC; color: #2F140B; padding: 3px 10px; border-radius: 9999px; font-size: 12px; }
  ul { margin: 0; padding-left: 18px; }
  li { margin-bottom: 6px; font-size: 14px; line-height: 1.4; }
  .empty { color: #8C716E; font-size: 13px; margin: 0; }
  @media print { body { background: #FFFFFF; padding: 0; } .actions { display: none; } .sheet { border: 0; padding: 0; } }
</style></head><body>
<div class="actions">
  <a class="btn" href="/student-home/StudentHome.html" style="background:#FFEDEA;color:#400203;border:1px solid #DFBFBC;">Back</a>
  <button class="btn" onclick="window.print()">Print / Save PDF</button>
</div>
<div class="sheet">
  <h1>${name}</h1>
  <p class="meta">${subline || 'Don Bosco Institute of Technology · Bengaluru'}</p>
  <p class="meta">${escapeHtml(userProfile?.email || '')}${studentProfile?.phone ? ' · ' + escapeHtml(studentProfile.phone) : ''}</p>
  ${s.headline ? `<p><strong>${escapeHtml(s.headline)}</strong></p>` : ''}
  ${s.careerObjective ? `<p>${escapeHtml(s.careerObjective)}</p>` : ''}
  <h2>Technical Skills</h2>${renderTags(s.technicalSkills)}
  <h2>Soft Skills</h2>${renderTags(s.softSkills)}
  <h2>Projects</h2>${renderList(s.projects, (p) => `<li><strong>${escapeHtml(p.title)}</strong>${p.techStack ? ` (${escapeHtml(p.techStack)})` : ''}${p.description ? ` — ${escapeHtml(p.description)}` : ''}</li>`)}
  <h2>Internships</h2>${renderList(s.internships, (i) => `<li><strong>${escapeHtml(i.role)}</strong> at ${escapeHtml(i.company)}${i.duration ? ` (${escapeHtml(i.duration)})` : ''}${i.description ? ` — ${escapeHtml(i.description)}` : ''}</li>`)}
  <h2>Certifications</h2>${renderList(s.certifications, (c) => `<li><strong>${escapeHtml(c.title)}</strong>${c.issuer ? ` · ${escapeHtml(c.issuer)}` : ''}${c.year ? ` (${escapeHtml(c.year)})` : ''}</li>`)}
  <h2>Workshops Attended</h2>${renderList(s.workshopsAttended, (w) => `<li><strong>${escapeHtml(w.title)}</strong>${w.organizer ? ` · ${escapeHtml(w.organizer)}` : ''}${w.date ? ` (${escapeHtml(w.date)})` : ''}</li>`)}
  <h2>Events & Competitions</h2>${renderList(s.eventsCompetitions, (e) => `<li><strong>${escapeHtml(e.title)}</strong>${e.role ? ` · ${escapeHtml(e.role)}` : ''}${e.date ? ` (${escapeHtml(e.date)})` : ''}</li>`)}
  <h2>Achievements</h2>${renderList(s.achievements, (a) => `<li><strong>${escapeHtml(a.title)}</strong>${a.description ? ` — ${escapeHtml(a.description)}` : ''}${a.date ? ` (${escapeHtml(a.date)})` : ''}</li>`)}
</div></body></html>`;

    return res.type('html').send(html);
  } catch (err) {
    return res.status(500).send('Failed to export resume.');
  }
});

// 7. Student Notifications Feed (aggregates real institutional updates across all pages)
router.get('/api/student/notifications', requireStudentApi, async (req, res) => {
  try {
    const [{ data: requests }, { data: notices }, { data: replies }] = await Promise.all([
      req.supabase
        .from('club_join_requests')
        .select('id, status, created_at, reviewed_at, clubs(name)')
        .eq('student_user_id', req.auth.userId)
        .order('created_at', { ascending: false })
        .limit(6),
      req.supabase
        .from('notices')
        .select('id, title, category, created_at')
        .order('created_at', { ascending: false })
        .limit(6),
      req.supabase
        .from('faculty_messages')
        .select('id, body, created_at, faculty_profiles(name, username)')
        .eq('student_user_id', req.auth.userId)
        .eq('sender_role', 'faculty')
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    const items = [
      ...(requests || []).map((r) => ({
        title: `Club request · ${r.status}`,
        body:
          r.status === 'pending'
            ? `Waiting for approval from ${r.clubs?.name || 'Club'}.`
            : `${r.clubs?.name || 'Club'} marked your membership request as ${r.status}.`,
        createdAt: r.reviewed_at || r.created_at,
        href: '../clubs-directory/ClubsDirectory.html',
      })),
      ...(notices || []).map((n) => ({
        title: `${n.category}: ${n.title}`,
        body: 'Posted on Campus Noticeboard',
        createdAt: n.created_at,
        href: '../noticeboard/Noticeboard.html',
      })),
      ...(replies || []).map((m) => ({
        title: `Reply from ${m.faculty_profiles?.name || 'Faculty'}`,
        body: String(m.body || '').slice(0, 80),
        createdAt: m.created_at,
        href: '../faculty-directory/FacultyDirectory.html',
      })),
    ].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    return res.json({ items: items.slice(0, 12) });
  } catch (err) {
    return res.json({ items: [] });
  }
});

module.exports = router;
