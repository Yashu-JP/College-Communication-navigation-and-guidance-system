const express = require('express');
const multer = require('multer');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi, requireAdminApi } = require('../middleware/auth');

const router = express.Router();

const clubMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 15 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Member photo must be PNG, JPEG, or WebP (max 2 MB).'));
    }
    return cb(null, true);
  },
});

async function hydrateClubsWithMembers(adminClient, clubs, members) {
  const membersByClub = new Map();
  for (const m of members || []) {
    let photoUrl = '';
    if (m.photo_path && adminClient) {
      const { data } = await adminClient.storage
        .from('club-media')
        .createSignedUrl(m.photo_path, 3600);
      photoUrl = data?.signedUrl || '';
    }
    if (!membersByClub.has(m.club_id)) membersByClub.set(m.club_id, []);
    membersByClub.get(m.club_id).push({
      id: m.id,
      name: m.name,
      role: m.role,
      photoUrl,
      photoPath: m.photo_path || '',
    });
  }

  return (clubs || []).map((c) => ({
    id: c.id,
    name: c.name,
    handle: c.handle,
    category: c.category,
    mentor: c.mentor || '',
    does: c.does,
    specialty: c.specialty,
    roleInCollege: c.role_in_college,
    members: membersByClub.get(c.id) || [],
  }));
}

// 1. Student: List clubs, members, and student's own join request statuses
router.get('/api/clubs', requireStudentApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    const [{ data: clubs, error: clubErr }, { data: members }, { data: myRequests }] = await Promise.all([
      req.supabase.from('clubs').select('*').order('created_at', { ascending: false }),
      req.supabase.from('club_members').select('*').order('sort_order', { ascending: true }),
      req.supabase
        .from('club_join_requests')
        .select('id, club_id, status, created_at')
        .eq('student_user_id', req.auth.userId),
    ]);

    if (clubErr) return res.status(500).json({ error: clubErr.message });

    const requestByClub = new Map((myRequests || []).map((r) => [r.club_id, r]));
    const hydrated = (await hydrateClubsWithMembers(adminClient, clubs, members)).map((c) => ({
      ...c,
      myRequest: requestByClub.get(c.id) || null,
    }));

    return res.json({ clubs: hydrated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load clubs.' });
  }
});

// 2. Student: Submit membership request for a club
router.post('/api/clubs/:clubId/apply', requireStudentApi, async (req, res) => {
  try {
    const { clubId } = req.params;
    const applicantName = String(req.body?.applicantName || '').trim().slice(0, 120);
    const applicantUsn = String(req.body?.applicantUsn || '').trim().slice(0, 60);
    const note = String(req.body?.note || '').trim().slice(0, 300);

    if (!applicantName || !applicantUsn) {
      return res.status(400).json({ error: 'Your name and USN/year are required.' });
    }

    const { data: club } = await req.supabase
      .from('clubs')
      .select('id, name')
      .eq('id', clubId)
      .maybeSingle();

    if (!club) {
      return res.status(404).json({ error: 'Club not found.' });
    }

    const { data: existing } = await req.supabase
      .from('club_join_requests')
      .select('id, status')
      .eq('club_id', clubId)
      .eq('student_user_id', req.auth.userId)
      .maybeSingle();

    if (existing) {
      return res.status(409).json({
        error: `You already submitted a request for ${club.name} (status: ${existing.status}).`,
      });
    }

    const { data, error } = await req.supabase
      .from('club_join_requests')
      .insert({
        club_id: clubId,
        student_user_id: req.auth.userId,
        applicant_name: applicantName,
        applicant_usn: applicantUsn,
        note: note || null,
      })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });

    return res.json({ ok: true, request: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to submit club join request.' });
  }
});

// 3. Admin/Faculty: List clubs, members, and join requests queue
router.get('/api/admin/clubs', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const [{ data: clubs, error: clubErr }, { data: members }, { data: requests }] = await Promise.all([
      adminClient.from('clubs').select('*').order('created_at', { ascending: false }),
      adminClient.from('club_members').select('*').order('sort_order', { ascending: true }),
      adminClient
        .from('club_join_requests')
        .select('id, club_id, applicant_name, applicant_usn, note, status, created_at, clubs(name, handle)')
        .order('created_at', { ascending: false }),
    ]);

    if (clubErr) return res.status(500).json({ error: clubErr.message });

    const hydrated = await hydrateClubsWithMembers(adminClient, clubs, members);
    return res.json({ clubs: hydrated, requests: requests || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load admin clubs.' });
  }
});

