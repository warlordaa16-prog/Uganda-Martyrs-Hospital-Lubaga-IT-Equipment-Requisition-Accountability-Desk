import nodemailer from 'nodemailer';
import { db, getSetting } from './db.ts';

export type EmailProviderKind = 'SMTP' | 'GMAIL_SMTP' | 'RESEND' | 'SENDGRID' | 'BREVO';

function getSmtpCredentials(): {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  isGmailFallback: boolean;
} | null {
  const host = process.env.SMTP_HOST?.trim() || '';
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';

  if (host && user && pass && !host.startsWith('.') && !host.endsWith('.') && host.includes('.') && !/\s/.test(host)) {
    const port = Number(process.env.SMTP_PORT || '587');
    return {
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      user,
      pass,
      isGmailFallback: false,
    };
  }

  const gmailUser = process.env.GMAIL_USER?.trim() || (user.toLowerCase().endsWith('@gmail.com') || user.toLowerCase().endsWith('@googlemail.com') ? user : '');
  const gmailPass = process.env.GMAIL_APP_PASSWORD?.trim() || (gmailUser === user ? pass : '');
  if (gmailUser && gmailPass) {
    return {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: gmailUser,
      pass: gmailPass.replace(/\s+/g, ''),
      isGmailFallback: true,
    };
  }

  return null;
}

export function isSmtpConfigured(): boolean {
  return Boolean(getSmtpCredentials());
}

export function getConfiguredEmailProvider(): EmailProviderKind | null {
  const smtp = getSmtpCredentials();
  if (smtp) return smtp.isGmailFallback ? 'GMAIL_SMTP' : 'SMTP';
  if (process.env.RESEND_API_KEY?.trim()) return 'RESEND';
  if (process.env.SENDGRID_API_KEY?.trim()) return 'SENDGRID';
  if (process.env.BREVO_API_KEY?.trim()) return 'BREVO';
  return null;
}

export function isEmailConfigured(): boolean {
  return Boolean(getConfiguredEmailProvider());
}

