const express = require('express');
const multer = require('multer');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi, requireAdminApi } = require('../middleware/auth');

const router = express.Router();

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Avatar must be a PNG, JPEG, or WebP image (max 2 MB).'));
    }
    return cb(null, true);
  },
});

const cvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== 'application/pdf') {
      return cb(new Error('Faculty CV must be a PDF file (max 5 MB).'));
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

// 1. Student: List official faculty portfolios (phone-free)
router.get('/api/faculty', requireStudentApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    const { data, error } = await req.supabase
      .from('faculty_profiles')
      .select('id, name, username, department, designation, skills, linkedin_url, github_url, social_url, avatar_path, resume_pdf_path, resume_pdf_name')
      .order('name', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });

    const faculty = [];
    for (const f of data || []) {
      let avatarUrl = null;
      let resumePdfUrl = null;
      if (f.avatar_path && adminClient) {
        const { data: av } = await adminClient.storage
          .from('faculty-avatars')
          .createSignedUrl(f.avatar_path, 3600);
        avatarUrl = av?.signedUrl || null;
      }
      if (f.resume_pdf_path && adminClient) {
        const { data: signed } = await adminClient.storage
          .from('faculty-resumes')
          .createSignedUrl(f.resume_pdf_path, 3600);
        resumePdfUrl = signed?.signedUrl || null;
      }
      faculty.push({
        id: f.id,
        name: f.name,
        username: f.username,
        department: f.department,
        designation: f.designation,
        skills: f.skills || '',
        avatarUrl,
        linkedinUrl: f.linkedin_url,
        githubUrl: f.github_url,
        socialUrl: f.social_url,
        resumePdfName: f.resume_pdf_name,
        resumePdfUrl,
      });
    }

    return res.json({ faculty });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load faculty directory.' });
  }
});

// 2. Student: Load private chat messages with a specific faculty member
router.get('/api/chat/:facultyId', requireStudentApi, async (req, res) => {
  try {
    const { data, error } = await req.supabase
      .from('faculty_messages')
      .select('id, sender_role, body, created_at')
      .eq('faculty_id', req.params.facultyId)
      .eq('student_user_id', req.auth.userId)
      .order('created_at', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ messages: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load chat history.' });
  }
});

// 3. Student: Send private message to a faculty member
router.post('/api/chat/:facultyId', requireStudentApi, async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim().slice(0, 1500);
    if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });

    const { data: fac } = await req.supabase
      .from('faculty_profiles')
      .select('id')
      .eq('id', req.params.facultyId)
      .maybeSingle();

    if (!fac) return res.status(404).json({ error: 'Faculty profile not found.' });

    const { data, error } = await req.supabase
      .from('faculty_messages')
      .insert({
        faculty_id: fac.id,
        student_user_id: req.auth.userId,
        sender_user_id: req.auth.userId,
        sender_role: 'student',
        body,
      })
      .select('id, sender_role, body, created_at')
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true, message: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to send message.' });
  }
});

