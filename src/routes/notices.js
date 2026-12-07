const express = require('express');
const multer = require('multer');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi, requireAdminApi } = require('../middleware/auth');

const router = express.Router();

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Attachment must be a PDF or image (max 5 MB).'));
    }
    return cb(null, true);
  },
});

// 1. Student: List active circulars & events
router.get('/api/notices', requireStudentApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    const { data, error } = await req.supabase
      .from('notices')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const notices = [];
    for (const n of data || []) {
      let attachmentUrl = null;
      if (n.attachment_path && adminClient) {
        const { data: signed } = await adminClient.storage
          .from('notice-attachments')
          .createSignedUrl(n.attachment_path, 3600);
        attachmentUrl = signed?.signedUrl || null;
      }
      notices.push({
        id: n.id,
        title: n.title,
        category: n.category,
        eventStatus: n.event_status,
        body: n.body,
        attachmentName: n.attachment_name,
        attachmentUrl,
        createdAt: n.created_at,
      });
    }

    return res.json({ notices });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load notices.' });
  }
});

// 2. Admin/Faculty: List notices
router.get('/api/admin/notices', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data, error } = await adminClient
      .from('notices')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ notices: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load notices.' });
  }
});

// 3. Admin/Faculty: Post or update notice
router.post('/api/admin/notices', requireAdminApi, (req, res) => {
  attachmentUpload.single('attachment')(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    try {
      const noticeId = req.body?.id ? String(req.body.id).trim() : null;
      const removeAttachment = req.body?.removeAttachment === 'true';
      const title = String(req.body?.title || '').trim().slice(0, 160);
      const category = ['Circular', 'Exam', 'Event'].includes(req.body?.category) ? req.body.category : 'Circular';
      const eventStatus = ['ongoing', 'upcoming', 'circular'].includes(req.body?.eventStatus)
        ? req.body.eventStatus
        : 'upcoming';
      const body = String(req.body?.body || '').trim().slice(0, 3000);

      if (!title || !body) {
        return res.status(400).json({ error: 'Title and announcement details are required.' });
      }

      let existingNotice = null;
      if (noticeId) {
        const { data: found } = await adminClient
          .from('notices')
          .select('id, attachment_path')
          .eq('id', noticeId)
          .maybeSingle();
        existingNotice = found || null;
      }

      let attachmentPath = existingNotice?.attachment_path || null;
      let attachmentName = undefined;

      if (removeAttachment && existingNotice?.attachment_path) {
        await adminClient.storage.from('notice-attachments').remove([existingNotice.attachment_path]);
        attachmentPath = null;
        attachmentName = null;
      }

      if (req.file) {
        if (existingNotice?.attachment_path) {
          await adminClient.storage.from('notice-attachments').remove([existingNotice.attachment_path]);
        }
        const ext = (req.file.originalname.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
        attachmentPath = `${req.auth.userId}/${Date.now()}.${ext || 'pdf'}`;
        attachmentName = String(req.file.originalname || 'attachment').slice(0, 140);
        const { error: stErr } = await adminClient.storage
          .from('notice-attachments')
          .upload(attachmentPath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
        if (stErr) return res.status(500).json({ error: stErr.message });
      }

      if (noticeId) {
        const updatePayload = {
          title,
          category,
          event_status: eventStatus,
          body,
        };
        if (removeAttachment || req.file) {
          updatePayload.attachment_path = attachmentPath;
          updatePayload.attachment_name = attachmentName;
        }
        const { data, error } = await adminClient
          .from('notices')
          .update(updatePayload)
          .eq('id', noticeId)
          .select()
          .single();
        if (error) return res.status(400).json({ error: error.message });
        return res.json({ ok: true, notice: data });
      }

      const { data, error } = await adminClient
        .from('notices')
        .insert({
          title,
          category,
          event_status: eventStatus,
          body,
          attachment_path: attachmentPath,
          attachment_name: req.file ? attachmentName : null,
          created_by: req.auth.userId,
        })
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ ok: true, notice: data });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to post notice.' });
    }
  });
});

// 4. Admin/Faculty: Delete notice (and remove attachment from Storage)
router.delete('/api/admin/notices/:id', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data: notice } = await adminClient
      .from('notices')
      .select('attachment_path')
      .eq('id', req.params.id)
      .maybeSingle();

    if (notice?.attachment_path) {
      await adminClient.storage.from('notice-attachments').remove([notice.attachment_path]);
    }

    const { error } = await adminClient.from('notices').delete().eq('id', req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete notice.' });
  }
});

module.exports = router;
