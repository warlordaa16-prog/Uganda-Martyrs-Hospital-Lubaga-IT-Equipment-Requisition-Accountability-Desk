import express from 'express';
import { checkpointDatabase, db } from '../db.ts';
import { getApprovalAlertHours, sweepExpirationsAndOverdue } from '../lifecycle.ts';
import { notifyAllAdmins, notifyItSupportMailList } from '../mailer.ts';
import { type AuthenticatedRequest, getClientIp, logAudit, requireAuth } from '../security.ts';

const router = express.Router();

const UNAVAILABLE_MESSAGE =
  'THIS EQUIPMENT IS CURRENTLY UNAVAILABLE.\n\nThe requested item is currently reserved, borrowed, under maintenance or otherwise not ready for use.\n\nPlease check its availability again later or contact the IT Department.';

router.use(requireAuth);

router.get('/dashboard', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const staffId = req.user.id;
  const pendingRequisitions = (
    db.prepare("SELECT COUNT(*) as cnt FROM requisitions WHERE staff_id = ? AND status = 'PENDING'").get(staffId) as {
      cnt: number;
    }
  ).cnt;

  const activeReservations = (
    db.prepare("SELECT COUNT(*) as cnt FROM reservations WHERE staff_id = ? AND status = 'ACTIVE'").get(staffId) as {
      cnt: number;
    }
  ).cnt;

  const borrowedCount = (
    db.prepare("SELECT COUNT(*) as cnt FROM issuances WHERE staff_id = ? AND status = 'OUTSTANDING'").get(staffId) as {
      cnt: number;
    }
  ).cnt;

  const overdueCount = (
    db.prepare(`
      SELECT COUNT(*) as cnt FROM issuances
      WHERE staff_id = ? AND status = 'OUTSTANDING' AND date(expected_return_date) < date('now', 'localtime')
    `).get(staffId) as { cnt: number }
  ).cnt;

  const recentNotifications = db.prepare(`
    SELECT id, type, title, message, is_read, created_at
    FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 6
  `).all(staffId);

  const borrowedItems = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.condition_at_issuance,
           i.accessories_handed_over, u.asset_code, e.name AS equipment_name, c.name AS category_name,
           req.requisition_number,
           CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER) AS days_overdue
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    WHERE i.staff_id = ? AND i.status = 'OUTSTANDING'
    ORDER BY i.expected_return_date ASC
  `).all(staffId);

  const activeReservationList = db.prepare(`
    SELECT r.id, r.reserved_at, r.expires_at, r.status, u.asset_code, e.name AS equipment_name,
           req.requisition_number, req.required_date, req.expected_return_date
    FROM reservations r
    JOIN equipment_units u ON u.id = r.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN requisitions req ON req.id = r.requisition_id
    WHERE r.staff_id = ? AND r.status = 'ACTIVE'
    ORDER BY r.expires_at ASC
  `).all(staffId);

  const categoryStock = db.prepare(`
    SELECT c.id, c.name, c.code_prefix, c.description,
           COUNT(eu.id) AS total_units,
           SUM(CASE WHEN eu.status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
           SUM(CASE WHEN eu.status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units
    FROM equipment_categories c
    LEFT JOIN equipment e ON e.category_id = c.id AND e.is_active = 1
    LEFT JOIN equipment_units eu ON eu.equipment_id = e.id AND eu.status NOT IN ('RETIRED', 'LOST')
    WHERE c.is_active = 1
    GROUP BY c.id
    ORDER BY c.name ASC
  `).all();

  const approvalAlertHours = getApprovalAlertHours();

  const recentRequisitionRowsRaw = db.prepare(`
    SELECT r.id, r.requisition_number, r.purpose, r.booking_mode, r.scheduled_at,
           r.required_date, r.expected_return_date, r.status, r.rejection_reason, r.created_at,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours,
           GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', ') AS items_summary
    FROM requisitions r
    LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
    LEFT JOIN equipment e ON e.id = ri.equipment_id
    WHERE r.staff_id = ?
    GROUP BY r.id
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 10
  `).all(staffId) as Array<Record<string, unknown>>;

  const recentRequisitionRows = recentRequisitionRowsRaw.map((r) => {
    const waitingHours = Number(r.waiting_hours || 0);
    return {
      ...r,
      waiting_hours: waitingHours,
      approval_delayed: String(r.status) === 'PENDING' && waitingHours >= approvalAlertHours,
    };
  });

  const delayedApprovals = db.prepare(`
    SELECT r.id, r.requisition_number, r.purpose, r.created_at,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours,
           COALESCE(GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', '), 'Equipment Request') AS items_summary
    FROM requisitions r
    LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
    LEFT JOIN equipment e ON e.id = ri.equipment_id
    WHERE r.staff_id = ? AND r.status = 'PENDING'
      AND ((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0) >= ?
    GROUP BY r.id
    ORDER BY r.created_at ASC
    LIMIT 10
  `).all(staffId, approvalAlertHours);

  const recentlyReturned = db.prepare(`
    SELECT ret.id, ret.returned_at, ret.condition_on_return, ret.returned_by_name,
           u.asset_code, e.name AS equipment_name, i.issuance_number, req.requisition_number
    FROM returns ret
    JOIN issuances i ON i.id = ret.issuance_id
    JOIN equipment_units u ON u.id = ret.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN requisitions req ON req.id = i.requisition_id
    WHERE i.staff_id = ?
    ORDER BY ret.returned_at DESC, ret.id DESC
    LIMIT 8
  `).all(staffId);

  const recentHistory = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.status,
           u.asset_code, e.name AS equipment_name, req.requisition_number,
           ret.returned_at, ret.condition_on_return
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN requisitions req ON req.id = i.requisition_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    WHERE i.staff_id = ?
    ORDER BY i.issued_at DESC, i.id DESC
    LIMIT 8
  `).all(staffId);

  res.json({
    stats: {
      pendingRequisitions,
      activeReservations,
      borrowedCount,
      overdueCount,
      delayedApprovalCount: delayedApprovals.length,
      returnedCount: recentlyReturned.length,
    },
    approvalAlertHours,
    alerts: {
      delayedApprovals,
      currentlyOut: borrowedItems,
      recentlyReturned,
    },
    categoryStock,
    borrowedItems,
    activeReservations: activeReservationList,
    recentRequisitions: recentRequisitionRows,
    recentHistory,
    recentNotifications,
  });
});