// 3B. Admin/Faculty: Hydrate own faculty profile (auto-initializes name & login email)
router.get('/api/admin/faculty/me', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: existingList } = await adminClient
      .from('faculty_profiles')
      .select('*')
      .eq('owner_user_id', req.auth.userId)
      .order('created_at', { ascending: true })
      .limit(1);

    let fac = existingList && existingList[0] ? existingList[0] : null;
    const loginEmail = req.auth.email || '';
    const defaultName = req.auth.fullName || (loginEmail ? loginEmail.split('@')[0] : 'Faculty Member');

    if (!fac) {
      const baseSlug = (loginEmail ? loginEmail.split('@')[0] : 'faculty')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
      const candidateUsername = `@${baseSlug || 'faculty'}`;
      const { data: clash } = await adminClient
        .from('faculty_profiles')
        .select('id')
        .eq('username', candidateUsername)
        .maybeSingle();

      const uniqueUsername = clash
        ? `${candidateUsername}_${String(req.auth.userId).slice(0, 4)}`
        : candidateUsername;

      const { data: created } = await adminClient
        .from('faculty_profiles')
        .insert({
          owner_user_id: req.auth.userId,
          name: defaultName,
          username: uniqueUsername,
          department: 'DBIT Campus',
          designation: req.auth.role === 'admin' ? 'Admin & Faculty' : 'Faculty',
        })
        .select()
        .single();
      fac = created || null;
    }

    let avatarUrl = null;
    let resumePdfUrl = null;
    if (fac?.avatar_path) {
      const { data: av } = await adminClient.storage
        .from('faculty-avatars')
        .createSignedUrl(fac.avatar_path, 3600);
      avatarUrl = av?.signedUrl || null;
    }
    if (fac?.resume_pdf_path) {
      const { data: cv } = await adminClient.storage
        .from('faculty-resumes')
        .createSignedUrl(fac.resume_pdf_path, 3600);
      resumePdfUrl = cv?.signedUrl || null;
    }

    return res.json({
      profile: {
        id: fac?.id || null,
        name: fac?.name || defaultName,
        email: loginEmail,
        username: fac?.username || '',
        department: fac?.department || 'DBIT Campus',
        designation: fac?.designation || 'Faculty',
        skills: fac?.skills || '',
        githubUrl: fac?.github_url || '',
        linkedinUrl: fac?.linkedin_url || '',
        socialUrl: fac?.social_url || '',
        avatarUrl,
        resumePdfName: fac?.resume_pdf_name || '',
        resumePdfUrl,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load faculty profile.' });
  }
});

// 3C. Admin/Faculty: Upload profile photo (avatar)
router.post('/api/admin/faculty/avatar', requireAdminApi, (req, res) => {
  avatarUpload.single('avatar')(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    if (!req.file) return res.status(400).json({ error: 'Select an image file to upload.' });

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    try {
      const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
      const ext = extMap[req.file.mimetype] || 'png';
      const storagePath = `${req.auth.userId}/avatar.${ext}`;

      const { error: storageErr } = await adminClient.storage
        .from('faculty-avatars')
        .upload(storagePath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: true,
        });

      if (storageErr) return res.status(500).json({ error: storageErr.message });

      const { data: existingList } = await adminClient
        .from('faculty_profiles')
        .select('id')
        .eq('owner_user_id', req.auth.userId)
        .order('created_at', { ascending: true })
        .limit(1);

      if (existingList && existingList[0]) {
        await adminClient
          .from('faculty_profiles')
          .update({ avatar_path: storagePath, updated_at: new Date().toISOString() })
          .eq('id', existingList[0].id);
      } else {
        const loginEmail = req.auth.email || '';
        const baseSlug = (loginEmail ? loginEmail.split('@')[0] : 'faculty')
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '');
        await adminClient.from('faculty_profiles').insert({
          owner_user_id: req.auth.userId,
          name: req.auth.fullName || baseSlug || 'Faculty Member',
          username: `@${baseSlug || 'faculty'}_${String(req.auth.userId).slice(0, 4)}`,
          department: 'DBIT Campus',
          designation: req.auth.role === 'admin' ? 'Admin & Faculty' : 'Faculty',
          avatar_path: storagePath,
        });
      }

      const { data: signed } = await adminClient.storage
        .from('faculty-avatars')
        .createSignedUrl(storagePath, 3600);

      return res.json({ ok: true, avatarUrl: signed?.signedUrl || null });
    } catch (err) {
      return res.status(500).json({ error: 'Avatar upload failed.' });
    }
  });
});

// 4. Admin/Faculty: List faculty portfolios
router.get('/api/admin/faculty', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data, error } = await adminClient
      .from('faculty_profiles')
      .select('id, owner_user_id, name, username, department, designation, skills, linkedin_url, github_url, social_url, resume_pdf_name, created_at')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ faculty: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load faculty portfolios.' });
  }
});

