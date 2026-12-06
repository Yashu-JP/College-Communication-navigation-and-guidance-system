const crypto = require('crypto');
const express = require('express');
const { createSupabaseAdminClient } = require('../lib/supabase');
const { requireAdminApi, requireSuperAdminApi } = require('../middleware/auth');

const router = express.Router();

function matchesSectionAssignment(assignments, batchYear, section) {
  if (!section) return false;
  const targetSection = section.toUpperCase();
  const targetBatch = String(batchYear || '');
  return assignments.some(
    (a) =>
      a.section.toUpperCase() === targetSection &&
      (a.batch_year === '*' || a.batch_year === targetBatch)
  );
}

// 1. Get pending student roll-number requests scoped to caller's role & assigned sections
router.get('/api/admin/approvals/pending', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const isSuperAdmin = req.auth.role === 'admin';

    const { data: allAssignments, error: assignError } = await adminClient
      .from('section_approvers')
      .select('id, batch_year, section, teacher_user_id, teacher_email, created_at')
      .order('batch_year', { ascending: true })
      .order('section', { ascending: true });

    if (assignError) {
      return res.status(500).json({ error: assignError.message });
    }

    const myAssignments = isSuperAdmin
      ? allAssignments
      : allAssignments.filter((a) => a.teacher_user_id === req.auth.userId);

    const { data: pendingStudents, error: pendingError } = await adminClient
      .from('user_profiles')
      .select('id, email, username, roll_number, batch_year, section, approval_status, created_at')
      .eq('approval_status', 'pending')
      .not('roll_number', 'is', null)
      .order('created_at', { ascending: true });

    if (pendingError) {
      return res.status(500).json({ error: pendingError.message });
    }

    const filteredStudents = isSuperAdmin
      ? pendingStudents
      : pendingStudents.filter((st) =>
          matchesSectionAssignment(myAssignments, st.batch_year, st.section)
        );

    return res.json({
      role: req.auth.role,
      isSuperAdmin,
      assignedSections: myAssignments.map((a) => ({
        id: a.id,
        batchYear: a.batch_year,
        section: a.section,
        teacherEmail: a.teacher_email,
      })),
      allSectionApprovers: isSuperAdmin ? allAssignments : [],
      pending: filteredStudents,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load pending student approvals.' });
  }
});

