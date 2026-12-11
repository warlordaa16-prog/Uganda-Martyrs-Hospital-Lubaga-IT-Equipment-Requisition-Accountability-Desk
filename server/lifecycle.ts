import { db, getSetting } from './db.ts';
import { createNotification, notifyAllAdmins } from './mailer.ts';
import { logAudit } from './security.ts';

let lastSweepAt = 0;

export function getApprovalAlertHours(): number {
  const raw = Number(getSetting('approval_alert_hours', '2'));
  return Number.isFinite(raw) && raw > 0 ? raw : 2;
}

export function sweepExpirationsAndOverdue(force = false): void {
  const nowMs = Date.now();
  if (!force && nowMs - lastSweepAt < 30_000) {
    return;
  }
  lastSweepAt = nowMs;
  const approvalThresholdHours = getApprovalAlertHours();

  const expiredNotificationsToSend: Array<{
    staffId: number;
    requisitionId: number;
    assetCode: string;
    requisitionNumber: string;
  }> = [];

  const overdueNotificationsToSend: Array<{
    issuanceId: number;
    staffId: number;
    assetCode: string;
    equipmentName: string;
    expectedReturnDate: string;
  }> = [];

  const delayedApprovalNotifications: Array<{
    requisitionId: number;
    requisitionNumber: string;
    staffName: string;
    departmentName: string;
    waitingHours: number;
    itemsSummary: string;
  }> = [];

  const runSweep = db.transaction(() => {
    const expiredReservations = db.prepare(`
      SELECT r.id, r.requisition_id, r.equipment_unit_id, r.staff_id,
             u.asset_code, req.requisition_number
      FROM reservations r
      JOIN equipment_units u ON u.id = r.equipment_unit_id
      JOIN requisitions req ON req.id = r.requisition_id
      WHERE r.status = 'ACTIVE' AND datetime(r.expires_at) <= datetime('now')
    `).all() as Array<{
      id: number;
      requisition_id: number;
      equipment_unit_id: number;
      staff_id: number;
      asset_code: string;
      requisition_number: string;
    }>;

    for (const resv of expiredReservations) {
      db.prepare("UPDATE reservations SET status = 'EXPIRED' WHERE id = ?").run(resv.id);

      const otherActive = db.prepare(
        "SELECT id FROM reservations WHERE equipment_unit_id = ? AND status = 'ACTIVE' AND id != ?"
      ).get(resv.equipment_unit_id, resv.id);
      const activeIssuance = db.prepare(
        "SELECT id FROM issuances WHERE equipment_unit_id = ? AND status = 'OUTSTANDING'"
      ).get(resv.equipment_unit_id);

      if (!otherActive && !activeIssuance) {
        db.prepare(
          "UPDATE equipment_units SET status = 'AVAILABLE', updated_at = datetime('now') WHERE id = ? AND status = 'RESERVED'"
        ).run(resv.equipment_unit_id);
      }

      const remainingActiveOrIssued = db.prepare(`
        SELECT COUNT(*) as cnt FROM reservations
        WHERE requisition_id = ? AND status IN ('ACTIVE', 'ISSUED')
      `).get(resv.requisition_id) as { cnt: number };

      if (remainingActiveOrIssued.cnt === 0) {
        db.prepare(
          "UPDATE requisitions SET status = 'EXPIRED', updated_at = datetime('now') WHERE id = ? AND status = 'APPROVED'"
        ).run(resv.requisition_id);
      }

      logAudit({
        userId: null,
        action: 'RESERVATION_EXPIRED',
        entityType: 'reservation',
        entityId: resv.id,
        description: `Reservation for ${resv.asset_code} (${resv.requisition_number}) expired automatically and unit was released.`,
      });

      expiredNotificationsToSend.push({
        staffId: resv.staff_id,
        requisitionId: resv.requisition_id,
        assetCode: resv.asset_code,
        requisitionNumber: resv.requisition_number,
      });
    }

    // Overdue detection: NEVER change overdue equipment status to AVAILABLE. It stays BORROWED until physical return.
    const overdueIssuances = db.prepare(`
      SELECT i.id, i.staff_id, i.expected_return_date, u.asset_code, e.name AS equipment_name
      FROM issuances i
      JOIN equipment_units u ON u.id = i.equipment_unit_id
      JOIN equipment e ON e.id = u.equipment_id
      WHERE i.status = 'OUTSTANDING'
        AND date(i.expected_return_date) < date('now', 'localtime')
    `).all() as Array<{
      id: number;
      staff_id: number;
      expected_return_date: string;
      asset_code: string;
      equipment_name: string;
    }>;

    for (const iss of overdueIssuances) {
      const existingNotif = db.prepare(`
        SELECT id FROM notifications
        WHERE type = 'EQUIPMENT_OVERDUE'
          AND related_entity_type = 'issuance'
          AND related_entity_id = ?
          AND date(created_at) = date('now')
        LIMIT 1
      `).get(iss.id);

      if (!existingNotif) {
        overdueNotificationsToSend.push({
          issuanceId: iss.id,
          staffId: iss.staff_id,
          assetCode: iss.asset_code,
          equipmentName: iss.equipment_name,
          expectedReturnDate: iss.expected_return_date,
        });
      }
    }

    // Delayed approval detection: pending requisitions waiting >= approvalThresholdHours
    const delayedRequisitions = db.prepare(`
      SELECT r.id, r.requisition_number,
             s.full_name AS staff_name,
             COALESCE(d.name, 'Unassigned') AS department_name,
             ROUND((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0, 1) AS waiting_hours,
             COALESCE(GROUP_CONCAT(e.name || ' (x' || ri.quantity_requested || ')', ', '), 'Equipment Request') AS items_summary
      FROM requisitions r
      JOIN users s ON s.id = r.staff_id
      LEFT JOIN departments d ON d.id = r.department_id
      LEFT JOIN requisition_items ri ON ri.requisition_id = r.id
      LEFT JOIN equipment e ON e.id = ri.equipment_id
      WHERE r.status = 'PENDING'
        AND ((julianday('now') - julianday(replace(replace(r.created_at, 'T', ' '), 'Z', ''))) * 24.0) >= ?
      GROUP BY r.id
    `).all(approvalThresholdHours) as Array<{
      id: number;
      requisition_number: string;
      staff_name: string;
      department_name: string;
      waiting_hours: number;
      items_summary: string;
    }>;

    for (const reqRow of delayedRequisitions) {
      const existingDelayNotif = db.prepare(`
        SELECT id FROM notifications
        WHERE type = 'APPROVAL_DELAYED'
          AND related_entity_type = 'requisition'
          AND related_entity_id = ?
          AND date(created_at) = date('now')
        LIMIT 1
      `).get(reqRow.id);

      if (!existingDelayNotif) {
        delayedApprovalNotifications.push({
          requisitionId: reqRow.id,
          requisitionNumber: reqRow.requisition_number,
          staffName: reqRow.staff_name,
          departmentName: reqRow.department_name,
          waitingHours: Number(reqRow.waiting_hours || 0),
          itemsSummary: reqRow.items_summary,
        });
      }
    }
  });

  runSweep.immediate();

  for (const exp of expiredNotificationsToSend) {
    void createNotification({
      userId: exp.staffId,
      type: 'RESERVATION_EXPIRED',
      title: `Reservation Expired: ${exp.assetCode}`,
      message: `Your equipment reservation for ${exp.assetCode} (Requisition ${exp.requisitionNumber}) expired before collection and has been released back to IT inventory.`,
      relatedEntityType: 'requisition',
      relatedEntityId: exp.requisitionId,
      sendEmail: true,
    });
  }

  for (const ov of overdueNotificationsToSend) {
    void createNotification({
      userId: ov.staffId,
      type: 'EQUIPMENT_OVERDUE',
      title: `Overdue Equipment Return: ${ov.assetCode}`,
      message: `${ov.equipmentName} (${ov.assetCode}) was expected back on ${ov.expectedReturnDate}. Please return it to the IT Department immediately.`,
      relatedEntityType: 'issuance',
      relatedEntityId: ov.issuanceId,
      sendEmail: true,
    });
    void notifyAllAdmins({
      type: 'EQUIPMENT_OVERDUE',
      title: `Overdue Asset Alert: ${ov.assetCode}`,
      message: `${ov.equipmentName} (${ov.assetCode}) is overdue (expected return: ${ov.expectedReturnDate}).`,
      relatedEntityType: 'issuance',
      relatedEntityId: ov.issuanceId,
      sendEmail: true,
    });
  }

  for (const delayed of delayedApprovalNotifications) {
    const hrs = delayed.waitingHours;
    const waitLabel = hrs >= 24 ? `${Math.round(hrs / 24)}d` : `${hrs.toFixed(1)}h`;
    void notifyAllAdmins({
      type: 'APPROVAL_DELAYED',
      title: `Delayed Approval Alert: ${delayed.requisitionNumber}`,
      message: `Requisition ${delayed.requisitionNumber} from ${delayed.staffName} (${delayed.departmentName}) for ${delayed.itemsSummary} has waited ${waitLabel} for approval.`,
      relatedEntityType: 'requisition',
      relatedEntityId: delayed.requisitionId,
      sendEmail: true,
    });
  }
}
