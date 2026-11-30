import nodemailer from 'nodemailer';
import { db } from './db.ts';

function getSmtpTransporter() {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || '587');
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    return null;
  }
  return nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: { user, pass },
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildNotificationEmailHtml(title: string, message: string, recipientName: string): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      <div style="background-color: #0b1f3a; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.8;">Uganda Martyrs' Hospital Lubaga</div>
        <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">IT Equipment Desk Notification</div>
      </div>
      <div style="padding: 24px; background-color: #ffffff; color: #0f172a;">
        <p style="margin: 0 0 12px 0; font-size: 14px;">Dear ${escapeHtml(recipientName)},</p>
        <h2 style="margin: 0 0 12px 0; font-size: 16px; color: #0b1f3a;">${escapeHtml(title)}</h2>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #334155;">${escapeHtml(message)}</p>
        <div style="border-top: 1px solid #e2e8f0; padding-top: 14px; font-size: 12px; color: #64748b;">
          Lubaga Hospital Information Technology Department · Equipment Accountability System
        </div>
      </div>
    </div>
  `;
}

export async function createNotification(params: {
  userId: number;
  type: string;
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
  sendEmail?: boolean;
}): Promise<number> {
  const transporter = params.sendEmail ? getSmtpTransporter() : null;
  const initialEmailStatus = params.sendEmail ? (transporter ? 'PENDING' : 'NOT_APPLICABLE') : 'NOT_APPLICABLE';

  const result = db.prepare(`
    INSERT INTO notifications (user_id, type, title, message, related_entity_type, related_entity_id, email_status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.type,
    params.title,
    params.message,
    params.relatedEntityType || '',
    params.relatedEntityId ?? null,
    initialEmailStatus
  );

  const notificationId = Number(result.lastInsertRowid);

  if (params.sendEmail && transporter) {
    const recipient = db.prepare('SELECT email, full_name FROM users WHERE id = ?').get(params.userId) as
      | { email: string; full_name: string }
      | undefined;

    if (recipient?.email) {
      // Dispatch asynchronously so email delivery failure never reverses a committed equipment transaction
      void deliverNotificationEmail(notificationId, recipient.email, recipient.full_name, params.title, params.message);
    }
  }

  return notificationId;
}

export async function deliverNotificationEmail(
  notificationId: number,
  toEmail: string,
  recipientName: string,
  title: string,
  message: string
): Promise<{ sent: boolean; error?: string }> {
  const transporter = getSmtpTransporter();
  if (!transporter) {
    db.prepare("UPDATE notifications SET email_status = 'NOT_APPLICABLE', email_error = 'SMTP not configured' WHERE id = ?").run(
      notificationId
    );
    return { sent: false, error: 'SMTP is not configured in server environment.' };
  }

  try {
    const from = process.env.SMTP_FROM || 'Lubaga Hospital IT Desk <it-desk@lubagahospital.org>';
    await transporter.sendMail({
      from,
      to: toEmail,
      subject: `[Lubaga IT Desk] ${title}`,
      text: `${title}\n\n${message}\n\nUganda Martyrs' Hospital Lubaga - IT Department`,
      html: buildNotificationEmailHtml(title, message, recipientName),
    });
    db.prepare("UPDATE notifications SET email_status = 'SENT', email_error = '' WHERE id = ?").run(notificationId);
    return { sent: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'SMTP delivery failed';
    db.prepare("UPDATE notifications SET email_status = 'FAILED', email_error = ? WHERE id = ?").run(
      errMsg.slice(0, 500),
      notificationId
    );
    return { sent: false, error: errMsg };
  }
}

export function notifyAllAdmins(params: {
  type: string;
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
  sendEmail?: boolean;
}): void {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1").all() as { id: number }[];
  for (const admin of admins) {
    void createNotification({
      userId: admin.id,
      type: params.type,
      title: params.title,
      message: params.message,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
      sendEmail: params.sendEmail,
    });
  }
}