// 2. Approve or reject an individual student (strictly section-enforced for faculty)
router.post('/api/admin/approvals/:studentId/decision', requireAdminApi, async (req, res) => {
  try {
    const { studentId } = req.params;
    const decision = req.body?.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const { data: student, error: fetchError } = await adminClient
      .from('user_profiles')
      .select('id, batch_year, section, approval_status')
      .eq('id', studentId)
      .maybeSingle();

    if (fetchError || !student) {
      return res.status(404).json({ error: 'Student registration not found.' });
    }

    if (req.auth.role !== 'admin') {
      const { data: myAssignments } = await adminClient
        .from('section_approvers')
        .select('batch_year, section')
        .eq('teacher_user_id', req.auth.userId);

      if (!matchesSectionAssignment(myAssignments || [], student.batch_year, student.section)) {
        return res.status(403).json({
          error: `Forbidden: You are not assigned as the Class Teacher for ${student.batch_year || ''} Section ${student.section || ''}.`,
        });
      }
    }

    const { error: updateError } = await adminClient
      .from('user_profiles')
      .update({
        approval_status: decision,
        approval_source: req.auth.role === 'admin' ? 'admin' : 'section_teacher',
        approved_by: req.auth.userId,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', studentId);

    if (updateError) {
      return res.status(500).json({ error: updateError.message });
    }

    return res.json({ ok: true, studentId, decision });
  } catch (err) {
    return res.status(500).json({ error: 'Unable to update student approval.' });
  }
});

// 3. Bulk approve pending students within caller's authorized sections
router.post('/api/admin/approvals/bulk-approve', requireAdminApi, async (req, res) => {
  try {
    const studentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
    if (studentIds.length === 0) {
      return res.status(400).json({ error: 'No students selected.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const { data: targets, error: fetchError } = await adminClient
      .from('user_profiles')
      .select('id, batch_year, section')
      .in('id', studentIds)
      .eq('approval_status', 'pending');

    if (fetchError) {
      return res.status(500).json({ error: fetchError.message });
    }

    let allowedIds = (targets || []).map((t) => t.id);
    if (req.auth.role !== 'admin') {
      const { data: myAssignments } = await adminClient
        .from('section_approvers')
        .select('batch_year, section')
        .eq('teacher_user_id', req.auth.userId);

      allowedIds = (targets || [])
        .filter((t) => matchesSectionAssignment(myAssignments || [], t.batch_year, t.section))
        .map((t) => t.id);

      if (allowedIds.length === 0) {
        return res.status(403).json({ error: 'None of the selected students belong to your assigned section.' });
      }
    }

    const { error: updateError } = await adminClient
      .from('user_profiles')
      .update({
        approval_status: 'approved',
        approval_source: req.auth.role === 'admin' ? 'admin' : 'section_teacher',
        approved_by: req.auth.userId,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .in('id', allowedIds);

    if (updateError) {
      return res.status(500).json({ error: updateError.message });
    }

    return res.json({ ok: true, approvedCount: allowedIds.length });
  } catch (err) {
    return res.status(500).json({ error: 'Bulk approval failed.' });
  }
});

// 4. Super-Admin ONLY: Assign a Class Teacher to a (batch_year, section)
router.post('/api/admin/section-approvers', requireSuperAdminApi, async (req, res) => {
  try {
    const batchYear = String(req.body?.batchYear || '*').trim() || '*';
    const section = String(req.body?.section || '').trim().toUpperCase();
    const teacherEmail = String(req.body?.teacherEmail || '').trim().toLowerCase();

    if (!/^[A-Z]{1,3}$/.test(section)) {
      return res.status(400).json({ error: 'Section must be 1–3 letters (e.g. A, I, K).' });
    }
    if (batchYear !== '*' && !/^\d{2}$/.test(batchYear)) {
      return res.status(400).json({ error: 'Batch year must be 2 digits (e.g. 26) or * for all batches.' });
    }
    if (!teacherEmail || !teacherEmail.includes('@')) {
      return res.status(400).json({ error: 'Enter a valid faculty email ID.' });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const { data: teacherProfile } = await adminClient
      .from('user_profiles')
      .select('id, email')
      .eq('email', teacherEmail)
      .maybeSingle();

    if (!teacherProfile) {
      return res.status(404).json({ error: `No registered account found for ${teacherEmail}.` });
    }

    const { data: teacherRole } = await adminClient
      .from('user_roles')
      .select('role')
      .eq('user_id', teacherProfile.id)
      .maybeSingle();

    if (!teacherRole || (teacherRole.role !== 'faculty' && teacherRole.role !== 'admin')) {
      return res.status(400).json({ error: `${teacherEmail} does not have a Faculty or Admin role.` });
    }

    const { data: saved, error: upsertError } = await adminClient
      .from('section_approvers')
      .upsert(
        {
          batch_year: batchYear,
          section,
          teacher_user_id: teacherProfile.id,
          teacher_email: teacherProfile.email,
          assigned_by: req.auth.userId,
        },
        { onConflict: 'batch_year,section' }
      )
      .select()
      .single();

    if (upsertError) {
      return res.status(500).json({ error: upsertError.message });
    }

    return res.json({ ok: true, assignment: saved });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to assign section Class Teacher.' });
  }
});

// 5. Super-Admin ONLY: Remove a section assignment
router.delete('/api/admin/section-approvers/:id', requireSuperAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const { error } = await adminClient
      .from('section_approvers')
      .delete()
      .eq('id', req.params.id);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to remove assignment.' });
  }
});

// 6. Super-Admin ONLY: Register individual FCDBIT<digits> faculty approval code
router.post('/api/admin/approval-codes', requireSuperAdminApi, async (req, res) => {
  try {
    const label = String(req.body?.label || '').trim();
    const code = String(req.body?.code || '').trim().toUpperCase();
    const assignedEmail = req.body?.assignedEmail ? String(req.body.assignedEmail).trim().toLowerCase() : null;
    const assignedRole = req.body?.assignedRole === 'admin' ? 'admin' : 'faculty';

    const prefix = (process.env.ADMIN_APPROVAL_PREFIX || 'FCDBIT').trim().toUpperCase();
    if (!label) {
      return res.status(400).json({ error: 'Provide a label (e.g. faculty name & department).' });
    }
    if (!new RegExp(`^${prefix}\\d+$`).test(code)) {
      return res.status(400).json({ error: `Code must start with ${prefix} followed by digits.` });
    }

    const adminClient = createSupabaseAdminClient();
    if (!adminClient) {
      return res.status(503).json({ error: 'Server secret key not configured.' });
    }

    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const { data, error } = await adminClient
      .from('admin_approval_codes')
      .upsert(
        {
          label,
          code_hash: codeHash,
          assigned_email: assignedEmail,
          assigned_role: assignedRole,
          is_active: true,
        },
        { onConflict: 'code_hash' }
      )
      .select('id, label, assigned_email, assigned_role, is_active, created_at')
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.json({ ok: true, codeEntry: data });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to register faculty approval code.' });
  }
});

module.exports = router;
