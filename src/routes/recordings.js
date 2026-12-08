const express = require('express');
const multer = require('multer');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi, requireAdminApi } = require('../middleware/auth');

const router = express.Router();

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Allowed media formats: MP4, WebM, MOV, MP3, M4A, WAV, OGG (max 50 MB).'));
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

function mapCategoryToFilter(category) {
  if (category === 'Podcast') return 'podcast';
  if (category === 'Cultural' || category === 'Event Video') return 'cultural';
  return 'academic';
}

// 1. Student: List recordings with signed media URLs
router.get('/api/recordings', requireStudentApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    const { data, error } = await req.supabase
      .from('recordings')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const items = [];
    for (const r of data || []) {
      let mediaUrl = r.external_url || null;
      if (r.media_path && adminClient) {
        const { data: signed } = await adminClient.storage
          .from('recordings-media')
          .createSignedUrl(r.media_path, 3600);
        mediaUrl = signed?.signedUrl || mediaUrl;
      }
      items.push({
        id: r.id,
        title: r.title,
        category: r.category,
        filterKey: r.filter_key,
        host: r.host || 'DBIT Campus Media',
        duration: r.duration || '00:00',
        mediaMime: r.media_mime || '',
        mediaUrl,
        isExternal: Boolean(r.external_url && !r.media_path),
        createdAt: r.created_at,
      });
    }

    return res.json({ recordings: items });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load recordings.' });
  }
});

// 2. Student: Log recording watch session for Activity Streak
router.post('/api/recordings/:id/watch', requireStudentApi, async (req, res) => {
  try {
    const { data: rec } = await req.supabase
      .from('recordings')
      .select('id, title')
      .eq('id', req.params.id)
      .maybeSingle();

    if (!rec) return res.status(404).json({ error: 'Recording not found.' });

    await req.supabase.from('student_activity_logs').insert({
      user_id: req.auth.userId,
      session_type: 'recording_watch',
      label: rec.title,
    });

    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to log session.' });
  }
});

// 3. Admin/Faculty: List recordings
router.get('/api/admin/recordings', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data, error } = await adminClient
      .from('recordings')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ recordings: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load recordings.' });
  }
});

// 4. Admin/Faculty: Upload file (<= 50 MB) OR link external video/Drive URL
router.post('/api/admin/recordings', requireAdminApi, (req, res) => {
  mediaUpload.single('media')(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    try {
      const title = String(req.body?.title || '').trim().slice(0, 160);
      const allowedCats = ['Event Video', 'Podcast', 'Workshop', 'Academic', 'Cultural'];
      const category = allowedCats.includes(req.body?.category) ? req.body.category : 'Workshop';
      const duration = String(req.body?.duration || '').trim().slice(0, 30);
      const host = String(req.body?.host || req.auth.email || 'DBIT Faculty').trim().slice(0, 120);
      const externalUrl = sanitizeHttpUrl(req.body?.externalUrl);

      if (!title) return res.status(400).json({ error: 'Session title is required.' });
      if (!req.file && !externalUrl) {
        return res.status(400).json({ error: 'Upload a media file (max 50 MB) or provide a Drive/Video URL.' });
      }

      let mediaPath = null;
      let mediaName = null;
      let mediaMime = null;

      if (req.file) {
        const ext = (req.file.originalname.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
        mediaPath = `${req.auth.userId}/${Date.now()}.${ext || 'mp4'}`;
        mediaName = String(req.file.originalname || 'recording').slice(0, 140);
        mediaMime = req.file.mimetype;

        const { error: stErr } = await adminClient.storage
          .from('recordings-media')
          .upload(mediaPath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });

        if (stErr) return res.status(500).json({ error: stErr.message });
      }

      const { data, error } = await adminClient
        .from('recordings')
        .insert({
          title,
          category,
          filter_key: mapCategoryToFilter(category),
          host,
          duration: duration || null,
          media_path: mediaPath,
          media_name: mediaName,
          media_mime: mediaMime,
          external_url: externalUrl,
          created_by: req.auth.userId,
        })
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ ok: true, recording: data });
    } catch (err) {
      return res.status(500).json({ error: 'Failed to publish recording.' });
    }
  });
});

// 5. Admin/Faculty: Delete recording
router.delete('/api/admin/recordings/:id', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { error } = await adminClient.from('recordings').delete().eq('id', req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete recording.' });
  }
});

module.exports = router;