router.get('/equipment', (req: AuthenticatedRequest, res) => {
  sweepExpirationsAndOverdue();
  const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

  const categories = db
    .prepare('SELECT id, name, code_prefix, description FROM equipment_categories WHERE is_active = 1 ORDER BY name ASC')
    .all();

  const rows = db.prepare(`
    SELECT e.id, e.category_id, c.name AS category_name, c.code_prefix, e.name, e.brand, e.model, e.description, e.is_active,
           COUNT(u.id) AS total_units,
           SUM(CASE WHEN u.status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
           SUM(CASE WHEN u.status = 'RESERVED' THEN 1 ELSE 0 END) AS reserved_units,
           SUM(CASE WHEN u.status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units,
           SUM(CASE WHEN u.status IN ('UNDER_MAINTENANCE', 'DAMAGED') THEN 1 ELSE 0 END) AS unavailable_units,
           (
             SELECT MIN(i.expected_return_date)
             FROM issuances i
             JOIN equipment_units eu2 ON eu2.id = i.equipment_unit_id
             WHERE eu2.equipment_id = e.id AND i.status = 'OUTSTANDING'
           ) AS earliest_expected_return
    FROM equipment e
    JOIN equipment_categories c ON c.id = e.category_id AND c.is_active = 1
    LEFT JOIN equipment_units u ON u.equipment_id = e.id AND u.status NOT IN ('RETIRED', 'LOST')
    WHERE e.is_active = 1
    GROUP BY e.id
    ORDER BY c.name ASC, e.name ASC
  `).all() as Array<Record<string, unknown>>;

  const filtered = rows.filter((row) => {
    if (categoryId && Number(row.category_id) !== categoryId) return false;
    if (search) {
      const hay = `${row.name} ${row.brand} ${row.model} ${row.category_name} ${row.description}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  res.json({ categories, equipment: filtered });
});

router.get('/requisitions', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();
  const approvalAlertHours = getApprovalAlertHours();

  const rows = db.prepare(`
    SELECT r.*, COALESCE(d.name, 'Unassigned') AS department_name,
           reviewer.full_name AS reviewed_by_name,
           ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 2) AS waiting_hours
    FROM requisitions r
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    WHERE r.staff_id = ?
    ORDER BY r.created_at DESC, r.id DESC
  `).all(req.user.id) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(`
    SELECT ri.*, e.name AS equipment_name, e.brand, e.model, c.name AS category_name
    FROM requisition_items ri
    JOIN equipment e ON e.id = ri.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    WHERE ri.requisition_id = ?
  `);

  const requisitions = rows.map((r) => {
    const waitingHours = Number(r.waiting_hours || 0);
    return {
      ...r,
      waiting_hours: waitingHours,
      approval_delayed: String(r.status) === 'PENDING' && waitingHours >= approvalAlertHours,
      items: itemStmt.all(r.id),
    };
  });

  res.json({ requisitions, approvalAlertHours });
});

router.get('/requisitions/:id', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const reqId = Number(req.params.id);
  const reqRow = db.prepare(`
    SELECT r.*, COALESCE(d.name, 'Unassigned') AS department_name, u.full_name AS staff_name, u.staff_number
    FROM requisitions r
    LEFT JOIN departments d ON d.id = r.department_id
    JOIN users u ON u.id = r.staff_id
    WHERE r.id = ?
  `).get(reqId) as (Record<string, unknown> & { staff_id: number }) | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Requisition not found.' });
    return;
  }
  if (reqRow.staff_id !== req.user.id && req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Access denied. You can only view your own requisitions.' });
    return;
  }

  const items = db.prepare(`
    SELECT ri.*, e.name AS equipment_name, e.brand, e.model, c.name AS category_name
    FROM requisition_items ri
    JOIN equipment e ON e.id = ri.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    WHERE ri.requisition_id = ?
  `).all(reqId);

  const reservations = db.prepare(`
    SELECT resv.*, eu.asset_code, e.name AS equipment_name
    FROM reservations resv
    JOIN equipment_units eu ON eu.id = resv.equipment_unit_id
    JOIN equipment e ON e.id = eu.equipment_id
    WHERE resv.requisition_id = ?
  `).all(reqId);

  res.json({ requisition: { ...reqRow, items, reservations } });
});

router.post('/requisitions', async (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const {
    equipment_id,
    quantity_requested,
    purpose,
    booking_mode,
    scheduled_at,
    expected_return_at,
    required_date,
    expected_return_date,
    notes,
  } = req.body || {};

  const equipmentId = Number(equipment_id);
  const qty = Number(quantity_requested || 1);
  const cleanPurpose = String(purpose || '').trim();
  const mode = String(booking_mode || 'NOW').toUpperCase() === 'SCHEDULED' ? 'SCHEDULED' : 'NOW';
  const cleanScheduledAt = String(scheduled_at || '').trim();
  const cleanExpectedReturnAt = String(expected_return_at || '').trim();

  const today = new Date().toISOString().slice(0, 10);
  let cleanRequiredDate = String(required_date || '').trim();
  if (!cleanRequiredDate) {
    cleanRequiredDate =
      mode === 'SCHEDULED' && /^\d{4}-\d{2}-\d{2}/.test(cleanScheduledAt) ? cleanScheduledAt.slice(0, 10) : today;
  }

  let cleanReturnDate = String(expected_return_date || '').trim();
  if (!cleanReturnDate) {
    cleanReturnDate =
      /^\d{4}-\d{2}-\d{2}/.test(cleanExpectedReturnAt) ? cleanExpectedReturnAt.slice(0, 10) : cleanRequiredDate;
  }

  const effectiveScheduledAt =
    mode === 'SCHEDULED'
      ? cleanScheduledAt
      : cleanScheduledAt || new Date().toISOString().slice(0, 16);

  const cleanNotes = String(notes || '').trim();

  if (!equipmentId || !Number.isInteger(qty) || qty <= 0) {
    res.status(400).json({ error: 'Valid equipment selection and a positive integer quantity are required.' });
    return;
  }
  if (!cleanPurpose || cleanPurpose.length < 3) {
    res.status(400).json({ error: 'Please provide a clear purpose for booking this equipment.' });
    return;
  }
  if (mode === 'SCHEDULED' && !cleanScheduledAt) {
    res.status(400).json({ error: 'Please select a scheduled date and time for your booking.' });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanRequiredDate) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanReturnDate)) {
    res.status(400).json({ error: 'Required date and expected return date must be valid YYYY-MM-DD dates.' });
    return;
  }
  if (cleanReturnDate < cleanRequiredDate) {
    res.status(400).json({ error: 'Expected return date cannot be earlier than the required date.' });
    return;
  }

  const equipmentRow = db.prepare('SELECT id, name, is_active FROM equipment WHERE id = ?').get(equipmentId) as
    | { id: number; name: string; is_active: number }
    | undefined;
  if (!equipmentRow || equipmentRow.is_active !== 1) {
    res.status(404).json({ error: 'Requested equipment catalog item is unavailable or disabled.' });
    return;
  }

  // Authoritative database availability check
  const availStats = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_count,
      SUM(CASE WHEN status IN ('RESERVED', 'BORROWED', 'UNDER_MAINTENANCE', 'DAMAGED') THEN 1 ELSE 0 END) AS busy_count
    FROM equipment_units
    WHERE equipment_id = ?
  `).get(equipmentId) as { available_count: number | null; busy_count: number | null };

  const availableCount = availStats.available_count || 0;
  if (availableCount < qty) {
    const nextReturn = db.prepare(`
      SELECT MIN(i.expected_return_date) AS next_return_date
      FROM issuances i
      JOIN equipment_units u ON u.id = i.equipment_unit_id
      WHERE u.equipment_id = ? AND i.status = 'OUTSTANDING'
    `).get(equipmentId) as { next_return_date: string | null } | undefined;

    res.status(409).json({
      error: UNAVAILABLE_MESSAGE,
      unavailable: true,
      availableCount,
      requestedQuantity: qty,
      earliestExpectedReturn: nextReturn?.next_return_date || null,
    });
    return;
  }

  const ip = getClientIp(req);
  const year = new Date().getFullYear();

  const created = db.transaction(() => {
    const seqRow = db.prepare('SELECT COUNT(*) + 1 AS next_seq FROM requisitions').get() as { next_seq: number };
    const reqNumber = `REQ-${year}-${String(seqRow.next_seq).padStart(4, '0')}`;

    const reqInsert = db.prepare(`
      INSERT INTO requisitions (
        requisition_number, staff_id, department_id, purpose,
        booking_mode, scheduled_at, expected_return_at,
        required_date, expected_return_date, notes, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
    `).run(
      reqNumber,
      req.user!.id,
      req.user!.department_id,
      cleanPurpose,
      mode,
      effectiveScheduledAt,
      cleanExpectedReturnAt || cleanReturnDate,
      cleanRequiredDate,
      cleanReturnDate,
      cleanNotes
    );

    const requisitionId = Number(reqInsert.lastInsertRowid);
    db.prepare(`
      INSERT INTO requisition_items (requisition_id, equipment_id, quantity_requested, quantity_approved)
      VALUES (?, ?, ?, 0)
    `).run(requisitionId, equipmentId, qty);

    logAudit({
      userId: req.user!.id,
      action: 'REQUISITION_SUBMITTED',
      entityType: 'requisition',
      entityId: requisitionId,
      description: `${req.user!.full_name} (${req.user!.staff_number}) submitted ${mode} booking ${reqNumber} for ${qty}x ${equipmentRow.name}.`,
      ipAddress: ip,
    });

    return { requisitionId, reqNumber };
  }).immediate();

  const scheduleSummary = mode === 'SCHEDULED' ? `Scheduled for ${effectiveScheduledAt.replace('T', ' ')}` : 'Book Now (Immediate)';
  const notifTitle = `New Booking Request: ${created.reqNumber}`;
  const notifMsg = `${req.user.full_name} (${req.user.department_name}, ${req.user.telephone}) booked ${qty}x ${equipmentRow.name} (${scheduleSummary}). Purpose: "${cleanPurpose}".`;

  const adminNotificationIds = await notifyAllAdmins({
    type: 'NEW_REQUISITION',
    title: notifTitle,
    message: notifMsg,
    relatedEntityType: 'requisition',
    relatedEntityId: created.requisitionId,
    sendEmail: true,
    sendSms: true,
  });

  notifyItSupportMailList({
    title: notifTitle,
    message: notifMsg,
    relatedEntityType: 'requisition',
    relatedEntityId: created.requisitionId,
  });

  checkpointDatabase(true);

  res.status(201).json({
    id: created.requisitionId,
    requisition_number: created.reqNumber,
    booking_mode: mode,
    scheduled_at: effectiveScheduledAt,
    status: 'PENDING',
    adminNotifiedCount: adminNotificationIds.length,
  });
});

router.get('/reservations', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const reservations = db.prepare(`
    SELECT r.*, u.asset_code, e.name AS equipment_name, e.brand, e.model,
           c.name AS category_name, req.requisition_number, req.required_date, req.expected_return_date,
           COALESCE(approver.full_name, 'IT Desk') AS approved_by_name
    FROM reservations r
    JOIN equipment_units u ON u.id = r.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = r.requisition_id
    LEFT JOIN users approver ON approver.id = r.reserved_by
    WHERE r.staff_id = ?
    ORDER BY r.reserved_at DESC
  `).all(req.user.id);

  res.json({ reservations });
});

