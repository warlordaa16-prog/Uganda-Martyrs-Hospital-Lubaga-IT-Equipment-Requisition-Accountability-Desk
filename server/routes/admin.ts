import express from 'express';
import { getActiveDirectoryConfig, testActiveDirectoryConnection } from '../ad.ts';
import { checkpointDatabase, db, getMysqlSchemaSql, getSetting } from '../db.ts';
import { getApprovalAlertHours, sweepExpirationsAndOverdue } from '../lifecycle.ts';
import {
  createNotification,
  deliverNotificationEmail,
  getConfiguredEmailProvider,
  isEmailConfigured,
  isSmsConfigured,
  notifyAllAdmins,
} from '../mailer.ts';
import {
  type AuthenticatedRequest,
  getClientIp,
  hashPassword,
  logAudit,
  requireAdmin,
  requireAuth,
  validatePasswordStrength,
  verifyStepUpToken,
} from '../security.ts';

const router = express.Router();

const UNAVAILABLE_MESSAGE =
  'THIS EQUIPMENT IS CURRENTLY UNAVAILABLE.\n\nThe requested item is currently reserved, borrowed, under maintenance or otherwise not ready for use.\n\nPlease check its availability again later or contact the IT Department.';

router.use(requireAuth, requireAdmin);

function checkOptionalBiometricStepUp(req: AuthenticatedRequest): boolean {
  const required = getSetting('require_biometric_for_sensitive_admin', 'false') === 'true';
  if (!required || !req.user) return true;
  const credCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM webauthn_credentials WHERE user_id = ?').get(req.user.id) as { cnt: number }
  ).cnt;
  if (credCount === 0) return true;
  const token = req.headers['x-biometric-stepup'];
  return verifyStepUpToken(typeof token === 'string' ? token : undefined, req.user.id);
}

// ======================== DASHBOARD & CHARTS ========================

router.get('/dashboard', (_req, res) => {
  sweepExpirationsAndOverdue(true);

  const unitCounts = db.prepare(`
    SELECT
      COUNT(*) AS total_units,
      SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
      SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END) AS reserved_units,
      SUM(CASE WHEN status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units,
      SUM(CASE WHEN status = 'UNDER_MAINTENANCE' THEN 1 ELSE 0 END) AS maintenance_units,
      SUM(CASE WHEN status = 'DAMAGED' THEN 1 ELSE 0 END) AS damaged_units,
      SUM(CASE WHEN status IN ('RETIRED', 'LOST') THEN 1 ELSE 0 END) AS retired_or_lost
    FROM equipment_units
  `).get() as Record<string, number>;

  const overdueCount = (
    db.prepare(`
      SELECT COUNT(*) as cnt FROM issuances
      WHERE status = 'OUTSTANDING' AND date(expected_return_date) < date('now', 'localtime')
    `).get() as { cnt: number }
  ).cnt;

  const pendingRequisitions = (
    db.prepare("SELECT COUNT(*) as cnt FROM requisitions WHERE status = 'PENDING'").get() as { cnt: number }
  ).cnt;

  const statusDistribution = db.prepare(`
    SELECT status, COUNT(*) AS count
    FROM equipment_units
    GROUP BY status
    ORDER BY count DESC
  `).all();

  const borrowingTrends = db.prepare(`
    SELECT strftime('%Y-%m', issued_at) AS month, COUNT(*) AS count
    FROM issuances
    GROUP BY strftime('%Y-%m', issued_at)
    ORDER BY month ASC
    LIMIT 12
  `).all();

  const topBorrowedEquipment = db.prepare(`
    SELECT e.name, COUNT(i.id) AS borrow_count
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    GROUP BY e.id
    ORDER BY borrow_count DESC
    LIMIT 6
  `).all();

  const departmentStats = db.prepare(`
    SELECT d.name AS department_name, d.code, COUNT(i.id) AS borrow_count
    FROM departments d
    LEFT JOIN requisitions r ON r.department_id = d.id
    LEFT JOIN issuances i ON i.requisition_id = r.id
    GROUP BY d.id
    HAVING borrow_count > 0
    ORDER BY borrow_count DESC
    LIMIT 8
  `).all();

  const overdueItems = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date,
           u.asset_code, e.name AS equipment_name,
           s.full_name AS borrower_name, s.staff_number, COALESCE(d.name, 'Unassigned') AS department_name,
           CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER) AS days_overdue
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    WHERE i.status = 'OUTSTANDING' AND date(i.expected_return_date) < date('now', 'localtime')
    ORDER BY days_overdue DESC
    LIMIT 10
  `).all();

  const tatExceededCount = (
    db.prepare(`
      SELECT COUNT(DISTINCT r.id) AS cnt
      FROM requisitions r
      JOIN issuances i ON i.requisition_id = r.id
      LEFT JOIN returns ret ON ret.issuance_id = i.id
      WHERE ret.tat_exceeded = 1
         OR (i.status = 'OUTSTANDING' AND ((julianday('now') - julianday(replace(replace(i.issued_at, 'T', ' '), 'Z', ''))) * 24.0) > 24.0)
    `).get() as { cnt: number }
  ).cnt;

  const categoryStock = db.prepare(`
    SELECT c.id, c.name, c.code_prefix, c.description,
           COUNT(eu.id) AS total_units,
           SUM(CASE WHEN eu.status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
           SUM(CASE WHEN eu.status = 'RESERVED' THEN 1 ELSE 0 END) AS reserved_units,
           SUM(CASE WHEN eu.status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units
    FROM equipment_categories c
    LEFT JOIN equipment e ON e.category_id = c.id AND e.is_active = 1
    LEFT JOIN equipment_units eu ON eu.equipment_id = e.id AND eu.status NOT IN ('RETIRED', 'LOST')
    WHERE c.is_active = 1
    GROUP BY c.id
    ORDER BY c.name ASC
  `).all();

  const approvalAlertHours = getApprovalAlertHours();

  const pendingBookingRequestsRaw = db.prepare(`
    SELECT r.id, r.requisition_number, r.purpose, r.booking_mode, r.scheduled_at,
           r.required_date, r.expected_return_date, r.created_at,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours,
           s.full_name AS staff_name, s.staff_number, s.telephone AS staff_phone, s.email AS staff_email,
           COALESCE(d.name, 'Unassigned') AS department_name,
           GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', ') AS items_summary
    FROM requisitions r
    JOIN users s ON s.id = r.staff_id
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
    LEFT JOIN equipment e ON e.id = ri.equipment_id
    WHERE r.status = 'PENDING'
    GROUP BY r.id
    ORDER BY r.created_at ASC
    LIMIT 10
  `).all() as Array<Record<string, unknown>>;

  const pendingBookingRequests = pendingBookingRequestsRaw.map((r) => {
    const waitingHours = Number(r.waiting_hours || 0);
    return {
      ...r,
      waiting_hours: waitingHours,
      approval_delayed: waitingHours >= approvalAlertHours,
    };
  });

  const delayedApprovals = db.prepare(`
    SELECT r.id, r.requisition_number, r.purpose, r.created_at,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours,
           s.full_name AS staff_name, s.staff_number,
           COALESCE(d.name, 'Unassigned') AS department_name,
           COALESCE(GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', '), 'Equipment Request') AS items_summary
    FROM requisitions r
    JOIN users s ON s.id = r.staff_id
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
    LEFT JOIN equipment e ON e.id = ri.equipment_id
    WHERE r.status = 'PENDING'
      AND ((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0) >= ?
    GROUP BY r.id
    ORDER BY r.created_at ASC
    LIMIT 15
  `).all(approvalAlertHours);

  const currentlyOut = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.status,
           u.asset_code, e.name AS equipment_name,
           COALESCE(NULLIF(i.issued_to_name, ''), s.full_name) AS borrower_name,
           COALESCE(d.name, 'Unassigned') AS department_name,
           req.requisition_number,
           CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER) AS days_overdue
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    JOIN requisitions req ON req.id = i.requisition_id
    WHERE i.status = 'OUTSTANDING'
    ORDER BY i.issued_at DESC, i.id DESC
    LIMIT 15
  `).all();

  const recentlyReturned = db.prepare(`
    SELECT ret.id, ret.returned_at, ret.condition_on_return, ret.returned_by_name,
           u.asset_code, e.name AS equipment_name, i.issuance_number, req.requisition_number,
           COALESCE(d.name, 'Unassigned') AS department_name
    FROM returns ret
    JOIN issuances i ON i.id = ret.issuance_id
    JOIN equipment_units u ON u.id = ret.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN requisitions req ON req.id = i.requisition_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    ORDER BY ret.returned_at DESC, ret.id DESC
    LIMIT 15
  `).all();

  const recentRequisitionsRaw = db.prepare(`
    SELECT r.id, r.requisition_number, r.status, r.booking_mode, r.scheduled_at,
           r.required_date, r.expected_return_date, r.created_at,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours,
           s.full_name AS staff_name, COALESCE(d.name, 'Unassigned') AS department_name,
           GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', ') AS items_summary
    FROM requisitions r
    JOIN users s ON s.id = r.staff_id
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
    LEFT JOIN equipment e ON e.id = ri.equipment_id
    GROUP BY r.id
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 8
  `).all() as Array<Record<string, unknown>>;

  const recentRequisitions = recentRequisitionsRaw.map((r) => {
    const waitingHours = Number(r.waiting_hours || 0);
    return {
      ...r,
      waiting_hours: waitingHours,
      approval_delayed: String(r.status) === 'PENDING' && waitingHours >= approvalAlertHours,
    };
  });

  const recentIssuances = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.status,
           u.asset_code, e.name AS equipment_name,
           COALESCE(NULLIF(i.issued_to_name, ''), s.full_name) AS borrower_name,
           req.requisition_number,
           ret.returned_at, ret.condition_on_return
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN users s ON s.id = i.staff_id
    JOIN requisitions req ON req.id = i.requisition_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    ORDER BY i.issued_at DESC, i.id DESC
    LIMIT 8
  `).all();

  res.json({
    summary: {
      totalUnits: unitCounts.total_units || 0,
      availableUnits: unitCounts.available_units || 0,
      reservedUnits: unitCounts.reserved_units || 0,
      borrowedUnits: unitCounts.borrowed_units || 0,
      overdueCount,
      maintenanceUnits: unitCounts.maintenance_units || 0,
      damagedUnits: unitCounts.damaged_units || 0,
      pendingRequisitions,
      tatExceededCount,
      delayedApprovalCount: delayedApprovals.length,
      returnedCount: recentlyReturned.length,
    },
    approvalAlertHours,
    alerts: {
      delayedApprovals,
      currentlyOut,
      recentlyReturned,
    },
    categoryStock,
    pendingBookingRequests,
    charts: {
      statusDistribution,
      borrowingTrends,
      topBorrowedEquipment,
      departmentStats,
      outstandingVsOverdue: {
        onTimeBorrowed: Math.max(0, (unitCounts.borrowed_units || 0) - overdueCount),
        overdue: overdueCount,
      },
    },
    overdueItems,
    recentRequisitions,
    recentIssuances,
  });
});

// ======================== DEPARTMENTS ========================

router.get('/departments', (_req, res) => {
  const departments = db.prepare(`
    SELECT d.*,
      (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) AS staff_count
    FROM departments d
    ORDER BY d.name ASC
  `).all();
  res.json({ departments });
});

router.post('/departments', (req: AuthenticatedRequest, res) => {
  const { name, code, head_of_department, location } = req.body || {};
  if (!name || !code) {
    res.status(400).json({ error: 'Department name and code are required.' });
    return;
  }
  const cleanName = String(name).trim();
  const cleanCode = String(code).trim().toUpperCase();

  try {
    const info = db.prepare(`
      INSERT INTO departments (name, code, head_of_department, location)
      VALUES (?, ?, ?, ?)
    `).run(cleanName, cleanCode, String(head_of_department || '').trim(), String(location || '').trim());

    logAudit({
      userId: req.user!.id,
      action: 'DEPARTMENT_CREATED',
      entityType: 'department',
      entityId: Number(info.lastInsertRowid),
      description: `Created department "${cleanName}" (${cleanCode}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'Department name or code already exists.' });
  }
});