// 5. Admin/Faculty: Save (create/update) faculty portfolio + CV PDF
router.post('/api/admin/faculty', requireAdminApi, (req, res) => {
  cvUpload.single('resume')(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    try {
      const name = String(req.body?.name || '').trim().slice(0, 120);
      const rawUser = String(req.body?.username || '').trim().toLowerCase();
      const username = rawUser ? (rawUser.startsWith('@') ? rawUser : `@${rawUser}`) : '';
      const department = String(req.body?.department || '').trim().slice(0, 80);
      const designation = String(req.body?.designation || '').trim().slice(0, 80);
      const skills = String(req.body?.skills || '').trim().slice(0, 300);
      const linkedinUrl = sanitizeHttpUrl(req.body?.linkedinUrl);
      const githubUrl = sanitizeHttpUrl(req.body?.githubUrl);
      const socialUrl = sanitizeHttpUrl(req.body?.socialUrl);

      if (!name || !username || !department || !designation) {
        return res.status(400).json({ error: 'Name, @username, department, and designation are required.' });
      }

      const existingId = req.body?.id ? String(req.body.id).trim() : null;
      const removeResume = req.body?.removeResume === 'true';

      let existingRow = null;
      if (existingId) {
        const { data: foundById } = await adminClient
          .from('faculty_profiles')
          .select('id, resume_pdf_path')
          .eq('id', existingId)
          .maybeSingle();
        existingRow = foundById || null;
      } else {
        const { data: foundByUser } = await adminClient
          .from('faculty_profiles')
          .select('id, resume_pdf_path')
          .eq('username', username)
          .maybeSingle();
        existingRow = foundByUser || null;
      }

      let resumePdfPath = existingRow?.resume_pdf_path || null;
      let resumePdfName = undefined;

      if (removeResume && existingRow?.resume_pdf_path) {
        await adminClient.storage.from('faculty-resumes').remove([existingRow.resume_pdf_path]);
        resumePdfPath = null;
        resumePdfName = null;
      }

      if (req.file) {
        if (existingRow?.resume_pdf_path) {
          await adminClient.storage.from('faculty-resumes').remove([existingRow.resume_pdf_path]);
        }
        const cleanSlug = username.replace(/[^a-z0-9_-]/g, '');
        resumePdfPath = `${req.auth.userId}/${cleanSlug}-${Date.now()}.pdf`;
        resumePdfName = String(req.file.originalname || 'cv.pdf').slice(0, 120);
        const { error: stErr } = await adminClient.storage
          .from('faculty-resumes')
          .upload(resumePdfPath, req.file.buffer, { contentType: 'application/pdf', upsert: true });
        if (stErr) return res.status(500).json({ error: stErr.message });
      }

      const payload = {
        owner_user_id: req.auth.userId,
        name,
        username,
        department,
        designation,
        skills: skills || null,
        linkedin_url: linkedinUrl,
        github_url: githubUrl,
        social_url: socialUrl,
        updated_at: new Date().toISOString(),
      };
      if (removeResume || req.file) {
        payload.resume_pdf_path = resumePdfPath;
        payload.resume_pdf_name = resumePdfName;
      }

      const { data, error } = existingRow?.id
        ? await adminClient.from('faculty_profiles').update(payload).eq('id', existingRow.id).select().single()
        : await adminClient.from('faculty_profiles').upsert(payload, { onConflict: 'username' }).select().single();

      if (error) return res.status(400).json({ error: error.message });
      if (name) {
        await adminClient
          .from('user_profiles')
          .update({ full_name: name, updated_at: new Date().toISOString() })
          .eq('id', req.auth.userId);
      }
      return res.json({ ok: true, faculty: data });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to save faculty portfolio.' });
    }
  });
});