export function isSmsConfigured(): boolean {
  const url = process.env.SMS_WEBHOOK_URL?.trim() || '';
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getSmtpTransporter() {
  const creds = getSmtpCredentials();
  if (!creds) {
    return null;
  }
  return nodemailer.createTransport({
    host: creds.host,
    port: creds.port,
    secure: creds.secure,
    auth: { user: creds.user, pass: creds.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

function resolveFromAddress(smtpCreds: ReturnType<typeof getSmtpCredentials>): string {
  const explicit = process.env.EMAIL_FROM?.trim() || process.env.SMTP_FROM?.trim();
  if (explicit) return explicit;
  if (smtpCreds?.isGmailFallback) {
    return `Lubaga Hospital IT Desk <${smtpCreds.user}>`;
  }
  return 'Lubaga Hospital IT Desk <it-desk@lubagahospital.org>';
}

function parseFromNameAndEmail(fromStr: string): { name: string; email: string } {
  const match = fromStr.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].replace(/^["']|["']$/g, '').trim() || 'Lubaga Hospital IT Desk',
      email: match[2].trim(),
    };
  }
  return {
    name: 'Lubaga Hospital IT Desk',
    email: fromStr.trim(),
  };
}

async function sendEmailViaConfiguredGateway(params: {
  toEmail: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: boolean; status: 'SENT' | 'FAILED' | 'QUEUED_NO_GATEWAY'; error?: string }> {
  const smtpCreds = getSmtpCredentials();
  const fromAddress = resolveFromAddress(smtpCreds);

  if (smtpCreds) {
    const transporter = getSmtpTransporter();
    if (transporter) {
      try {
        await transporter.sendMail({
          from: fromAddress,
          to: params.toEmail,
          subject: params.subject,
          text: params.text,
          html: params.html,
        });
        return { sent: true, status: 'SENT' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
        return { sent: false, status: 'FAILED', error: msg };
      }
    }
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM?.trim() || process.env.SMTP_FROM?.trim() || 'Lubaga Hospital IT Desk <onboarding@resend.dev>',
          to: [params.toEmail],
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`Resend HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 200)}` : ''}`);
      }
      return { sent: true, status: 'SENT' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resend delivery failed';
      return { sent: false, status: 'FAILED', error: msg };
    }
  }

  const sendgridKey = process.env.SENDGRID_API_KEY?.trim();
  if (sendgridKey) {
    try {
      const parsedFrom = parseFromNameAndEmail(fromAddress);
      const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.toEmail }] }],
          from: { email: parsedFrom.email, name: parsedFrom.name },
          subject: params.subject,
          content: [
            { type: 'text/plain', value: params.text },
            { type: 'text/html', value: params.html },
          ],
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`SendGrid HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 200)}` : ''}`);
      }
      return { sent: true, status: 'SENT' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SendGrid delivery failed';
      return { sent: false, status: 'FAILED', error: msg };
    }
  }

  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (brevoKey) {
    try {
      const parsedFrom = parseFromNameAndEmail(fromAddress);
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: parsedFrom.name, email: parsedFrom.email },
          to: [{ email: params.toEmail }],
          subject: params.subject,
          textContent: params.text,
          htmlContent: params.html,
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`Brevo HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 200)}` : ''}`);
      }
      return { sent: true, status: 'SENT' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Brevo delivery failed';
      return { sent: false, status: 'FAILED', error: msg };
    }
  }

  return {
    sent: false,
    status: 'QUEUED_NO_GATEWAY',
    error: 'No email gateway configured on the server.',
  };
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
        <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">IT Asset Booking &amp; Equipment Desk</div>
      </div>
      <div style="padding: 24px; background-color: #ffffff; color: #0f172a;">
        <p style="margin: 0 0 12px 0; font-size: 14px;">Dear ${escapeHtml(recipientName)},</p>
        <h2 style="margin: 0 0 12px 0; font-size: 16px; color: #0b1f3a;">${escapeHtml(title)}</h2>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #334155; white-space: pre-line;">${escapeHtml(message)}</p>
        <div style="border-top: 1px solid #e2e8f0; padding-top: 14px; font-size: 12px; color: #64748b;">
          Lubaga Hospital Information Technology Department · Asset Booking System
        </div>
      </div>
    </div>
  `;
}

export async function dispatchSms(params: {
  toPhone: string;
  body: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
}): Promise<{ sent: boolean; status: string; error?: string }> {
  const cleanPhone = String(params.toPhone || '').trim();
  if (!cleanPhone) {
    return { sent: false, status: 'NOT_APPLICABLE' };
  }

  const webhookUrl = process.env.SMS_WEBHOOK_URL?.trim();
  const initialStatus = webhookUrl ? 'PENDING' : 'QUEUED_NO_GATEWAY';
  const info = db
    .prepare(`
      INSERT INTO outbound_dispatches (channel, recipient, subject, body, status, related_entity_type, related_entity_id)
      VALUES ('SMS', ?, '', ?, ?, ?, ?)
    `)
    .run(cleanPhone, params.body, initialStatus, params.relatedEntityType || '', params.relatedEntityId ?? null);

  const dispatchId = Number(info.lastInsertRowid);

  if (!webhookUrl) {
    return { sent: false, status: 'QUEUED_NO_GATEWAY' };
  }

  try {
    const parsedUrl = new URL(webhookUrl);
    if (!['https:', 'http:'].includes(parsedUrl.protocol)) {
      throw new Error('Invalid SMS webhook protocol.');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.SMS_WEBHOOK_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${process.env.SMS_WEBHOOK_TOKEN.trim()}`;
    }
    const resp = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ to: cleanPhone, message: params.body }),
    });
    if (!resp.ok) {
      throw new Error(`SMS gateway responded with HTTP ${resp.status}`);
    }
    db.prepare("UPDATE outbound_dispatches SET status = 'SENT' WHERE id = ?").run(dispatchId);
    return { sent: true, status: 'SENT' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMS delivery failed';
    db.prepare("UPDATE outbound_dispatches SET status = 'FAILED', error = ? WHERE id = ?").run(msg.slice(0, 500), dispatchId);
    return { sent: false, status: 'FAILED', error: msg };
  }
}

export async function dispatchDirectEmail(params: {
  toEmail: string;
  recipientName: string;
  subject: string;
  body: string;
  htmlBody?: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
}): Promise<{ sent: boolean; status: string; error?: string }> {
  const cleanEmail = String(params.toEmail || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { sent: false, status: 'NOT_APPLICABLE' };
  }

  const emailReady = isEmailConfigured();
  const initialStatus = emailReady ? 'PENDING' : 'QUEUED_NO_GATEWAY';

  const info = db
    .prepare(`
      INSERT INTO outbound_dispatches (channel, recipient, subject, body, status, related_entity_type, related_entity_id)
      VALUES ('EMAIL', ?, ?, ?, ?, ?, ?)
    `)
    .run(cleanEmail, params.subject, params.body, initialStatus, params.relatedEntityType || '', params.relatedEntityId ?? null);

  const dispatchId = Number(info.lastInsertRowid);

  if (!emailReady) {
    return { sent: false, status: 'QUEUED_NO_GATEWAY', error: 'No email gateway configured on the server.' };
  }

  const sendResult = await sendEmailViaConfiguredGateway({
    toEmail: cleanEmail,
    subject: `[Lubaga IT Desk] ${params.subject}`,
    text: `${params.subject}\n\n${params.body}\n\nUganda Martyrs' Hospital Lubaga - IT Department`,
    html: params.htmlBody || buildNotificationEmailHtml(params.subject, params.body, params.recipientName),
  });

  if (sendResult.sent) {
    db.prepare("UPDATE outbound_dispatches SET status = 'SENT', error = '' WHERE id = ?").run(dispatchId);
    return { sent: true, status: 'SENT' };
  }

  const msg = sendResult.error || 'Email delivery failed';
  db.prepare("UPDATE outbound_dispatches SET status = 'FAILED', error = ? WHERE id = ?").run(msg.slice(0, 500), dispatchId);
  return { sent: false, status: 'FAILED', error: msg };
}

export async function createNotification(params: {
  userId: number;
  type: string;
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
  sendEmail?: boolean;
  sendSms?: boolean;
}): Promise<number> {
  const emailGatewayReady = Boolean(params.sendEmail && isEmailConfigured());
  const initialEmailStatus = params.sendEmail ? (emailGatewayReady ? 'PENDING' : 'NOT_APPLICABLE') : 'NOT_APPLICABLE';
  const smsGatewayReady = Boolean(params.sendSms && isSmsConfigured());
  const initialSmsStatus = params.sendSms ? (smsGatewayReady ? 'PENDING' : 'NOT_APPLICABLE') : 'NOT_APPLICABLE';

  const result = db.prepare(`
    INSERT INTO notifications (user_id, type, title, message, related_entity_type, related_entity_id, email_status, sms_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.type,
    params.title,
    params.message,
    params.relatedEntityType || '',
    params.relatedEntityId ?? null,
    initialEmailStatus,
    initialSmsStatus
  );

  const notificationId = Number(result.lastInsertRowid);

  if (params.sendEmail || params.sendSms) {
    const recipient = db.prepare('SELECT email, telephone, full_name FROM users WHERE id = ?').get(params.userId) as
      | { email: string; telephone: string; full_name: string }
      | undefined;

    if (recipient?.email && params.sendEmail && emailGatewayReady) {
      void deliverNotificationEmail(notificationId, recipient.email, recipient.full_name, params.title, params.message);
    }
    if (recipient?.telephone && params.sendSms) {
      void (async () => {
        const smsRes = await dispatchSms({
          toPhone: recipient.telephone,
          body: `[Lubaga IT Desk] ${params.title}: ${params.message}`,
          relatedEntityType: params.relatedEntityType,
          relatedEntityId: params.relatedEntityId,
        });
        db.prepare('UPDATE notifications SET sms_status = ?, sms_error = ? WHERE id = ?').run(
          smsRes.sent ? 'SENT' : smsRes.status === 'FAILED' ? 'FAILED' : 'NOT_APPLICABLE',
          smsRes.error || '',
          notificationId
        );
      })();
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
  if (!isEmailConfigured()) {
    db.prepare("UPDATE notifications SET email_status = 'NOT_APPLICABLE', email_error = 'Email gateway not configured' WHERE id = ?").run(
      notificationId
    );
    return { sent: false, error: 'Email gateway is not configured in server environment.' };
  }

  const sendResult = await sendEmailViaConfiguredGateway({
    toEmail,
    subject: `[Lubaga IT Desk] ${title}`,
    text: `${title}\n\n${message}\n\nUganda Martyrs' Hospital Lubaga - IT Department`,
    html: buildNotificationEmailHtml(title, message, recipientName),
  });

  if (sendResult.sent) {
    db.prepare("UPDATE notifications SET email_status = 'SENT', email_error = '' WHERE id = ?").run(notificationId);
    return { sent: true };
  }

  const errMsg = sendResult.error || 'Email delivery failed';
  db.prepare("UPDATE notifications SET email_status = 'FAILED', email_error = ? WHERE id = ?").run(
    errMsg.slice(0, 500),
    notificationId
  );
  return { sent: false, error: errMsg };
}

export function notifyAllAdmins(params: {
  type: string;
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
  sendEmail?: boolean;
  sendSms?: boolean;
}): Promise<number[]> {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1").all() as { id: number }[];
  return Promise.all(
    admins.map((admin) =>
      createNotification({
        userId: admin.id,
        type: params.type,
        title: params.title,
        message: params.message,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
        sendEmail: params.sendEmail,
        sendSms: params.sendSms,
      })
    )
  );
}

export function notifyItSupportMailList(params: {
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number | null;
}): void {
  const itEmail = getSetting('it_notification_email', 'ictsupport@lubagahospital.org').trim();
  const itPhone = getSetting('it_notification_phone', '+256414000000').trim();

  if (itEmail) {
    void dispatchDirectEmail({
      toEmail: itEmail,
      recipientName: 'Lubaga Hospital IT Support',
      subject: params.title,
      body: params.message,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
    });
  }
  if (itPhone) {
    void dispatchSms({
      toPhone: itPhone,
      body: `[Lubaga IT Support] ${params.title}: ${params.message}`,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
    });
  }
}