router.put('/departments/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { name, code, head_of_department, location, is_active } = req.body || {};
  if (!name || !code) {
    res.status(400).json({ error: 'Department name and code are required.' });
    return;
  }
  try {
    const result = db.prepare(`
      UPDATE departments
      SET name = ?, code = ?, head_of_department = ?, location = ?, is_active = ?
      WHERE id = ?
    `).run(
      String(name).trim(),
      String(code).trim().toUpperCase(),
      String(head_of_department || '').trim(),
      String(location || '').trim(),
      is_active === 0 || is_active === false ? 0 : 1,
      id
    );
    if (result.changes === 0) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    logAudit({
      userId: req.user!.id,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'department',
      entityId: id,
      description: `Updated department "${String(name).trim()}".`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Department name or code conflicts with another department.' });
  }
});

// ======================== STAFF MANAGEMENT ========================

router.get('/staff', (_req, res) => {
  const users = db.prepare(`
    SELECT u.id, u.staff_number, u.full_name, u.department_id,
           COALESCE(d.name, 'Unassigned') AS department_name,
           COALESCE(d.code, 'N/A') AS department_code,
           u.job_title, u.email, u.telephone, u.username, u.role, u.is_active,
           u.is_verified, u.auth_provider,
           u.must_change_password, u.last_login_at, u.created_at,
           (SELECT COUNT(*) FROM webauthn_credentials wc WHERE wc.user_id = u.id) AS biometric_count,
           (SELECT COUNT(*) FROM issuances i WHERE i.staff_id = u.id AND i.status = 'OUTSTANDING') AS active_borrowings
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    ORDER BY u.role ASC, u.full_name ASC
  `).all();
  res.json({ users });
});

router.post('/staff', (req: AuthenticatedRequest, res) => {
  const {
    staff_number,
    full_name,
    department_id,
    job_title,
    email,
    telephone,
    username,
    temporary_password,
    role,
  } = req.body || {};

  if (!staff_number || !full_name || !department_id || !job_title || !email || !telephone || !username || !temporary_password) {
    res.status(400).json({ error: 'All staff account fields are required.' });
    return;
  }

  const cleanStaffNo = String(staff_number).trim().toUpperCase();
  const cleanName = String(full_name).trim();
  const deptId = Number(department_id);
  const cleanTitle = String(job_title).trim();
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPhone = String(telephone).trim();
  const cleanUsername = String(username).trim().toLowerCase();
  const cleanRole = role === 'ADMIN' ? 'ADMIN' : 'STAFF';

  if (!cleanUsername) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Valid email address is required.' });
    return;
  }

  const pwErr = validatePasswordStrength(String(temporary_password));
  if (pwErr) {
    res.status(400).json({ error: `Temporary password error: ${pwErr}` });
    return;
  }

  const deptExists = db.prepare('SELECT id FROM departments WHERE id = ?').get(deptId);
  if (!deptExists) {
    res.status(400).json({ error: 'Selected department does not exist.' });
    return;
  }

  const duplicate = db.prepare(`
    SELECT id, username, email, staff_number FROM users
    WHERE LOWER(username) = ? OR LOWER(email) = ? OR UPPER(staff_number) = ?
  `).get(cleanUsername, cleanEmail, cleanStaffNo) as
    | { id: number; username: string; email: string; staff_number: string }
    | undefined;

  if (duplicate) {
    if (duplicate.username === cleanUsername) {
      res.status(409).json({ error: 'Username is already in use.' });
      return;
    }
    if (duplicate.email === cleanEmail) {
      res.status(409).json({ error: 'Email address is already in use.' });
      return;
    }
    res.status(409).json({ error: 'Staff number is already registered.' });
    return;
  }

  const passwordHash = hashPassword(String(temporary_password));

  const info = db.prepare(`
    INSERT INTO users (
      staff_number, full_name, department_id, job_title, email, telephone,
      username, password_hash, role, is_active, is_verified, must_change_password
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1)
  `).run(cleanStaffNo, cleanName, deptId, cleanTitle, cleanEmail, cleanPhone, cleanUsername, passwordHash, cleanRole);

  const newUserId = Number(info.lastInsertRowid);
  checkpointDatabase(true);
  logAudit({
    userId: req.user!.id,
    action: 'ACCOUNT_CREATED',
    entityType: 'user',
    entityId: newUserId,
    description: `Created ${cleanRole} account for ${cleanName} (${cleanStaffNo}, username: ${cleanUsername}).`,
    ipAddress: getClientIp(req),
  });

  void createNotification({
    userId: newUserId,
    type: 'ACCOUNT_CREATED',
    title: 'Welcome to Lubaga Hospital IT Equipment Desk',
    message: `Your account (${cleanUsername}) has been provisioned. Please change your temporary password upon first login and enroll biometric authentication.`,
    relatedEntityType: 'user',
    relatedEntityId: newUserId,
    sendEmail: true,
  });

  res.status(201).json({ id: newUserId });
});

router.put('/staff/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { staff_number, full_name, department_id, job_title, email, telephone, role, is_active } = req.body || {};

  const existing = db.prepare('SELECT id, username, role, is_active FROM users WHERE id = ?').get(id) as
    | { id: number; username: string; role: string; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }

  if (id === req.user!.id && (is_active === 0 || is_active === false)) {
    res.status(400).json({ error: 'You cannot deactivate your own active administrator account.' });
    return;
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanStaffNo = String(staff_number || '').trim().toUpperCase();
  if (!cleanEmail || !cleanStaffNo || !full_name || !department_id || !job_title || !telephone) {
    res.status(400).json({ error: 'All profile fields are required.' });
    return;
  }

  const dup = db.prepare(`
    SELECT id FROM users WHERE (LOWER(email) = ? OR UPPER(staff_number) = ?) AND id != ?
  `).get(cleanEmail, cleanStaffNo, id);
  if (dup) {
    res.status(409).json({ error: 'Email or staff number conflicts with another user.' });
    return;
  }

  const nextActive = is_active === 0 || is_active === false ? 0 : 1;
  const nextRole = role === 'ADMIN' ? 'ADMIN' : 'STAFF';

  db.prepare(`
    UPDATE users
    SET staff_number = ?, full_name = ?, department_id = ?, job_title = ?,
        email = ?, telephone = ?, role = ?, is_active = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(cleanStaffNo, String(full_name).trim(), Number(department_id), String(job_title).trim(), cleanEmail, String(telephone).trim(), nextRole, nextActive, id);

  if (nextActive === 0) {
    db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(id);
  }
  checkpointDatabase(true);

  const action = existing.is_active === 1 && nextActive === 0 ? 'ACCOUNT_DEACTIVATED' : 'ACCOUNT_MODIFIED';
  logAudit({
    userId: req.user!.id,
    action,
    entityType: 'user',
    entityId: id,
    description: `${action === 'ACCOUNT_DEACTIVATED' ? 'Deactivated' : 'Updated'} account "${existing.username}" (${cleanStaffNo}).`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

router.post('/staff/:id/reset-password', (req: AuthenticatedRequest, res) => {
  if (!checkOptionalBiometricStepUp(req)) {
    res.status(428).json({ error: 'Biometric step-up verification required for resetting passwords.', requireStepUp: true });
    return;
  }

  const id = Number(req.params.id);
  const { temporary_password } = req.body || {};
  if (!temporary_password) {
    res.status(400).json({ error: 'New temporary password is required.' });
    return;
  }

  const pwErr = validatePasswordStrength(String(temporary_password));
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }

  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(id) as { id: number; username: string } | undefined;
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const passwordHash = hashPassword(String(temporary_password));
  db.prepare(`
    UPDATE users
    SET password_hash = ?, must_change_password = 1, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now')
    WHERE id = ?
  `).run(passwordHash, id);

  db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(id);
  checkpointDatabase(true);

  logAudit({
    userId: req.user!.id,
    action: 'PASSWORD_RESET_BY_ADMIN',
    entityType: 'user',
    entityId: id,
    description: `Administrator reset password for "${user.username}" and enforced password change on next login.`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

router.get('/staff/:id/biometrics', (req, res) => {
  const userId = Number(req.params.id);
  const credentials = db.prepare(`
    SELECT id, credential_id, device_type, backed_up, label, created_at, last_used_at
    FROM webauthn_credentials
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(userId);
  res.json({ credentials });
});

// ======================== EQUIPMENT CATEGORIES & INVENTORY ========================

router.get('/categories', (_req, res) => {
  const categories = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM equipment e WHERE e.category_id = c.id) AS model_count,
      (SELECT COUNT(*) FROM equipment_units eu JOIN equipment e ON e.id = eu.equipment_id WHERE e.category_id = c.id) AS unit_count
    FROM equipment_categories c
    ORDER BY c.name ASC
  `).all();
  res.json({ categories });
});

router.post('/categories', (req: AuthenticatedRequest, res) => {
  const { name, code_prefix, description } = req.body || {};
  if (!name || !code_prefix) {
    res.status(400).json({ error: 'Category name and asset code prefix are required.' });
    return;
  }
  const cleanName = String(name).trim();
  const cleanPrefix = String(code_prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanPrefix || cleanPrefix.length < 2 || cleanPrefix.length > 10) {
    res.status(400).json({ error: 'Asset code prefix must be 2–10 alphanumeric characters (e.g. LAP, PROJ).' });
    return;
  }

  try {
    const info = db.prepare(`
      INSERT INTO equipment_categories (name, code_prefix, description) VALUES (?, ?, ?)
    `).run(cleanName, cleanPrefix, String(description || '').trim());

    logAudit({
      userId: req.user!.id,
      action: 'CATEGORY_CREATED',
      entityType: 'equipment_category',
      entityId: Number(info.lastInsertRowid),
      description: `Created equipment category "${cleanName}" (${cleanPrefix}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'Category name or code prefix already exists.' });
  }
});

