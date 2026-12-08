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

function canFacultyReviewStudent(allAssignments, myAssignments, st) {
  // If no section Class Teacher is assigned for this batch/section yet, route to the present teacher
  const hasExplicitOwner = matchesSectionAssignment(allAssignments || [], st.batch_year, st.section);
  if (!hasExplicitOwner) return true;
  return matchesSectionAssignment(myAssignments || [], st.batch_year, st.section);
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
      .order('created_at', { ascending: true });

    if (pendingError) {
      return res.status(500).json({ error: pendingError.message });
    }

    const filteredStudents = isSuperAdmin
      ? pendingStudents
      : pendingStudents.filter((st) => canFacultyReviewStudent(allAssignments, myAssignments, st));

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
      const { data: allAssignments } = await adminClient
        .from('section_approvers')
        .select('batch_year, section, teacher_user_id');
      const myAssignments = (allAssignments || []).filter((a) => a.teacher_user_id === req.auth.userId);

      if (!canFacultyReviewStudent(allAssignments || [], myAssignments, student)) {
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
      const { data: allAssignments } = await adminClient
        .from('section_approvers')
        .select('batch_year, section, teacher_user_id');
      const myAssignments = (allAssignments || []).filter((a) => a.teacher_user_id === req.auth.userId);

      allowedIds = (targets || [])
        .filter((t) => canFacultyReviewStudent(allAssignments || [], myAssignments, t))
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

// 8. Admin/Faculty live notifications feed (student approvals + club join requests + student chats)
router.get('/api/admin/notifications', requireAdminApi, async (req, res) => {
  try {
    const adminClient = createSupabaseAdminClient();
    if (!adminClient) return res.json({ items: [] });

    const isSuperAdmin = req.auth.role === 'admin';
    const [{ data: allAssignments }, { data: pendingStudents }, { data: clubRequests }, { data: myProfiles }] =
      await Promise.all([
        adminClient.from('section_approvers').select('batch_year, section, teacher_user_id'),
        adminClient
          .from('user_profiles')
          .select('id, email, roll_number, batch_year, section, created_at')
          .eq('approval_status', 'pending')
          .order('created_at', { ascending: false })
          .limit(10),
        adminClient
          .from('club_join_requests')
          .select('id, applicant_name, applicant_usn, created_at, clubs(name)')
          .eq('status', 'pending')
          .order('created_at', { ascending: false })
          .limit(10),
        adminClient
          .from('faculty_profiles')
          .select('id')
          .eq('owner_user_id', req.auth.userId),
      ]);

    const myAssignments = isSuperAdmin
      ? allAssignments || []
      : (allAssignments || []).filter((a) => a.teacher_user_id === req.auth.userId);

    const visibleStudents = isSuperAdmin
      ? pendingStudents || []
      : (pendingStudents || []).filter((st) => canFacultyReviewStudent(allAssignments || [], myAssignments, st));

    const items = [];
    visibleStudents.forEach((st) => {
      items.push({
        title: `Student access request (${st.roll_number || 'Roll pending'})`,
        body: `${st.email}${st.section ? ` · Section ${st.section}` : ''}`,
        createdAt: st.created_at,
        href: '../admin-panel/AdminPanel.html#pending-students-list',
      });
    });

    (clubRequests || []).forEach((r) => {
      items.push({
        title: `Club join request · ${r.clubs?.name || 'Club'}`,
        body: `${r.applicant_name} (${r.applicant_usn}) requested membership`,
        createdAt: r.created_at,
        href: '../admin-clubs/AdminClubs.html#ac-notif-bar',
      });
    });

    if (Array.isArray(myProfiles) && myProfiles.length > 0) {
      const { data: studentMsgs } = await adminClient
        .from('faculty_messages')
        .select('id, body, created_at')
        .in('faculty_id', myProfiles.map((p) => p.id))
        .eq('sender_role', 'student')
        .order('created_at', { ascending: false })
        .limit(5);

      (studentMsgs || []).forEach((m) => {
        items.push({
          title: 'New student message',
          body: String(m.body || '').slice(0, 80),
          createdAt: m.created_at,
          href: '../admin-chat/AdminFacultyChat.html',
        });
      });
    }

    items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return res.json({ items: items.slice(0, 12) });
  } catch (err) {
    return res.json({ items: [] });
  }
});

module.exports = router;