// 5B. Admin/Faculty: Delete ONLY uploaded Resume / CV PDF from Storage & Database
router.delete('/api/admin/faculty/:facultyId/resume', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: fac } = await adminClient
      .from('faculty_profiles')
      .select('id, resume_pdf_path')
      .eq('id', req.params.facultyId)
      .maybeSingle();

    if (!fac) return res.status(404).json({ error: 'Faculty profile not found.' });

    if (fac.resume_pdf_path) {
      await adminClient.storage.from('faculty-resumes').remove([fac.resume_pdf_path]);
    }

    const { error } = await adminClient
      .from('faculty_profiles')
      .update({
        resume_pdf_path: null,
        resume_pdf_name: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.facultyId);

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete faculty resume.' });
  }
});

// 6. Admin/Faculty: Delete faculty portfolio (and attached resume from Storage)
router.delete('/api/admin/faculty/:facultyId', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: fac } = await adminClient
      .from('faculty_profiles')
      .select('resume_pdf_path')
      .eq('id', req.params.facultyId)
      .maybeSingle();

    if (fac?.resume_pdf_path) {
      await adminClient.storage.from('faculty-resumes').remove([fac.resume_pdf_path]);
    }

    const { error } = await adminClient
      .from('faculty_profiles')
      .delete()
      .eq('id', req.params.facultyId);

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete faculty portfolio.' });
  }
});

// 7. Faculty Inbox: List ONLY student threads addressed to the logged-in teacher's own faculty profile(s)
router.get('/api/admin/chat/threads', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: myProfiles } = await adminClient
      .from('faculty_profiles')
      .select('id, username, name')
      .eq('owner_user_id', req.auth.userId);

    if (!myProfiles || myProfiles.length === 0) {
      return res.json({ facultyUsername: null, threads: [] });
    }

    const myIds = myProfiles.map((p) => p.id);
    const { data: msgs } = await adminClient
      .from('faculty_messages')
      .select('id, faculty_id, student_user_id, sender_role, body, created_at')
      .in('faculty_id', myIds)
      .order('created_at', { ascending: true });

    const studentIds = Array.from(new Set((msgs || []).map((m) => m.student_user_id)));
    let profileMap = new Map();
    if (studentIds.length > 0) {
      const { data: students } = await adminClient
        .from('user_profiles')
        .select('id, full_name, username, roll_number, batch_year, section')
        .in('id', studentIds);
      profileMap = new Map((students || []).map((s) => [s.id, s]));
    }

    const threadMap = new Map();
    for (const m of msgs || []) {
      const key = `${m.faculty_id}:${m.student_user_id}`;
      if (!threadMap.has(key)) {
        const st = profileMap.get(m.student_user_id) || {};
        threadMap.set(key, {
          facultyId: m.faculty_id,
          studentUserId: m.student_user_id,
          studentName: st.full_name || st.username || 'Student',
          studentMeta: [st.roll_number, st.section ? `Sec ${st.section}` : null].filter(Boolean).join(' · ') || 'Verified Student',
          messages: [],
        });
      }
      threadMap.get(key).messages.push({
        id: m.id,
        senderRole: m.sender_role,
        body: m.body,
        createdAt: m.created_at,
      });
    }

    return res.json({
      facultyUsername: myProfiles[0].username,
      threads: Array.from(threadMap.values()),
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load inbox threads.' });
  }
});

// 8. Faculty Inbox: Reply directly to a student thread owned by this teacher
router.post('/api/admin/chat/:facultyId/:studentUserId', requireAdminApi, async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim().slice(0, 1500);
    if (!body) return res.status(400).json({ error: 'Reply cannot be empty.' });

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: fac } = await adminClient
      .from('faculty_profiles')
      .select('id, owner_user_id')
      .eq('id', req.params.facultyId)
      .maybeSingle();

    if (!fac || fac.owner_user_id !== req.auth.userId) {
      return res.status(403).json({ error: 'You can only reply to threads addressed to your own faculty profile.' });
    }

    const { data, error } = await adminClient
      .from('faculty_messages')
      .insert({
        faculty_id: fac.id,
        student_user_id: req.params.studentUserId,
        sender_user_id: req.auth.userId,
        sender_role: 'faculty',
        body,
      })
      .select('id, sender_role, body, created_at')
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true, message: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to send reply.' });
  }
});

module.exports = router;