router.put('/categories/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { name, code_prefix, description } = req.body || {};
  if (!name || !code_prefix) {
    res.status(400).json({ error: 'Category name and code prefix are required.' });
    return;
  }
  const cleanPrefix = String(code_prefix).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  try {
    const result = db.prepare(`
      UPDATE equipment_categories SET name = ?, code_prefix = ?, description = ? WHERE id = ?
    `).run(String(name).trim(), cleanPrefix, String(description || '').trim(), id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }
    logAudit({
      userId: req.user!.id,
      action: 'CATEGORY_UPDATED',
      entityType: 'equipment_category',
      entityId: id,
      description: `Updated equipment category "${String(name).trim()}".`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Category name or code prefix conflicts with an existing category.' });
  }
});

router.delete('/categories/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid category ID.' });
    return;
  }

  const existing = db.prepare('SELECT id, name, code_prefix FROM equipment_categories WHERE id = ?').get(id) as
    | { id: number; name: string; code_prefix: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }

  const modelCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM equipment WHERE category_id = ?').get(id) as { cnt: number }
  ).cnt;
  if (modelCount > 0) {
    res.status(409).json({
      error: `Cannot remove category "${existing.name}" because it still contains ${modelCount} catalog item(s). Remove or reassign those items first.`,
    });
    return;
  }

  db.prepare('DELETE FROM equipment_categories WHERE id = ?').run(id);
  checkpointDatabase(true);

  logAudit({
    userId: req.user!.id,
    action: 'CATEGORY_DELETED',
    entityType: 'equipment_category',
    entityId: id,
    description: `Removed equipment category "${existing.name}" (${existing.code_prefix}).`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

router.get('/equipment', (_req, res) => {
  sweepExpirationsAndOverdue();

  const models = db.prepare(`
    SELECT e.*, c.name AS category_name, c.code_prefix,
      COUNT(u.id) AS total_units,
      SUM(CASE WHEN u.status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
      SUM(CASE WHEN u.status = 'RESERVED' THEN 1 ELSE 0 END) AS reserved_units,
      SUM(CASE WHEN u.status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units,
      SUM(CASE WHEN u.status = 'UNDER_MAINTENANCE' THEN 1 ELSE 0 END) AS maintenance_units,
      SUM(CASE WHEN u.status = 'DAMAGED' THEN 1 ELSE 0 END) AS damaged_units
    FROM equipment e
    JOIN equipment_categories c ON c.id = e.category_id
    LEFT JOIN equipment_units u ON u.equipment_id = e.id
    GROUP BY e.id
    ORDER BY c.name ASC, e.name ASC
  `).all();

  const units = db.prepare(`
    SELECT u.*, e.name AS equipment_name, e.brand, e.model, e.category_id,
           c.name AS category_name, c.code_prefix,
           holder.full_name AS current_holder_name, holder.staff_number AS current_holder_staff_no,
           d.name AS current_holder_department,
           i.expected_return_date
    FROM equipment_units u
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    LEFT JOIN issuances i ON i.equipment_unit_id = u.id AND i.status = 'OUTSTANDING'
    LEFT JOIN users holder ON holder.id = i.staff_id
    LEFT JOIN departments d ON d.id = holder.department_id
    ORDER BY u.asset_code ASC
  `).all();

  res.json({ models, units });
});

router.post('/equipment', (req: AuthenticatedRequest, res) => {
  const { category_id, name, brand, model, description } = req.body || {};
  if (!category_id || !name) {
    res.status(400).json({ error: 'Category and equipment name are required.' });
    return;
  }
  try {
    const info = db.prepare(`
      INSERT INTO equipment (category_id, name, brand, model, description)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      Number(category_id),
      String(name).trim(),
      String(brand || '').trim(),
      String(model || '').trim(),
      String(description || '').trim()
    );

    logAudit({
      userId: req.user!.id,
      action: 'EQUIPMENT_MODEL_CREATED',
      entityType: 'equipment',
      entityId: Number(info.lastInsertRowid),
      description: `Registered equipment catalog item "${String(name).trim()}" (${String(brand || '').trim()} ${String(model || '').trim()}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'An equipment item with that exact category, name, brand, and model already exists.' });
  }
});

router.put('/equipment/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { category_id, name, brand, model, description } = req.body || {};
  if (!category_id || !name) {
    res.status(400).json({ error: 'Category and equipment name are required.' });
    return;
  }
  try {
    const result = db.prepare(`
      UPDATE equipment
      SET category_id = ?, name = ?, brand = ?, model = ?, description = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      Number(category_id),
      String(name).trim(),
      String(brand || '').trim(),
      String(model || '').trim(),
      String(description || '').trim(),
      id
    );
    if (result.changes === 0) {
      res.status(404).json({ error: 'Equipment item not found.' });
      return;
    }
    logAudit({
      userId: req.user!.id,
      action: 'EQUIPMENT_MODEL_UPDATED',
      entityType: 'equipment',
      entityId: id,
      description: `Updated equipment catalog item "${String(name).trim()}".`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Equipment catalog entry conflicts with an existing item.' });
  }
});

router.patch('/equipment/:id/toggle-active', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, name, is_active FROM equipment WHERE id = ?').get(id) as
    | { id: number; name: string; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Equipment item not found.' });
    return;
  }
  const nextActive = typeof req.body?.is_active === 'boolean' ? (req.body.is_active ? 1 : 0) : existing.is_active === 1 ? 0 : 1;
  db.prepare("UPDATE equipment SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(nextActive, id);

  logAudit({
    userId: req.user!.id,
    action: nextActive === 1 ? 'EQUIPMENT_ITEM_ENABLED' : 'EQUIPMENT_ITEM_DISABLED',
    entityType: 'equipment',
    entityId: id,
    description: `${nextActive === 1 ? 'Enabled' : 'Disabled'} equipment item "${existing.name}".`,
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true, is_active: nextActive });
});

router.delete('/equipment/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid equipment item ID.' });
    return;
  }

  const existing = db.prepare('SELECT id, name, brand, model FROM equipment WHERE id = ?').get(id) as
    | { id: number; name: string; brand: string; model: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Equipment catalog item not found.' });
    return;
  }

  const activeUnits = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM equipment_units WHERE equipment_id = ? AND status IN ('BORROWED', 'RESERVED')")
      .get(id) as { cnt: number }
  ).cnt;
  if (activeUnits > 0) {
    res.status(409).json({
      error: `Cannot remove "${existing.name}" because ${activeUnits} unit(s) are currently reserved or out with staff.`,
    });
    return;
  }

  const reqRefs = (
    db.prepare('SELECT COUNT(*) as cnt FROM requisition_items WHERE equipment_id = ?').get(id) as { cnt: number }
  ).cnt;
  const custodyRefs = (
    db
      .prepare(`
        SELECT (
          (SELECT COUNT(*) FROM reservations r JOIN equipment_units u ON u.id = r.equipment_unit_id WHERE u.equipment_id = ?) +
          (SELECT COUNT(*) FROM issuances i JOIN equipment_units u ON u.id = i.equipment_unit_id WHERE u.equipment_id = ?) +
          (SELECT COUNT(*) FROM returns ret JOIN equipment_units u ON u.id = ret.equipment_unit_id WHERE u.equipment_id = ?)
        ) AS cnt
      `)
      .get(id, id, id) as { cnt: number }
  ).cnt;

  if (reqRefs > 0 || custodyRefs > 0) {
    res.status(409).json({
      error: `Cannot permanently delete "${existing.name}" because it has historical booking or custody records. Use Disable instead to hide it from new bookings.`,
    });
    return;
  }

  const deletedUnits = db.transaction(() => {
    const unitRes = db.prepare('DELETE FROM equipment_units WHERE equipment_id = ?').run(id);
    db.prepare('DELETE FROM equipment WHERE id = ?').run(id);
    return unitRes.changes;
  }).immediate();

  checkpointDatabase(true);

  logAudit({
    userId: req.user!.id,
    action: 'EQUIPMENT_MODEL_DELETED',
    entityType: 'equipment',
    entityId: id,
    description: `Removed equipment catalog item "${existing.name}" along with ${deletedUnits} unissued physical unit(s).`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, deletedUnits });
});

function generateNextAssetCodes(prefix: string, count: number): string[] {
  const existing = db.prepare('SELECT asset_code FROM equipment_units WHERE asset_code LIKE ?').all(`${prefix}-%`) as Array<{
    asset_code: string;
  }>;
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}-(\\d+)$`);
  for (const row of existing) {
    const m = regex.exec(row.asset_code);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  const codes: string[] = [];
  for (let i = 1; i <= count; i++) {
    codes.push(`${prefix}-${String(maxNum + i).padStart(3, '0')}`);
  }
  return codes;
}

router.get('/units/next-code', (req, res) => {
  const equipmentId = Number(req.query.equipmentId);
  const eq = db.prepare(`
    SELECT c.code_prefix
    FROM equipment e
    JOIN equipment_categories c ON c.id = e.category_id
    WHERE e.id = ?
  `).get(equipmentId) as { code_prefix: string } | undefined;

  if (!eq) {
    res.status(404).json({ error: 'Equipment item not found.' });
    return;
  }
  const [nextCode] = generateNextAssetCodes(eq.code_prefix, 1);
  res.json({ nextCode });
});

router.post('/units', (req: AuthenticatedRequest, res) => {
  const {
    equipment_id,
    asset_code,
    quantity,
    serial_number,
    acquisition_date,
    physical_condition,
    current_location,
    notes,
  } = req.body || {};

  const eqId = Number(equipment_id);
  const eq = db.prepare(`
    SELECT e.id, e.name, c.code_prefix
    FROM equipment e
    JOIN equipment_categories c ON c.id = e.category_id
    WHERE e.id = ?
  `).get(eqId) as { id: number; name: string; code_prefix: string } | undefined;

  if (!eq) {
    res.status(404).json({ error: 'Equipment catalog item not found.' });
    return;
  }

  const qty = quantity ? Number(quantity) : 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    res.status(400).json({ error: 'Quantity must be between 1 and 100 units per batch.' });
    return;
  }

  const cond = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR'].includes(String(physical_condition))
    ? String(physical_condition)
    : 'GOOD';
  const loc = String(current_location || 'IT Equipment Store').trim() || 'IT Equipment Store';
  const acqDate = String(acquisition_date || '').trim();
  const cleanNotes = String(notes || '').trim();

  try {
    const createdCodes = db.transaction(() => {
      const codes =
        qty === 1 && asset_code && String(asset_code).trim()
          ? [String(asset_code).trim().toUpperCase()]
          : generateNextAssetCodes(eq.code_prefix, qty);

      const insertStmt = db.prepare(`
        INSERT INTO equipment_units (
          equipment_id, asset_code, serial_number, acquisition_date,
          physical_condition, current_location, status, notes
        ) VALUES (?, ?, ?, ?, ?, ?, 'AVAILABLE', ?)
      `);

      for (let idx = 0; idx < codes.length; idx++) {
        const code = codes[idx];
        const serial = qty === 1 ? String(serial_number || '').trim() : '';
        const info = insertStmt.run(eqId, code, serial, acqDate, cond, loc, cleanNotes);
        logAudit({
          userId: req.user!.id,
          action: 'EQUIPMENT_UNIT_REGISTERED',
          entityType: 'equipment_unit',
          entityId: Number(info.lastInsertRowid),
          description: `Registered physical unit ${code} (${eq.name}) in location "${loc}".`,
          ipAddress: getClientIp(req),
        });
      }
      return codes;
    }).immediate();

    res.status(201).json({ assetCodes: createdCodes });
  } catch {
    res.status(409).json({ error: 'Asset code already exists. Every physical unit must have a unique asset code.' });
  }
});

router.put('/units/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { asset_code, serial_number, acquisition_date, physical_condition, current_location, status, notes } = req.body || {};

  const existing = db.prepare('SELECT id, asset_code, status FROM equipment_units WHERE id = ?').get(id) as
    | { id: number; asset_code: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Equipment unit not found.' });
    return;
  }

  // Enforce lifecycle integrity: BORROWED / RESERVED units cannot be manually flipped to AVAILABLE without formal return/release
  const requestedStatus = String(status || existing.status);
  if ((existing.status === 'BORROWED' || existing.status === 'RESERVED') && requestedStatus !== existing.status) {
    res.status(400).json({
      error: `Cannot manually change status of a ${existing.status} unit. Use the formal Return or Reservation Release workflow.`,
    });
    return;
  }
  if ((requestedStatus === 'BORROWED' || requestedStatus === 'RESERVED') && requestedStatus !== existing.status) {
    res.status(400).json({
      error: 'Units can only become RESERVED via Requisition Approval and BORROWED via Physical Issuance.',
    });
    return;
  }

  const allowedManual = ['AVAILABLE', 'UNDER_MAINTENANCE', 'DAMAGED', 'RETIRED', 'LOST'];
  if (requestedStatus !== existing.status && !allowedManual.includes(requestedStatus)) {
    res.status(400).json({ error: 'Invalid equipment status.' });
    return;
  }

  try {
    db.prepare(`
      UPDATE equipment_units
      SET asset_code = ?, serial_number = ?, acquisition_date = ?, physical_condition = ?,
          current_location = ?, status = ?, notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      String(asset_code || existing.asset_code).trim().toUpperCase(),
      String(serial_number || '').trim(),
      String(acquisition_date || '').trim(),
      ['EXCELLENT', 'GOOD', 'FAIR', 'POOR'].includes(String(physical_condition)) ? String(physical_condition) : 'GOOD',
      String(current_location || 'IT Equipment Store').trim(),
      requestedStatus,
      String(notes || '').trim(),
      id
    );

    logAudit({
      userId: req.user!.id,
      action: requestedStatus !== existing.status ? 'EQUIPMENT_STATUS_CHANGED' : 'EQUIPMENT_UNIT_UPDATED',
      entityType: 'equipment_unit',
      entityId: id,
      description: `Updated unit ${existing.asset_code} (status: ${existing.status} -> ${requestedStatus}).`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch {
    res.status(409).json({ error: 'Asset code conflicts with another unit.' });
  }
});

router.delete('/units/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid unit ID.' });
    return;
  }

  const existing = db
    .prepare(`
      SELECT u.id, u.asset_code, u.status, e.name AS equipment_name
      FROM equipment_units u
      JOIN equipment e ON e.id = u.equipment_id
      WHERE u.id = ?
    `)
    .get(id) as { id: number; asset_code: string; status: string; equipment_name: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Equipment unit not found.' });
    return;
  }

  if (existing.status === 'BORROWED' || existing.status === 'RESERVED') {
    res.status(409).json({
      error: `Cannot remove physical unit ${existing.asset_code} while it is ${existing.status}. Use Return or Release Reservation first.`,
    });
    return;
  }

  const historyRefs = (
    db
      .prepare(`
        SELECT (
          (SELECT COUNT(*) FROM reservations WHERE equipment_unit_id = ?) +
          (SELECT COUNT(*) FROM issuances WHERE equipment_unit_id = ?) +
          (SELECT COUNT(*) FROM returns WHERE equipment_unit_id = ?)
        ) AS cnt
      `)
      .get(id, id, id) as { cnt: number }
  ).cnt;

  if (historyRefs > 0) {
    res.status(409).json({
      error: `Physical unit ${existing.asset_code} has historical custody records and cannot be permanently deleted. Edit its status to Retired or Lost instead.`,
    });
    return;
  }

  db.prepare('DELETE FROM equipment_units WHERE id = ?').run(id);
  checkpointDatabase(true);

  logAudit({
    userId: req.user!.id,
    action: 'EQUIPMENT_UNIT_DELETED',
    entityType: 'equipment_unit',
    entityId: id,
    description: `Removed physical unit ${existing.asset_code} (${existing.equipment_name}).`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, assetCode: existing.asset_code });
});

// ======================== REQUISITION APPROVAL & RESERVATION ENGINE ========================

router.get('/requisitions', (req, res) => {
  sweepExpirationsAndOverdue();
  const approvalAlertHours = getApprovalAlertHours();
  const statusFilter = req.query.status ? String(req.query.status).trim() : '';

  const rows = db.prepare(`
    SELECT r.*, s.full_name AS staff_name, s.staff_number, s.email AS staff_email, s.telephone AS staff_phone,
           COALESCE(d.name, 'Unassigned') AS department_name, reviewer.full_name AS reviewed_by_name,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours
    FROM requisitions r
    JOIN users s ON s.id = r.staff_id
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    ${statusFilter ? 'WHERE r.status = ?' : ''}
    ORDER BY
      CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END,
      r.created_at DESC, r.id DESC
  `).all(...(statusFilter ? [statusFilter] : [])) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(`
    SELECT ri.*, e.name AS equipment_name, e.brand, e.model, c.name AS category_name,
      (SELECT COUNT(*) FROM equipment_units eu WHERE eu.equipment_id = e.id AND eu.status = 'AVAILABLE') AS current_available
    FROM requisition_items ri
    JOIN equipment e ON e.id = ri.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    WHERE ri.requisition_id = ?
  `);

  const resvStmt = db.prepare(`
    SELECT resv.*, eu.asset_code, e.name AS equipment_name
    FROM reservations resv
    JOIN equipment_units eu ON eu.id = resv.equipment_unit_id
    JOIN equipment e ON e.id = eu.equipment_id
    WHERE resv.requisition_id = ?
  `);

  const issStmt = db.prepare(`
    SELECT i.*, eu.asset_code, e.name AS equipment_name,
           s.full_name AS borrower_name,
           ret.returned_at, ret.condition_on_return, ret.returned_by_name, ret.remarks AS return_remarks,
           ret.tat_hours AS stored_tat_hours, ret.tat_exceeded AS stored_tat_exceeded,
           CASE
             WHEN ret.id IS NOT NULL AND ret.tat_hours IS NOT NULL THEN ret.tat_hours
             ELSE ROUND((julianday('now') - julianday(replace(replace(i.issued_at, 'T', ' '), 'Z', ''))) * 24.0, 2)
           END AS tat_hours
    FROM issuances i
    JOIN equipment_units eu ON eu.id = i.equipment_unit_id
    JOIN equipment e ON e.id = eu.equipment_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    WHERE i.requisition_id = ?
    ORDER BY i.issued_at DESC
  `);

  const requisitions = rows.map((r) => {
    const issuances = issStmt.all(r.id) as Array<Record<string, unknown>>;
    const maxTatHours = issuances.reduce((acc, iss) => Math.max(acc, Number(iss.tat_hours || 0)), 0);
    const tatExceeded = issuances.some((iss) => Number(iss.stored_tat_exceeded || 0) === 1 || Number(iss.tat_hours || 0) > 24);
    const waitingHours = Number(r.waiting_hours || 0);
    return {
      ...r,
      waiting_hours: waitingHours,
      approval_delayed: String(r.status) === 'PENDING' && waitingHours >= approvalAlertHours,
      items: itemStmt.all(r.id),
      reservations: resvStmt.all(r.id),
      issuances,
      max_tat_hours: Number(maxTatHours.toFixed(1)),
      tat_exceeded: tatExceeded,
    };
  });

  res.json({ requisitions, approvalAlertHours });
});

router.post('/requisitions/:id/approve', (req: AuthenticatedRequest, res) => {
  if (!checkOptionalBiometricStepUp(req)) {
    res.status(428).json({ error: 'Biometric step-up verification required to approve requisitions.', requireStepUp: true });
    return;
  }

  sweepExpirationsAndOverdue(true);
  const reqId = Number(req.params.id);
  const expiryHours = Math.max(1, Number(getSetting('reservation_expiry_hours', '24')) || 24);
  const ip = getClientIp(req);

  try {
    const result = db.transaction(() => {
      const requisition = db.prepare(`
        SELECT r.*, s.full_name AS staff_name
        FROM requisitions r
        JOIN users s ON s.id = r.staff_id
        WHERE r.id = ?
      `).get(reqId) as
        | { id: number; requisition_number: string; staff_id: number; staff_name: string; status: string }
        | undefined;

      if (!requisition) {
        throw new Error('NOT_FOUND');
      }
      if (requisition.status !== 'PENDING') {
        throw new Error(`INVALID_STATE:${requisition.status}`);
      }

      const items = db.prepare(`
        SELECT ri.*, e.name AS equipment_name
        FROM requisition_items ri
        JOIN equipment e ON e.id = ri.equipment_id
        WHERE ri.requisition_id = ?
      `).all(reqId) as Array<{ id: number; equipment_id: number; quantity_requested: number; equipment_name: string }>;

      if (items.length === 0) {
        throw new Error('NO_ITEMS');
      }

      const expiresAt = new Date(Date.now() + expiryHours * 3600_000).toISOString();
      const allocatedCodes: string[] = [];

      for (const item of items) {
        const availableUnits = db.prepare(`
          SELECT id, asset_code
          FROM equipment_units
          WHERE equipment_id = ? AND status = 'AVAILABLE'
          ORDER BY asset_code ASC
          LIMIT ?
        `).all(item.equipment_id, item.quantity_requested) as Array<{ id: number; asset_code: string }>;

        if (availableUnits.length < item.quantity_requested) {
          throw new Error('UNAVAILABLE');
        }

        for (const unit of availableUnits) {
          db.prepare(`
            INSERT INTO reservations (
              requisition_id, requisition_item_id, equipment_unit_id,
              staff_id, reserved_by, expires_at, status
            ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
          `).run(reqId, item.id, unit.id, requisition.staff_id, req.user!.id, expiresAt);

          db.prepare(`
            UPDATE equipment_units
            SET status = 'RESERVED', updated_at = datetime('now')
            WHERE id = ? AND status = 'AVAILABLE'
          `).run(unit.id);

          allocatedCodes.push(unit.asset_code);
        }

        db.prepare('UPDATE requisition_items SET quantity_approved = ? WHERE id = ?').run(
          item.quantity_requested,
          item.id
        );
      }

      db.prepare(`
        UPDATE requisitions
        SET status = 'APPROVED', reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(req.user!.id, reqId);

      logAudit({
        userId: req.user!.id,
        action: 'REQUISITION_APPROVED',
        entityType: 'requisition',
        entityId: reqId,
        description: `Accepted ${requisition.requisition_number} for ${requisition.staff_name}. Reserved units: ${allocatedCodes.join(', ')} (expires ${expiresAt}).`,
        ipAddress: ip,
      });

      return {
        requisitionNumber: requisition.requisition_number,
        staffId: requisition.staff_id,
        allocatedCodes,
        expiresAt,
      };
    }).immediate();

    void createNotification({
      userId: result.staffId,
      type: 'REQUISITION_APPROVED',
      title: `Booking Request Accepted: ${result.requisitionNumber}`,
      message: `Your booking request ${result.requisitionNumber} has been accepted by IT. Allocated asset(s): ${result.allocatedCodes.join(', ')}. Ready for collection/issuance.`,
      relatedEntityType: 'requisition',
      relatedEntityId: reqId,
      sendEmail: true,
      sendSms: true,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Requisition not found.' });
      return;
    }
    if (msg.startsWith('INVALID_STATE:')) {
      res.status(409).json({ error: `Requisition has already been processed (${msg.split(':')[1]}).` });
      return;
    }
    if (msg === 'UNAVAILABLE') {
      res.status(409).json({ error: UNAVAILABLE_MESSAGE, unavailable: true });
      return;
    }
    res.status(409).json({ error: 'Could not complete reservation due to a concurrent update. Please refresh and try again.' });
  }
});

router.post('/requisitions/:id/reject', (req: AuthenticatedRequest, res) => {
  const reqId = Number(req.params.id);
  const reason = String(req.body?.rejection_reason || '').trim();
  if (!reason) {
    res.status(400).json({ error: 'A rejection reason is required.' });
    return;
  }

  const requisition = db.prepare('SELECT id, requisition_number, staff_id, status FROM requisitions WHERE id = ?').get(reqId) as
    | { id: number; requisition_number: string; staff_id: number; status: string }
    | undefined;

  if (!requisition) {
    res.status(404).json({ error: 'Requisition not found.' });
    return;
  }
  if (requisition.status !== 'PENDING') {
    res.status(409).json({ error: `Only PENDING requisitions can be rejected (current status: ${requisition.status}).` });
    return;
  }

  db.prepare(`
    UPDATE requisitions
    SET status = 'REJECTED', reviewed_by = ?, reviewed_at = datetime('now'),
        rejection_reason = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(req.user!.id, reason, reqId);

  logAudit({
    userId: req.user!.id,
    action: 'REQUISITION_REJECTED',
    entityType: 'requisition',
    entityId: reqId,
    description: `Rejected ${requisition.requisition_number}. Reason: ${reason}`,
    ipAddress: getClientIp(req),
  });

  void createNotification({
    userId: requisition.staff_id,
    type: 'REQUISITION_REJECTED',
    title: `Booking Request Rejected: ${requisition.requisition_number}`,
    message: `Your booking request ${requisition.requisition_number} was rejected by IT. Reason: ${reason}`,
    relatedEntityType: 'requisition',
    relatedEntityId: reqId,
    sendEmail: true,
    sendSms: true,
  });

  res.json({ ok: true });
});

// ======================== RESERVATIONS & ISSUANCE ========================

router.get('/reservations', (_req, res) => {
  sweepExpirationsAndOverdue();
  const reservations = db.prepare(`
    SELECT r.*, u.asset_code, u.serial_number, u.physical_condition,
           e.name AS equipment_name, e.brand, e.model, c.name AS category_name,
           req.requisition_number, req.purpose, req.required_date, req.expected_return_date,
           s.full_name AS staff_name, s.staff_number, COALESCE(d.name, 'Unassigned') AS department_name,
           approver.full_name AS reserved_by_name
    FROM reservations r
    JOIN equipment_units u ON u.id = r.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = r.requisition_id
    JOIN users s ON s.id = r.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    JOIN users approver ON approver.id = r.reserved_by
    ORDER BY
      CASE WHEN r.status = 'ACTIVE' THEN 0 ELSE 1 END,
      r.reserved_at DESC
  `).all();
  res.json({ reservations });
});

router.post('/reservations/:id/extend', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const hours = Math.max(1, Math.min(168, Number(req.body?.hours || 24)));

  const resv = db.prepare(`
    SELECT r.*, u.asset_code, req.requisition_number
    FROM reservations r
    JOIN equipment_units u ON u.id = r.equipment_unit_id
    JOIN requisitions req ON req.id = r.requisition_id
    WHERE r.id = ?
  `).get(id) as
    | { id: number; status: string; expires_at: string; staff_id: number; asset_code: string; requisition_number: string }
    | undefined;

  if (!resv) {
    res.status(404).json({ error: 'Reservation not found.' });
    return;
  }
  if (resv.status !== 'ACTIVE') {
    res.status(409).json({ error: 'Only ACTIVE reservations can be extended.' });
    return;
  }

  const baseTime = Math.max(Date.now(), new Date(resv.expires_at).getTime());
  const nextExpiry = new Date(baseTime + hours * 3600_000).toISOString();

  db.prepare(`
    UPDATE reservations SET expires_at = ?, extended_count = extended_count + 1 WHERE id = ?
  `).run(nextExpiry, id);

  logAudit({
    userId: req.user!.id,
    action: 'RESERVATION_EXTENDED',
    entityType: 'reservation',
    entityId: id,
    description: `Extended reservation for ${resv.asset_code} (${resv.requisition_number}) by ${hours} hours to ${nextExpiry}.`,
    ipAddress: getClientIp(req),
  });

  void createNotification({
    userId: resv.staff_id,
    type: 'RESERVATION_EXTENDED',
    title: `Reservation Extended: ${resv.asset_code}`,
    message: `Your collection deadline for ${resv.asset_code} (${resv.requisition_number}) has been extended by ${hours} hours.`,
    relatedEntityType: 'reservation',
    relatedEntityId: id,
    sendEmail: true,
  });

  res.json({ ok: true, expires_at: nextExpiry });
});

router.post('/reservations/:id/release', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  try {
    const info = db.transaction(() => {
      const resv = db.prepare(`
        SELECT r.*, u.asset_code, req.requisition_number
        FROM reservations r
        JOIN equipment_units u ON u.id = r.equipment_unit_id
        JOIN requisitions req ON req.id = r.requisition_id
        WHERE r.id = ?
      `).get(id) as
        | { id: number; status: string; equipment_unit_id: number; requisition_id: number; staff_id: number; asset_code: string; requisition_number: string }
        | undefined;

      if (!resv) throw new Error('NOT_FOUND');
      if (resv.status !== 'ACTIVE') throw new Error('NOT_ACTIVE');

      db.prepare("UPDATE reservations SET status = 'RELEASED' WHERE id = ?").run(id);
      db.prepare("UPDATE equipment_units SET status = 'AVAILABLE', updated_at = datetime('now') WHERE id = ? AND status = 'RESERVED'").run(
        resv.equipment_unit_id
      );

      const rem = db.prepare("SELECT COUNT(*) as cnt FROM reservations WHERE requisition_id = ? AND status IN ('ACTIVE', 'ISSUED')").get(
        resv.requisition_id
      ) as { cnt: number };
      if (rem.cnt === 0) {
        db.prepare("UPDATE requisitions SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?").run(
          resv.requisition_id
        );
      }

      logAudit({
        userId: req.user!.id,
        action: 'RESERVATION_RELEASED',
        entityType: 'reservation',
        entityId: id,
        description: `Released reservation for ${resv.asset_code} (${resv.requisition_number}) back to AVAILABLE.`,
        ipAddress: getClientIp(req),
      });

      return resv;
    }).immediate();

    void createNotification({
      userId: info.staff_id,
      type: 'RESERVATION_RELEASED',
      title: `Reservation Released: ${info.asset_code}`,
      message: `Your reservation for ${info.asset_code} (${info.requisition_number}) was released by the IT Department.`,
      relatedEntityType: 'reservation',
      relatedEntityId: id,
      sendEmail: true,
    });

    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') res.status(404).json({ error: 'Reservation not found.' });
    else if (msg === 'NOT_ACTIVE') res.status(409).json({ error: 'Only ACTIVE reservations can be released.' });
    else res.status(400).json({ error: 'Failed to release reservation.' });
  }
});

router.post('/issuances', (req: AuthenticatedRequest, res) => {
  sweepExpirationsAndOverdue(true);
  const {
    reservation_id,
    issued_at,
    issued_to_staff_id,
    issued_to_name,
    condition_at_issuance,
    accessories_handed_over,
    remarks,
  } = req.body || {};
  const reservationId = Number(reservation_id);

  if (!reservationId) {
    res.status(400).json({ error: 'Reservation ID is required to issue equipment.' });
    return;
  }

  let effectiveIssuedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  if (issued_at && String(issued_at).trim()) {
    const parsed = new Date(String(issued_at).trim());
    if (Number.isNaN(parsed.getTime())) {
      res.status(400).json({ error: 'Date and Time of Issue must be a valid timestamp.' });
      return;
    }
    effectiveIssuedAt = parsed.toISOString().replace('T', ' ').slice(0, 19);
  }

  const ip = getClientIp(req);
  const year = new Date().getFullYear();

  try {
    const issued = db.transaction(() => {
      const resv = db.prepare(`
        SELECT r.*, u.asset_code, u.status AS unit_status, e.name AS equipment_name,
               req.requisition_number, req.status AS req_status, req.expected_return_date,
               s.full_name AS staff_name
        FROM reservations r
        JOIN equipment_units u ON u.id = r.equipment_unit_id
        JOIN equipment e ON e.id = u.equipment_id
        JOIN requisitions req ON req.id = r.requisition_id
        JOIN users s ON s.id = r.staff_id
        WHERE r.id = ?
      `).get(reservationId) as
        | {
            id: number;
            requisition_id: number;
            equipment_unit_id: number;
            staff_id: number;
            expires_at: string;
            status: string;
            asset_code: string;
            unit_status: string;
            equipment_name: string;
            requisition_number: string;
            req_status: string;
            expected_return_date: string;
            staff_name: string;
          }
        | undefined;

      if (!resv) throw new Error('NOT_FOUND');
      if (resv.status !== 'ACTIVE') throw new Error(`RESERVATION_${resv.status}`);
      if (new Date(resv.expires_at).getTime() <= Date.now()) throw new Error('RESERVATION_EXPIRED');
      if (!['APPROVED', 'PARTIALLY_ISSUED'].includes(resv.req_status)) throw new Error('REQ_NOT_APPROVED');
      if (resv.unit_status !== 'RESERVED') throw new Error('UNIT_NOT_RESERVED');

      let recipientStaffId: number | null = resv.staff_id;
      let recipientName = resv.staff_name;

      const selectedStaffId = issued_to_staff_id ? Number(issued_to_staff_id) : null;
      const typedName = String(issued_to_name || '').trim();

      if (selectedStaffId) {
        const picked = db.prepare('SELECT id, full_name FROM users WHERE id = ? AND is_active = 1').get(selectedStaffId) as
          | { id: number; full_name: string }
          | undefined;
        if (!picked) {
          throw new Error('INVALID_RECIPIENT');
        }
        recipientStaffId = picked.id;
        recipientName = typedName || picked.full_name;
      } else if (typedName) {
        recipientName = typedName;
      }

      const seqRow = db.prepare('SELECT COUNT(*) + 1 AS next_seq FROM issuances').get() as { next_seq: number };
      const issuanceNumber = `ISS-${year}-${String(seqRow.next_seq).padStart(4, '0')}`;
      const cond = String(condition_at_issuance || 'GOOD').trim();

      const issRes = db.prepare(`
        INSERT INTO issuances (
          issuance_number, reservation_id, requisition_id, equipment_unit_id,
          staff_id, issued_by, issued_at, issued_to_staff_id, issued_to_name,
          expected_return_date, condition_at_issuance, accessories_handed_over, remarks, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OUTSTANDING')
      `).run(
        issuanceNumber,
        resv.id,
        resv.requisition_id,
        resv.equipment_unit_id,
        resv.staff_id,
        req.user!.id,
        effectiveIssuedAt,
        recipientStaffId,
        recipientName,
        resv.expected_return_date,
        cond,
        String(accessories_handed_over || '').trim(),
        String(remarks || '').trim()
      );

      db.prepare("UPDATE reservations SET status = 'ISSUED' WHERE id = ?").run(resv.id);
      db.prepare("UPDATE equipment_units SET status = 'BORROWED', updated_at = datetime('now') WHERE id = ?").run(
        resv.equipment_unit_id
      );

      const remainingActive = db.prepare(
        "SELECT COUNT(*) as cnt FROM reservations WHERE requisition_id = ? AND status = 'ACTIVE'"
      ).get(resv.requisition_id) as { cnt: number };

      db.prepare("UPDATE requisitions SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        remainingActive.cnt > 0 ? 'PARTIALLY_ISSUED' : 'ISSUED',
        resv.requisition_id
      );

      logAudit({
        userId: req.user!.id,
        action: 'EQUIPMENT_ISSUED',
        entityType: 'issuance',
        entityId: Number(issRes.lastInsertRowid),
        description: `Issued ${resv.asset_code} (${resv.equipment_name}) to ${recipientName} at ${effectiveIssuedAt} under ${issuanceNumber}.`,
        ipAddress: ip,
      });

      return {
        issuanceId: Number(issRes.lastInsertRowid),
        issuanceNumber,
        staffId: resv.staff_id,
        recipientStaffId,
        recipientName,
        issuedAt: effectiveIssuedAt,
        assetCode: resv.asset_code,
        equipmentName: resv.equipment_name,
        expectedReturnDate: resv.expected_return_date,
      };
    }).immediate();

    const message = `${issued.equipmentName} (${issued.assetCode}) has been received from IT by ${issued.recipientName} on ${issued.issuedAt} (${issued.issuanceNumber}). Expected return date: ${issued.expectedReturnDate}.`;

    void createNotification({
      userId: issued.staffId,
      type: 'EQUIPMENT_ISSUED',
      title: `Equipment Receipt Confirmed: ${issued.assetCode}`,
      message,
      relatedEntityType: 'issuance',
      relatedEntityId: issued.issuanceId,
      sendEmail: true,
      sendSms: true,
    });

    if (issued.recipientStaffId && issued.recipientStaffId !== issued.staffId) {
      void createNotification({
        userId: issued.recipientStaffId,
        type: 'EQUIPMENT_ISSUED',
        title: `Equipment Receipt Confirmed: ${issued.assetCode}`,
        message,
        relatedEntityType: 'issuance',
        relatedEntityId: issued.issuanceId,
        sendEmail: true,
        sendSms: true,
      });
    }

    res.status(201).json({ ok: true, ...issued });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') res.status(404).json({ error: 'Reservation not found.' });
    else if (msg === 'INVALID_RECIPIENT') res.status(400).json({ error: 'Selected recipient user was not found or is inactive.' });
    else if (msg === 'RESERVATION_EXPIRED') res.status(409).json({ error: 'Reservation has expired and cannot be issued.' });
    else if (msg.startsWith('RESERVATION_')) res.status(409).json({ error: 'Equipment has already been issued or released.' });
    else res.status(409).json({ error: 'Cannot issue equipment: reservation or unit state is invalid.' });
  }
});

// ======================== BORROWED, OVERDUE & RETURNS ========================

router.get('/issuances', (req, res) => {
  sweepExpirationsAndOverdue();
  const status = req.query.status ? String(req.query.status) : '';
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

  const rows = db.prepare(`
    SELECT i.*, u.asset_code, u.serial_number, e.name AS equipment_name, e.brand, e.model,
           c.name AS category_name, req.requisition_number, req.purpose,
           s.full_name AS borrower_name, s.staff_number, s.telephone AS borrower_phone,
           COALESCE(d.name, 'Unassigned') AS department_name, issuer.full_name AS issued_by_name,
           ret.returned_at, ret.condition_on_return, ret.damage_description, ret.missing_accessories,
           ret.returned_by_name, ret.acknowledged_return, ret.tat_hours, ret.tat_exceeded,
           receiver.full_name AS received_by_name,
           CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER) AS days_overdue,
           ROUND((julianday('now') - julianday(replace(replace(i.issued_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS elapsed_hours
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    JOIN users issuer ON issuer.id = i.issued_by
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    LEFT JOIN users receiver ON receiver.id = ret.received_by
    ${status ? 'WHERE i.status = ?' : ''}
    ORDER BY
      CASE WHEN i.status = 'OUTSTANDING' THEN 0 ELSE 1 END,
      i.expected_return_date ASC, i.issued_at DESC
  `).all(...(status ? [status] : [])) as Array<Record<string, unknown>>;

  const filtered = search
    ? rows.filter((r) => {
        const hay = `${r.asset_code} ${r.equipment_name} ${r.borrower_name} ${r.issued_to_name || ''} ${r.staff_number} ${r.department_name} ${r.requisition_number} ${r.issuance_number}`.toLowerCase();
        return hay.includes(search);
      })
    : rows;

  res.json({ issuances: filtered });
});

router.get('/returns', (_req, res) => {
  sweepExpirationsAndOverdue();
  const returns = db.prepare(`
    SELECT ret.*, i.issuance_number, i.issued_at, i.expected_return_date, i.issued_to_name,
           u.asset_code, e.name AS equipment_name, c.name AS category_name,
           req.requisition_number, s.full_name AS borrower_name, s.staff_number,
           COALESCE(d.name, 'Unassigned') AS department_name,
           receiver.full_name AS received_by_name
    FROM returns ret
    JOIN issuances i ON i.id = ret.issuance_id
    JOIN equipment_units u ON u.id = ret.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    JOIN users s ON s.id = i.staff_id
    LEFT JOIN departments d ON d.id = s.department_id
    LEFT JOIN users receiver ON receiver.id = ret.received_by
    ORDER BY ret.returned_at DESC, ret.id DESC
  `).all();
  res.json({ returns });
});

function parseTimestampMs(raw: string): number {
  const s = String(raw || '').trim();
  if (!s) return Date.now();
  const normalized = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

router.post('/returns', (req: AuthenticatedRequest, res) => {
  const {
    issuance_id,
    acknowledge_return,
    returned_by_name,
    condition_on_return,
    missing_accessories,
    damage_description,
    remarks,
  } = req.body || {};
  const issuanceId = Number(issuance_id);
  const condition = String(condition_on_return || 'GOOD').trim();
  const acknowledged = acknowledge_return === true || acknowledge_return === 1 || acknowledge_return === 'true';

  if (!acknowledged) {
    res.status(400).json({ error: 'You must check the acknowledgment box confirming physical return of the equipment.' });
    return;
  }

  if (!issuanceId || !['GOOD', 'FAIR', 'DAMAGED', 'NEEDS_MAINTENANCE'].includes(condition)) {
    res.status(400).json({ error: 'Valid issuance ID and return condition (GOOD, FAIR, DAMAGED, NEEDS_MAINTENANCE) are required.' });
    return;
  }

  if (condition === 'DAMAGED' && !String(damage_description || '').trim()) {
    res.status(400).json({ error: 'Please provide a damage description when equipment is returned damaged.' });
    return;
  }

  const ip = getClientIp(req);

  try {
    const retResult = db.transaction(() => {
      const iss = db.prepare(`
        SELECT i.*, u.asset_code, e.name AS equipment_name, s.full_name AS borrower_name
        FROM issuances i
        JOIN equipment_units u ON u.id = i.equipment_unit_id
        JOIN equipment e ON e.id = u.equipment_id
        JOIN users s ON s.id = i.staff_id
        WHERE i.id = ?
      `).get(issuanceId) as
        | {
            id: number;
            issuance_number: string;
            requisition_id: number;
            equipment_unit_id: number;
            staff_id: number;
            issued_at: string;
            issued_to_name: string;
            status: string;
            asset_code: string;
            equipment_name: string;
            borrower_name: string;
          }
        | undefined;

      if (!iss) throw new Error('NOT_FOUND');
      if (iss.status !== 'OUTSTANDING') throw new Error('ALREADY_RETURNED');

      const existingReturn = db.prepare('SELECT id FROM returns WHERE issuance_id = ?').get(issuanceId);
      if (existingReturn) throw new Error('ALREADY_RETURNED');

      const nextUnitStatus =
        condition === 'DAMAGED'
          ? 'DAMAGED'
          : condition === 'NEEDS_MAINTENANCE'
            ? 'UNDER_MAINTENANCE'
            : 'AVAILABLE';

      const nextPhysicalCondition =
        condition === 'DAMAGED' ? 'POOR' : condition === 'FAIR' ? 'FAIR' : condition === 'NEEDS_MAINTENANCE' ? 'FAIR' : 'GOOD';

      const returnedAtStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const issuedMs = parseTimestampMs(iss.issued_at);
      const returnedMs = parseTimestampMs(returnedAtStr);
      const tatHours = Math.max(0, Number(((returnedMs - issuedMs) / 3600000).toFixed(2)));
      const tatExceeded = tatHours > 24 ? 1 : 0;
      const cleanReturnedBy = String(returned_by_name || '').trim() || iss.issued_to_name || iss.borrower_name;

      const retInsert = db.prepare(`
        INSERT INTO returns (
          issuance_id, equipment_unit_id, returned_by_staff_id, returned_by_name, received_by,
          returned_at, acknowledged_return, condition_on_return, missing_accessories,
          damage_description, remarks, tat_hours, tat_exceeded
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
      `).run(
        issuanceId,
        iss.equipment_unit_id,
        iss.staff_id,
        cleanReturnedBy,
        req.user!.id,
        returnedAtStr,
        condition,
        String(missing_accessories || '').trim(),
        String(damage_description || '').trim(),
        String(remarks || '').trim(),
        tatHours,
        tatExceeded
      );

      db.prepare("UPDATE issuances SET status = 'RETURNED' WHERE id = ?").run(issuanceId);
      db.prepare(`
        UPDATE equipment_units
        SET status = ?, physical_condition = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextUnitStatus, nextPhysicalCondition, iss.equipment_unit_id);

      const remainingOutstanding = db.prepare(
        "SELECT COUNT(*) as cnt FROM issuances WHERE requisition_id = ? AND status = 'OUTSTANDING'"
      ).get(iss.requisition_id) as { cnt: number };
      const remainingActiveRes = db.prepare(
        "SELECT COUNT(*) as cnt FROM reservations WHERE requisition_id = ? AND status = 'ACTIVE'"
      ).get(iss.requisition_id) as { cnt: number };

      const nextReqStatus =
        remainingOutstanding.cnt === 0 && remainingActiveRes.cnt === 0 ? 'RETURNED' : 'PARTIALLY_RETURNED';

      db.prepare("UPDATE requisitions SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextReqStatus,
        iss.requisition_id
      );

      logAudit({
        userId: req.user!.id,
        action: 'EQUIPMENT_RETURNED',
        entityType: 'return',
        entityId: Number(retInsert.lastInsertRowid),
        description: `Confirmed return of ${iss.asset_code} (${iss.equipment_name}) returned by ${cleanReturnedBy}. Condition: ${condition}; TAT: ${tatHours}h${tatExceeded ? ' (>24h exceeded)' : ''}.`,
        ipAddress: ip,
      });

      return {
        returnId: Number(retInsert.lastInsertRowid),
        staffId: iss.staff_id,
        assetCode: iss.asset_code,
        equipmentName: iss.equipment_name,
        nextUnitStatus,
        condition,
        returnedByName: cleanReturnedBy,
        tatHours,
        tatExceeded: tatExceeded === 1,
      };
    }).immediate();

    void createNotification({
      userId: retResult.staffId,
      type: retResult.condition === 'DAMAGED' ? 'EQUIPMENT_DAMAGED' : 'EQUIPMENT_RETURNED',
      title: `Equipment Return Confirmed: ${retResult.assetCode}`,
      message: `IT Department has acknowledged physical return of ${retResult.equipmentName} (${retResult.assetCode}) from ${retResult.returnedByName}. Condition: ${retResult.condition}. Turnaround time: ${retResult.tatHours} hrs.`,
      relatedEntityType: 'return',
      relatedEntityId: retResult.returnId,
      sendEmail: true,
      sendSms: true,
    });

    if (retResult.condition === 'DAMAGED' || retResult.condition === 'NEEDS_MAINTENANCE') {
      notifyAllAdmins({
        type: 'EQUIPMENT_DAMAGED',
        title: `Equipment Flagged ${retResult.nextUnitStatus}: ${retResult.assetCode}`,
        message: `${retResult.equipmentName} (${retResult.assetCode}) was returned with condition ${retResult.condition}.`,
        relatedEntityType: 'return',
        relatedEntityId: retResult.returnId,
        sendEmail: false,
      });
    }

    res.status(201).json({ ok: true, ...retResult });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') res.status(404).json({ error: 'Issuance record not found.' });
    else if (msg === 'ALREADY_RETURNED') res.status(409).json({ error: 'Return has already been recorded for this issuance.' });
    else res.status(400).json({ error: 'Failed to record equipment return.' });
  }
});

// ======================== REPORTS & CSV/EXCEL EXPORTS ========================

function buildBarSummaryFromRows(
  rows: Array<Record<string, unknown>>,
  groupKey: string,
  title: string,
  label: string,
  valueKey?: string
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = String(row[groupKey] || 'Unspecified');
    const inc = valueKey ? Number(row[valueKey] || 0) : 1;
    counts.set(key, (counts.get(key) || 0) + inc);
  }
  const sorted = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);
  return {
    title,
    label,
    labels: sorted.map(([k]) => k),
    values: sorted.map(([, v]) => v),
  };
}

function queryReportData(params: {
  reportType: string;
  dateFrom?: string;
  dateTo?: string;
  departmentId?: number | null;
  staffId?: number | null;
  categoryId?: number | null;
  equipmentId?: number | null;
  assetCode?: string;
  status?: string;
}) {
  const { reportType, dateFrom, dateTo, departmentId, staffId, categoryId, equipmentId, assetCode, status } = params;

  // Inventory-based reports
  if (
    ['complete_inventory', 'available_equipment', 'reserved_equipment', 'damaged_equipment', 'maintenance_records'].includes(
      reportType
    )
  ) {
    const conditions: string[] = [];
    const args: unknown[] = [];

    if (reportType === 'available_equipment') conditions.push("u.status = 'AVAILABLE'");
    if (reportType === 'reserved_equipment') conditions.push("u.status = 'RESERVED'");
    if (reportType === 'damaged_equipment') conditions.push("u.status = 'DAMAGED'");
    if (reportType === 'maintenance_records') conditions.push("u.status = 'UNDER_MAINTENANCE'");

    if (categoryId) {
      conditions.push('e.category_id = ?');
      args.push(categoryId);
    }
    if (equipmentId) {
      conditions.push('e.id = ?');
      args.push(equipmentId);
    }
    if (assetCode) {
      conditions.push('UPPER(u.asset_code) LIKE ?');
      args.push(`%${assetCode.toUpperCase()}%`);
    }
    if (status) {
      conditions.push('u.status = ?');
      args.push(status);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT u.asset_code, e.name AS equipment_name, c.name AS category_name,
             e.brand, e.model, u.serial_number, u.physical_condition, u.current_location,
             u.status, u.acquisition_date, u.notes
      FROM equipment_units u
      JOIN equipment e ON e.id = u.equipment_id
      JOIN equipment_categories c ON c.id = e.category_id
      ${where}
      ORDER BY u.asset_code ASC
    `).all(...args) as Array<Record<string, unknown>>;

    return {
      columns: [
        'asset_code',
        'equipment_name',
        'category_name',
        'brand',
        'model',
        'serial_number',
        'physical_condition',
        'current_location',
        'status',
        'acquisition_date',
      ],
      rows,
      chartSummary: buildBarSummaryFromRows(rows, 'category_name', 'Units by Equipment Category', 'Physical Units'),
    };
  }

  // Department utilization
  if (reportType === 'department_utilization') {
    const conditions: string[] = [];
    const args: unknown[] = [];
    if (dateFrom) {
      conditions.push('date(i.issued_at) >= date(?)');
      args.push(dateFrom);
    }
    if (dateTo) {
      conditions.push('date(i.issued_at) <= date(?)');
      args.push(dateTo);
    }
    if (departmentId) {
      conditions.push('d.id = ?');
      args.push(departmentId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT d.code AS department_code, d.name AS department_name,
             COUNT(DISTINCT r.id) AS total_requisitions,
             COUNT(i.id) AS total_issuances,
             SUM(CASE WHEN i.status = 'OUTSTANDING' THEN 1 ELSE 0 END) AS currently_borrowed,
             SUM(CASE WHEN i.status = 'OUTSTANDING' AND date(i.expected_return_date) < date('now', 'localtime') THEN 1 ELSE 0 END) AS overdue_items
      FROM departments d
      LEFT JOIN requisitions r ON r.department_id = d.id
      LEFT JOIN issuances i ON i.requisition_id = r.id
      ${where}
      GROUP BY d.id
      ORDER BY total_issuances DESC, d.name ASC
    `).all(...args) as Array<Record<string, unknown>>;

    return {
      columns: [
        'department_code',
        'department_name',
        'total_requisitions',
        'total_issuances',
        'currently_borrowed',
        'overdue_items',
      ],
      rows,
      chartSummary: buildBarSummaryFromRows(rows, 'department_code', 'Equipment Issuances by Department', 'Issuances', 'total_issuances'),
    };
  }

  // Requisition approval/rejection statistics
  if (reportType === 'requisition_statistics') {
    const conditions: string[] = [];
    const args: unknown[] = [];
    if (dateFrom) {
      conditions.push('date(r.created_at) >= date(?)');
      args.push(dateFrom);
    }
    if (dateTo) {
      conditions.push('date(r.created_at) <= date(?)');
      args.push(dateTo);
    }
    if (departmentId) {
      conditions.push('r.department_id = ?');
      args.push(departmentId);
    }
    if (staffId) {
      conditions.push('r.staff_id = ?');
      args.push(staffId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT r.requisition_number, s.full_name AS staff_name, s.staff_number,
             d.name AS department_name, r.booking_mode, r.status, r.required_date, r.expected_return_date,
             reviewer.full_name AS reviewed_by, r.reviewed_at, r.rejection_reason, r.created_at
      FROM requisitions r
      JOIN users s ON s.id = r.staff_id
      JOIN departments d ON d.id = r.department_id
      LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
      ${where}
      ORDER BY r.created_at DESC
    `).all(...args) as Array<Record<string, unknown>>;

    return {
      columns: [
        'requisition_number',
        'staff_name',
        'staff_number',
        'department_name',
        'booking_mode',
        'status',
        'required_date',
        'expected_return_date',
        'reviewed_by',
        'reviewed_at',
        'rejection_reason',
        'created_at',
      ],
      rows,
      chartSummary: buildBarSummaryFromRows(rows, 'status', 'Booking Requests by Status', 'Requests'),
    };
  }

  // Turnaround Time (TAT > 24hrs) report
  if (reportType === 'tat_turnaround') {
    const conditions: string[] = [];
    const args: unknown[] = [];
    if (dateFrom) {
      conditions.push('date(i.issued_at) >= date(?)');
      args.push(dateFrom);
    }
    if (dateTo) {
      conditions.push('date(i.issued_at) <= date(?)');
      args.push(dateTo);
    }
    if (departmentId) {
      conditions.push('s.department_id = ?');
      args.push(departmentId);
    }
    if (staffId) {
      conditions.push('i.staff_id = ?');
      args.push(staffId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT i.issuance_number, req.requisition_number, u.asset_code, e.name AS equipment_name,
             c.name AS category_name, COALESCE(NULLIF(i.issued_to_name, ''), s.full_name) AS recipient_name,
             d.name AS department_name, i.issued_at, ret.returned_at, ret.returned_by_name,
             CASE WHEN ret.id IS NOT NULL AND ret.tat_hours IS NOT NULL THEN ret.tat_hours
                  ELSE ROUND((julianday('now') - julianday(replace(replace(i.issued_at, 'T', ' '), 'Z', ''))) * 24.0, 2)
             END AS tat_hours,
             CASE WHEN ret.tat_exceeded = 1
                    OR (i.status = 'OUTSTANDING' AND ((julianday('now') - julianday(replace(replace(i.issued_at, 'T', ' '), 'Z', ''))) * 24.0) > 24.0)
                  THEN 'EXCEEDED (>24h)' ELSE 'WITHIN 24H'
             END AS tat_status,
             i.status AS issuance_status
      FROM issuances i
      JOIN equipment_units u ON u.id = i.equipment_unit_id
      JOIN equipment e ON e.id = u.equipment_id
      JOIN equipment_categories c ON c.id = e.category_id
      JOIN requisitions req ON req.id = i.requisition_id
      JOIN users s ON s.id = i.staff_id
      JOIN departments d ON d.id = s.department_id
      LEFT JOIN returns ret ON ret.issuance_id = i.id
      ${where}
      ORDER BY tat_hours DESC
    `).all(...args) as Array<Record<string, unknown>>;

    return {
      columns: [
        'issuance_number',
        'requisition_number',
        'asset_code',
        'equipment_name',
        'recipient_name',
        'department_name',
        'issued_at',
        'returned_at',
        'returned_by_name',
        'tat_hours',
        'tat_status',
        'issuance_status',
      ],
      rows,
      chartSummary: buildBarSummaryFromRows(rows, 'tat_status', 'Turnaround Time Compliance (24h Window)', 'Book Requests'),
    };
  }

  // Borrowing / overdue / staff history reports
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (reportType === 'currently_borrowed') conditions.push("i.status = 'OUTSTANDING'");
  if (reportType === 'overdue_equipment') {
    conditions.push("i.status = 'OUTSTANDING' AND date(i.expected_return_date) < date('now', 'localtime')");
  }
  if (dateFrom) {
    conditions.push('date(i.issued_at) >= date(?)');
    args.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('date(i.issued_at) <= date(?)');
    args.push(dateTo);
  }
  if (departmentId) {
    conditions.push('s.department_id = ?');
    args.push(departmentId);
  }
  if (staffId) {
    conditions.push('i.staff_id = ?');
    args.push(staffId);
  }
  if (categoryId) {
    conditions.push('e.category_id = ?');
    args.push(categoryId);
  }
  if (equipmentId) {
    conditions.push('e.id = ?');
    args.push(equipmentId);
  }
  if (assetCode) {
    conditions.push('UPPER(u.asset_code) LIKE ?');
    args.push(`%${assetCode.toUpperCase()}%`);
  }
  if (status) {
    conditions.push('u.status = ?');
    args.push(status);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT i.issuance_number, req.requisition_number, u.asset_code, e.name AS equipment_name,
           c.name AS category_name, COALESCE(NULLIF(i.issued_to_name, ''), s.full_name) AS borrower_name, s.staff_number,
           d.name AS department_name, i.issued_at, i.expected_return_date,
           i.status AS issuance_status, ret.returned_at, ret.returned_by_name, ret.condition_on_return,
           ret.tat_hours,
           CASE WHEN i.status = 'OUTSTANDING' AND date(i.expected_return_date) < date('now', 'localtime')
                THEN CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER)
                ELSE 0 END AS days_overdue
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    JOIN users s ON s.id = i.staff_id
    JOIN departments d ON d.id = s.department_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    ${where}
    ORDER BY i.issued_at DESC
  `).all(...args) as Array<Record<string, unknown>>;

  return {
    columns: [
      'issuance_number',
      'requisition_number',
      'asset_code',
      'equipment_name',
      'category_name',
      'borrower_name',
      'staff_number',
      'department_name',
      'issued_at',
      'expected_return_date',
      'issuance_status',
      'returned_at',
      'returned_by_name',
      'condition_on_return',
      'tat_hours',
      'days_overdue',
    ],
    rows,
    chartSummary: buildBarSummaryFromRows(rows, 'category_name', 'Issuances by Equipment Category', 'Issuances'),
  };
}

router.get('/reports', (req, res) => {
  sweepExpirationsAndOverdue();
  const data = queryReportData({
    reportType: String(req.query.type || 'complete_inventory'),
    dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
    dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
    departmentId: req.query.departmentId ? Number(req.query.departmentId) : null,
    staffId: req.query.staffId ? Number(req.query.staffId) : null,
    categoryId: req.query.categoryId ? Number(req.query.categoryId) : null,
    equipmentId: req.query.equipmentId ? Number(req.query.equipmentId) : null,
    assetCode: req.query.assetCode ? String(req.query.assetCode) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
  });
  res.json(data);
});

router.get('/reports/export', (req: AuthenticatedRequest, res) => {
  sweepExpirationsAndOverdue();
  const reportType = String(req.query.type || 'complete_inventory');
  const format = String(req.query.format || 'csv').toLowerCase();
  const data = queryReportData({
    reportType,
    dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
    dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
    departmentId: req.query.departmentId ? Number(req.query.departmentId) : null,
    staffId: req.query.staffId ? Number(req.query.staffId) : null,
    categoryId: req.query.categoryId ? Number(req.query.categoryId) : null,
    equipmentId: req.query.equipmentId ? Number(req.query.equipmentId) : null,
    assetCode: req.query.assetCode ? String(req.query.assetCode) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
  });

  const csvCell = (val: unknown): string => {
    const str = val == null ? '' : String(val);
    // Neutralize spreadsheet formula injection (=, +, -, @)
    const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const headerLine = data.columns.map(csvCell).join(',');
  const bodyLines = (data.rows as Array<Record<string, unknown>>).map((row) =>
    data.columns.map((col) => csvCell(row[col])).join(',')
  );
  // UTF-8 BOM makes Excel open UTF-8 CSV cleanly with zero encoding issues
  const csvContent = '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');

  logAudit({
    userId: req.user!.id,
    action: 'REPORT_EXPORTED',
    entityType: 'report',
    entityId: reportType,
    description: `Exported "${reportType}" report (${data.rows.length} rows) as ${format.toUpperCase()}.`,
    ipAddress: getClientIp(req),
  });

  const ext = format === 'excel' || format === 'xls' ? 'csv' : 'csv';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="lubaga_it_${reportType}_${new Date().toISOString().slice(0, 10)}.${ext}"`);
  res.send(csvContent);
});

// ======================== AUDIT LOGS, SETTINGS & BACKUPS ========================

router.get('/audit-logs', (req, res) => {
  const actionFilter = req.query.action ? String(req.query.action) : '';
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

  const logs = db.prepare(`
    SELECT a.*, u.username, u.full_name, u.staff_number
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    ${actionFilter ? 'WHERE a.action = ?' : ''}
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 300
  `).all(...(actionFilter ? [actionFilter] : [])) as Array<Record<string, unknown>>;

  const filtered = search
    ? logs.filter((l) => `${l.action} ${l.description} ${l.username || ''} ${l.full_name || ''}`.toLowerCase().includes(search))
    : logs;

  res.json({ logs: filtered });
});

router.get('/settings', (_req, res) => {
  const rows = db.prepare('SELECT key, value, updated_at FROM app_settings').all() as Array<{
    key: string;
    value: string;
    updated_at: string;
  }>;
  const settings: Record<string, string> = {};
  for (const r of rows) settings[r.key] = r.value;

  const smtpConfigured = isEmailConfigured();
  const emailProvider = getConfiguredEmailProvider();
  const smsConfigured = isSmsConfigured();
  const adConfig = getActiveDirectoryConfig();

  const failedEmails = db.prepare(`
    SELECT n.id, n.title, n.message, n.email_status, n.email_error, n.created_at,
           u.email AS recipient_email, u.full_name AS recipient_name
    FROM notifications n
    JOIN users u ON u.id = n.user_id
    WHERE n.email_status = 'FAILED'
    ORDER BY n.created_at DESC
    LIMIT 50
  `).all();

  const outboundDispatches = db.prepare(`
    SELECT id, channel, recipient, subject, body, status, error, related_entity_type, related_entity_id, created_at
    FROM outbound_dispatches
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  `).all();

  res.json({
    settings,
    smtpConfigured,
    emailProvider,
    smsConfigured,
    adEnabled: adConfig.enabled,
    failedEmails,
    outboundDispatches,
  });
});

router.put('/settings', (req: AuthenticatedRequest, res) => {
  const updates = req.body?.settings as Record<string, unknown> | undefined;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'Settings payload is required.' });
    return;
  }

  const allowedKeys = [
    'hospital_name',
    'department_name',
    'it_notification_email',
    'it_notification_phone',
    'reservation_expiry_hours',
    'approval_alert_hours',
    'require_biometric_for_sensitive_admin',
    'return_reminder_hours',
    'max_login_attempts',
    'lockout_minutes',
    'ad_enabled',
    'ad_ldap_url',
    'ad_domain',
    'ad_base_dn',
    'ad_auto_provision',
    'azure_ad_tenant_id',
    'azure_ad_client_id',
  ];

  const stmt = db.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))");
  for (const key of allowedKeys) {
    if (key in updates) {
      stmt.run(key, String(updates[key] ?? '').trim());
    }
  }

  logAudit({
    userId: req.user!.id,
    action: 'SETTINGS_UPDATED',
    entityType: 'settings',
    description: 'Administrator updated system, notification, and Active Directory settings.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

router.post('/ad/test', async (_req, res) => {
  const result = await testActiveDirectoryConnection();
  res.json(result);
});

router.post('/notifications/:id/retry-email', async (req: AuthenticatedRequest, res) => {
  const notifId = Number(req.params.id);
  const row = db.prepare(`
    SELECT n.id, n.title, n.message, u.email, u.full_name
    FROM notifications n
    JOIN users u ON u.id = n.user_id
    WHERE n.id = ?
  `).get(notifId) as { id: number; title: string; message: string; email: string; full_name: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }

  const outcome = await deliverNotificationEmail(row.id, row.email, row.full_name, row.title, row.message);
  res.json(outcome);
});

router.get('/backup/json', (req: AuthenticatedRequest, res) => {
  const tables = [
    'departments',
    'equipment_categories',
    'equipment',
    'equipment_units',
    'requisitions',
    'requisition_items',
    'reservations',
    'issuances',
    'returns',
    'notifications',
    'audit_logs',
    'app_settings',
  ];
  const dump: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    exportedBy: req.user!.username,
    usersCount: (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt,
  };
  for (const t of tables) {
    dump[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  logAudit({
    userId: req.user!.id,
    action: 'DATABASE_BACKUP_EXPORTED',
    entityType: 'database',
    description: 'Administrator downloaded full database backup snapshot.',
    ipAddress: getClientIp(req),
  });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="lubaga_it_backup_${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(dump, null, 2));
});

router.get('/backup/schema-sql', (_req, res) => {
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="lubaga_it_equipment_mysql_schema.sql"');
  res.send(getMysqlSchemaSql());
});

export default router;
