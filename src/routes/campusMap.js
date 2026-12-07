const express = require('express');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireStudentApi, requireAdminApi } = require('../middleware/auth');

const router = express.Router();

// 1. Student: Get verified campus map stops
router.get('/api/map/stops', requireStudentApi, async (req, res) => {
  try {
    const { data, error } = await req.supabase
      .from('campus_stops')
      .select('id, name, line, description, x_coord, y_coord, sort_order')
      .order('line', { ascending: true })
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ stops: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load campus map stops.' });
  }
});

// 2. Admin/Faculty: List campus stops
router.get('/api/admin/map/stops', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { data, error } = await adminClient
      .from('campus_stops')
      .select('*')
      .order('line', { ascending: true })
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ stops: data || [] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load campus stops.' });
  }
});

// 3. Admin/Faculty: Add or update campus stop
router.post('/api/admin/map/stops', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const name = String(req.body?.name || '').trim().slice(0, 120);
    const line = ['Academic', 'Branches', 'Student Life'].includes(req.body?.line)
      ? req.body.line
      : 'Academic';
    const description = String(req.body?.description || '').trim().slice(0, 400);
    const xCoord = Math.min(320, Math.max(20, Math.round(Number(req.body?.xCoord) || 170)));
    const yCoord = Math.min(200, Math.max(20, Math.round(Number(req.body?.yCoord) || 110)));
    const sortOrder = Math.max(0, Math.round(Number(req.body?.sortOrder) || 0));

    if (!name || !description) {
      return res.status(400).json({ error: 'Stop name and description are required.' });
    }

    const { data, error } = await adminClient
      .from('campus_stops')
      .insert({
        name,
        line,
        description,
        x_coord: xCoord,
        y_coord: yCoord,
        sort_order: sortOrder,
        created_by: req.auth.userId,
      })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true, stop: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to add campus stop.' });
  }
});

// 4. Admin/Faculty: Delete campus stop
router.delete('/api/admin/map/stops/:id', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.status(503).json({ error: 'Server secret key not configured.' });

    const { error } = await adminClient.from('campus_stops').delete().eq('id', req.params.id);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete campus stop.' });
  }
});

module.exports = router;