// 4. Admin/Faculty: Create or update club + core team members
router.post('/api/admin/clubs', requireAdminApi, (req, res) => {
  clubMediaUpload.any()(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    try {
      const clubId = req.body?.id ? String(req.body.id).trim() : null;
      const name = String(req.body?.name || '').trim().slice(0, 120);
      const rawHandle = String(req.body?.handle || '').trim();
      const handle = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : '';
      const category = req.body?.category === 'Cultural' ? 'Cultural' : 'Technical';
      const mentor = String(req.body?.mentor || '').trim().slice(0, 120);
      const does = String(req.body?.does || '').trim().slice(0, 600);
      const specialty = String(req.body?.specialty || '').trim().slice(0, 300);
      const roleInCollege = String(req.body?.roleInCollege || '').trim().slice(0, 300);

      if (!name || !handle || !does || !specialty || !roleInCollege) {
        return res.status(400).json({ error: 'All club fields are required.' });
      }

      let membersInput = [];
      try {
        membersInput = JSON.parse(req.body?.members || '[]');
      } catch (err) {
        membersInput = [];
      }

      let savedClub = null;
      if (clubId) {
        const { data, error } = await adminClient
          .from('clubs')
          .update({
            name,
            handle,
            category,
            mentor: mentor || null,
            does,
            specialty,
            role_in_college: roleInCollege,
            updated_at: new Date().toISOString(),
          })
          .eq('id', clubId)
          .select()
          .single();
        if (error) return res.status(400).json({ error: error.message });
        savedClub = data;
        await adminClient.from('club_members').delete().eq('club_id', clubId);
      } else {
        const { data, error } = await adminClient
          .from('clubs')
          .insert({
            name,
            handle,
            category,
            mentor: mentor || null,
            does,
            specialty,
            role_in_college: roleInCollege,
            created_by: req.auth.userId,
          })
          .select()
          .single();
        if (error) return res.status(400).json({ error: error.message });
        savedClub = data;
      }

      const filesByField = new Map((req.files || []).map((f) => [f.fieldname, f]));
      const memberRows = [];

      for (let i = 0; i < membersInput.length; i += 1) {
        const m = membersInput[i];
        const mName = String(m?.name || '').trim().slice(0, 120);
        const mRole = String(m?.role || 'Core Member').trim().slice(0, 120);
        if (!mName) continue;

        let photoPath = m?.existingPhotoPath ? String(m.existingPhotoPath) : null;
        const uploaded = filesByField.get(`memberPhoto_${i}`);
        if (uploaded) {
          const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
          const ext = extMap[uploaded.mimetype] || 'png';
          const pathKey = `${savedClub.id}/member-${i}-${Date.now()}.${ext}`;
          const { error: stErr } = await adminClient.storage
            .from('club-media')
            .upload(pathKey, uploaded.buffer, { contentType: uploaded.mimetype, upsert: true });
          if (!stErr) photoPath = pathKey;
        }

        memberRows.push({
          club_id: savedClub.id,
          name: mName,
          role: mRole,
          photo_path: photoPath,
          sort_order: i,
        });
      }

      if (memberRows.length > 0) {
        await adminClient.from('club_members').insert(memberRows);
      }

      return res.json({ ok: true, club: savedClub });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to save club.' });
    }
  });
});

// 5. Admin/Faculty: Delete club (and remove member photos from Storage)
router.delete('/api/admin/clubs/:clubId', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: members } = await adminClient
      .from('club_members')
      .select('photo_path')
      .eq('club_id', req.params.clubId);

    const photoPaths = (members || []).map((m) => m.photo_path).filter(Boolean);
    if (photoPaths.length > 0) {
      await adminClient.storage.from('club-media').remove(photoPaths);
    }

    const { error } = await adminClient.from('clubs').delete().eq('id', req.params.clubId);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete club.' });
  }
});

// 6. Admin/Faculty: Approve or reject student join request
router.post('/api/admin/clubs/requests/:requestId/decision', requireAdminApi, async (req, res) => {
  try {
    const decision = req.body?.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
    }
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data, error } = await adminClient
      .from('club_join_requests')
      .update({
        status: decision,
        reviewed_by: req.auth.userId,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', req.params.requestId)
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true, request: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update join request.' });
  }
});

module.exports = router;