router.get('/borrowed', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const borrowed = db.prepare(`
    SELECT i.*, u.asset_code, u.serial_number, e.name AS equipment_name, e.brand, e.model,
           c.name AS category_name, req.requisition_number, COALESCE(issuer.full_name, 'IT Desk') AS issued_by_name,
           CAST(julianday(date('now', 'localtime')) - julianday(date(i.expected_return_date)) AS INTEGER) AS days_overdue
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    LEFT JOIN users issuer ON issuer.id = i.issued_by
    WHERE i.staff_id = ? AND i.status = 'OUTSTANDING'
    ORDER BY i.expected_return_date ASC
  `).all(req.user.id);

  res.json({ borrowed });
});

router.get('/history', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const history = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.status,
           i.condition_at_issuance, i.accessories_handed_over,
           u.asset_code, e.name AS equipment_name, c.name AS category_name,
           req.requisition_number, req.purpose,
           ret.returned_at, ret.condition_on_return, ret.damage_description, ret.missing_accessories,
           receiver.full_name AS received_by_name
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN equipment_categories c ON c.id = e.category_id
    JOIN requisitions req ON req.id = i.requisition_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    LEFT JOIN users receiver ON receiver.id = ret.received_by
    WHERE i.staff_id = ?
    ORDER BY i.issued_at DESC
  `).all(req.user.id);

  res.json({ history });
});

// Explicit isolation guard verifying Test 11 (staff cannot inspect another staff member's history)
router.get('/history/:staffId', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const targetId = Number(req.params.staffId);
  if (targetId !== req.user.id && req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Access denied. You are not authorized to view another staff member’s borrowing history.' });
    return;
  }

  const history = db.prepare(`
    SELECT i.id, i.issuance_number, i.issued_at, i.expected_return_date, i.status,
           u.asset_code, e.name AS equipment_name, req.requisition_number,
           ret.returned_at, ret.condition_on_return
    FROM issuances i
    JOIN equipment_units u ON u.id = i.equipment_unit_id
    JOIN equipment e ON e.id = u.equipment_id
    JOIN requisitions req ON req.id = i.requisition_id
    LEFT JOIN returns ret ON ret.issuance_id = i.id
    WHERE i.staff_id = ?
    ORDER BY i.issued_at DESC
  `).all(targetId);

  res.json({ history });
});

export default router;
