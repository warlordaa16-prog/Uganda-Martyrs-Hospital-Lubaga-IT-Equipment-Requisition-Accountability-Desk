import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import crypto from 'crypto';
import express from 'express';
import { authenticateViaActiveDirectory, getActiveDirectoryConfig } from '../ad.ts';
import { checkpointDatabase, db, getSetting } from '../db.ts';
import {
  dispatchDirectEmail,
  dispatchSms,
  isEmailConfigured,
  isSmsConfigured,
  notifyAllAdmins,
} from '../mailer.ts';
import {
  type AuthenticatedRequest,
  checkIpRateLimit,
  clearIpRateLimit,
  clearSessionCookie,
  createSession,
  detectRequestPortal,
  extractAllSessionTokens,
  extractSessionToken,
  getClientIp,
  hashPassword,
  hashSessionToken,
  issueStepUpToken,
  logAudit,
  parseAndVerifySignedSessionToken,
  requireAuth,
  setSessionCookie,
  validatePasswordStrength,
  verifyPassword,
} from '../security.ts';

const router = express.Router();

function resolveRpAndOrigin(req: express.Request): { rpID: string; origin: string; rpName: string } {
  const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const hostHeader = fwdHost || req.headers.host || 'localhost:3000';
  const rpID = hostHeader.split(':')[0].toLowerCase();

  const fwdProto = typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'].split(',')[0].trim() : '';
  const proto = fwdProto || (rpID === 'localhost' || rpID === '127.0.0.1' ? req.protocol || 'http' : 'https');
  let origin = `${proto}://${hostHeader}`;

  const reqOrigin = req.headers.origin;
  if (typeof reqOrigin === 'string') {
    try {
      const parsed = new URL(reqOrigin);
      if (parsed.hostname.toLowerCase() === rpID) {
        origin = parsed.origin;
      }
    } catch {
      // Ignore malformed origin header and keep host-derived origin
    }
  }

  return {
    rpID,
    origin,
    rpName: 'Lubaga Hospital IT Equipment Desk',
  };
}

function hashSha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function generateActivationCredentials() {
  const otp = String(crypto.randomInt(100000, 1000000));
  const activationToken = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  return {
    otp,
    otpHash: hashSha256(otp),
    activationToken,
    tokenHash: hashSha256(activationToken),
    expiresAt,
  };
}

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function dispatchActivationNotice(params: {
  userId: number;
  email: string;
  telephone: string;
  fullName: string;
  otp: string;
  activationToken: string;
  origin: string;
}): Promise<{
  previewOtp?: string;
  emailSent: boolean;
  emailStatus: string;
  emailError?: string;
  smsStatus: string;
}> {
  const activationUrl = `${params.origin}/?activate_token=${encodeURIComponent(params.activationToken)}&email=${encodeURIComponent(params.email)}`;
  const subject = 'Your Lubaga Hospital IT Desk Verification OTP';
  const body = `Your 6-digit verification OTP code is: ${params.otp} (valid for 15 minutes).\n\nYou can also activate your account directly using this link:\n${activationUrl}\n\nYour account cannot access the dashboard until email verification is completed.`;
  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
      <div style="background-color: #0b1f3a; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.85;">Uganda Martyrs' Hospital Lubaga</div>
        <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">IT Asset Booking &amp; Equipment Desk</div>
      </div>
      <div style="padding: 24px; background-color: #ffffff; color: #0f172a;">
        <p style="margin: 0 0 12px 0; font-size: 14px;">Dear ${escapeEmailHtml(params.fullName)},</p>
        <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #334155;">Use the 6-digit verification OTP code below to verify your registered email address (<strong>${escapeEmailHtml(params.email)}</strong>) and activate your account:</p>
        <div style="margin: 16px 0 20px 0; padding: 16px; background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; text-align: center;">
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; margin-bottom: 6px;">6-Digit Verification OTP</div>
          <div style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 32px; font-weight: 700; letter-spacing: 0.3em; color: #0b1f3a;">${escapeEmailHtml(params.otp)}</div>
          <div style="font-size: 12px; color: #64748b; margin-top: 8px;">Valid for 15 minutes</div>
        </div>
        <p style="margin: 0 0 16px 0; font-size: 13px; color: #334155;">Or click the button below to activate directly:</p>
        <p style="margin: 0 0 20px 0;">
          <a href="${escapeEmailHtml(activationUrl)}" style="display: inline-block; padding: 10px 18px; background-color: #2563eb; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 14px; font-weight: 600;">Verify &amp; Activate Account</a>
        </p>
        <div style="border-top: 1px solid #e2e8f0; padding-top: 14px; font-size: 12px; color: #64748b;">
          Lubaga Hospital Information Technology Department · Asset Booking System
        </div>
      </div>
    </div>
  `;

  const emailRes = await dispatchDirectEmail({
    toEmail: params.email,
    recipientName: params.fullName,
    subject,
    body,
    htmlBody,
    relatedEntityType: 'user',
    relatedEntityId: params.userId,
  });

  const smsRes = isSmsConfigured()
    ? await dispatchSms({
        toPhone: params.telephone,
        body: `Lubaga IT Asset Desk OTP: ${params.otp}. Enter this code to activate your account (valid 15 mins).`,
        relatedEntityType: 'user',
        relatedEntityId: params.userId,
      })
    : { sent: false, status: 'NOT_APPLICABLE' };

  const previewAllowed = !isEmailConfigured();
  return {
    previewOtp: previewAllowed ? params.otp : undefined,
    emailSent: emailRes.sent,
    emailStatus: emailRes.status,
    emailError: emailRes.error,
    smsStatus: smsRes.status,
  };
}

function getUserPayload(userId: number) {
  const user = db.prepare(`
    SELECT u.id, u.staff_number, u.first_name, u.last_name, u.full_name, u.department_id,
           COALESCE(d.name, 'Unassigned') AS department_name,
           COALESCE(d.code, 'N/A') AS department_code,
           u.job_title, u.email, u.telephone, u.username, u.role,
           u.is_active, u.is_verified, u.auth_provider, u.must_change_password, u.last_login_at
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.id = ?
  `).get(userId) as Record<string, unknown> | undefined;

  if (!user) return null;
  const biometricCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM webauthn_credentials WHERE user_id = ?').get(userId) as { cnt: number }
  ).cnt;
  const unreadNotifications = (
    db.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(userId) as { cnt: number }
  ).cnt;

  return {
    ...user,
    biometric_count: biometricCount,
    unread_notifications: unreadNotifications,
  };
}

router.get('/setup-status', (_req, res) => {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const adminRow = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'").get() as { cnt: number };
  const staffRow = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'STAFF'").get() as { cnt: number };
  const departments = db
    .prepare('SELECT id, name, code FROM departments WHERE is_active = 1 ORDER BY name ASC')
    .all();
  const unitCounts = db.prepare(`
    SELECT
      COUNT(*) AS total_units,
      SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) AS available_units,
      SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END) AS reserved_units,
      SUM(CASE WHEN status = 'BORROWED' THEN 1 ELSE 0 END) AS borrowed_units
    FROM equipment_units
    WHERE status NOT IN ('RETIRED', 'LOST')
  `).get() as { total_units: number; available_units: number | null; reserved_units: number | null; borrowed_units: number | null };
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
  const adCfg = getActiveDirectoryConfig();
  res.json({
    initialized: row.cnt > 0,
    hasAdmin: adminRow.cnt > 0,
    hasStaff: staffRow.cnt > 0,
    totalUsers: row.cnt,
    departments,
    publicOverview: {
      summary: {
        totalUnits: unitCounts.total_units || 0,
        availableUnits: unitCounts.available_units || 0,
        reservedUnits: unitCounts.reserved_units || 0,
        borrowedUnits: unitCounts.borrowed_units || 0,
        activeCategories: categoryStock.length,
      },
      categoryStock,
    },
    adEnabled: adCfg.enabled,
    adDomain: adCfg.domain,
    azureAdEnabled: Boolean(adCfg.azureTenantId && adCfg.azureClientId),
  });
});

router.post('/setup-admin', (req, res) => {
  const ip = getClientIp(req);
  const {
    staff_number,
    full_name,
    department_id,
    job_title,
    email,
    telephone,
    username,
    password,
  } = req.body || {};

  if (!staff_number || !full_name || !job_title || !email || !telephone || !username || !password) {
    res.status(400).json({ error: 'All administrator fields are required.' });
    return;
  }

  const trimmedUsername = String(username).trim().toLowerCase();
  const trimmedEmail = String(email).trim().toLowerCase();
  const trimmedStaffNo = String(staff_number).trim().toUpperCase();
  const trimmedName = String(full_name).trim();
  const trimmedTitle = String(job_title).trim();
  const trimmedPhone = String(telephone).trim();

  if (!trimmedUsername) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  const pwErr = validatePasswordStrength(String(password));
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }

  let deptId = Number(department_id);
  if (!deptId) {
    const itDept = db.prepare("SELECT id FROM departments WHERE code = 'IT' LIMIT 1").get() as { id: number } | undefined;
    const firstDept = db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
    deptId = itDept?.id || firstDept?.id || 0;
  }

  if (!deptId) {
    res.status(400).json({ error: 'Valid hospital department is required.' });
    return;
  }

  const passwordHash = hashPassword(String(password));

  try {
    const createdUserId = db.transaction(() => {
      const existingAdminCount = (
        db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'").get() as { cnt: number }
      ).cnt;
      if (existingAdminCount > 0) {
        throw new Error('ALREADY_INITIALIZED');
      }

      const duplicate = db.prepare(`
        SELECT id, username, email, staff_number FROM users
        WHERE LOWER(username) = ? OR LOWER(email) = ? OR UPPER(staff_number) = ?
        LIMIT 1
      `).get(trimmedUsername, trimmedEmail, trimmedStaffNo) as
        | { id: number; username: string; email: string; staff_number: string }
        | undefined;
      if (duplicate) {
        throw new Error('DUPLICATE_ACCOUNT');
      }

      const info = db.prepare(`
        INSERT INTO users (
          staff_number, full_name, department_id, job_title, email, telephone,
          username, password_hash, role, is_active, is_verified, must_change_password, last_login_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ADMIN', 1, 1, 0, datetime('now'))
      `).run(
        trimmedStaffNo,
        trimmedName,
        deptId,
        trimmedTitle,
        trimmedEmail,
        trimmedPhone,
        trimmedUsername,
        passwordHash
      );

      const newId = Number(info.lastInsertRowid);
      logAudit({
        userId: newId,
        action: 'SYSTEM_ADMIN_INITIALIZED',
        entityType: 'user',
        entityId: newId,
        description: `Primary IT Administrator account created (${trimmedUsername} / ${trimmedStaffNo}).`,
        ipAddress: ip,
      });
      return newId;
    }).immediate();

    const session = createSession(createdUserId, ip, req.headers['user-agent'] || '');
    setSessionCookie(req, res, session.token, 'ADMIN');
    checkpointDatabase(true);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: getUserPayload(createdUserId),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
      res.status(403).json({ error: 'IT Administrator account is already active. Please sign in.' });
      return;
    }
    if (err instanceof Error && err.message === 'DUPLICATE_ACCOUNT') {
      res.status(409).json({ error: 'Username, email, or staff number is already registered.' });
      return;
    }
    res.status(400).json({ error: 'Failed to initialize administrator account.' });
  }
});

router.post('/register', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 15, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many registration attempts from this address. Please try again later.' });
    return;
  }

  const {
    staff_number,
    first_name,
    last_name,
    full_name,
    department_id,
    service_element,
    job_title,
    email,
    telephone,
    username,
    password,
  } = req.body || {};

  let cleanFirst = String(first_name || '').trim();
  let cleanLast = String(last_name || '').trim();
  const rawFull = String(full_name || '').trim();

  if (!cleanFirst && rawFull) {
    const parts = rawFull.split(/\s+/);
    cleanFirst = parts[0] || '';
    cleanLast = parts.slice(1).join(' ');
  }

  const cleanName = [cleanFirst, cleanLast].filter(Boolean).join(' ').trim();
  if (!cleanFirst || !cleanLast || !email || !telephone || !password) {
    res.status(400).json({ error: 'First name, last name, phone number, department/service element, email, and password are required.' });
    return;
  }

  let deptId = Number(department_id) || 0;
  const cleanServiceElement = String(service_element || '').trim();
  if (!deptId && cleanServiceElement) {
    const matched = db
      .prepare('SELECT id FROM departments WHERE (LOWER(name) = LOWER(?) OR UPPER(code) = UPPER(?)) AND is_active = 1 LIMIT 1')
      .get(cleanServiceElement, cleanServiceElement) as { id: number } | undefined;
    if (matched) {
      deptId = matched.id;
    } else {
      const code =
        cleanServiceElement
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 6) || `ELM${Date.now().toString().slice(-3)}`;
      try {
        const ins = db
          .prepare('INSERT INTO departments (name, code, location) VALUES (?, ?, ?)')
          .run(cleanServiceElement, code, 'Lubaga Hospital');
        deptId = Number(ins.lastInsertRowid);
      } catch {
        const fallback = db.prepare('SELECT id FROM departments WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get() as
          | { id: number }
          | undefined;
        deptId = fallback?.id || 0;
      }
    }
  }

  if (!deptId) {
    res.status(400).json({ error: 'Service Element or Department is required.' });
    return;
  }

  const deptExists = db.prepare('SELECT id FROM departments WHERE id = ? AND is_active = 1').get(deptId);
  if (!deptExists) {
    res.status(400).json({ error: 'Selected service element or department is invalid or inactive.' });
    return;
  }

  const cleanTitle = job_title && String(job_title).trim() ? String(job_title).trim() : 'Hospital Staff';
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPhone = String(telephone).trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address for account activation.' });
    return;
  }
  const pwErr = validatePasswordStrength(String(password));
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }

  let cleanStaffNo = staff_number && String(staff_number).trim() ? String(staff_number).trim().toUpperCase() : '';
  if (!cleanStaffNo) {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    let seq = countRow.cnt + 1;
    while (true) {
      const candidate = `LUB-STF-${String(seq).padStart(3, '0')}`;
      const exists = db.prepare('SELECT 1 FROM users WHERE UPPER(staff_number) = ? LIMIT 1').get(candidate);
      if (!exists) {
        cleanStaffNo = candidate;
        break;
      }
      seq += 1;
    }
  }

  let cleanUsername = username && String(username).trim() ? String(username).trim().toLowerCase() : cleanEmail;
  if (cleanUsername === cleanEmail) {
    const usernameConflict = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = ? AND LOWER(email) != ? LIMIT 1')
      .get(cleanUsername, cleanEmail);
    if (usernameConflict) {
      cleanUsername = `${cleanEmail.split('@')[0]}.${Date.now().toString(36).slice(-4)}`;
    }
  }

  const duplicate = db.prepare(`
    SELECT id, username, email, staff_number FROM users
    WHERE LOWER(username) = ? OR LOWER(email) = ? OR UPPER(staff_number) = ?
    LIMIT 1
  `).get(cleanUsername, cleanEmail, cleanStaffNo) as
    | { id: number; username: string; email: string; staff_number: string }
    | undefined;

  if (duplicate) {
    if (duplicate.email === cleanEmail) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }
    if (duplicate.username === cleanUsername) {
      res.status(409).json({ error: 'That username is already taken. Please choose another.' });
      return;
    }
    res.status(409).json({ error: 'An account with this staff number already exists.' });
    return;
  }

  const passwordHash = hashPassword(String(password));
  const activation = generateActivationCredentials();

  const info = db.prepare(`
    INSERT INTO users (
      staff_number, first_name, last_name, full_name, department_id, job_title, email, telephone,
      username, password_hash, role, is_active, is_verified,
      activation_otp_hash, activation_otp_expires_at, activation_token_hash,
      auth_provider, must_change_password
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STAFF', 1, 0, ?, ?, ?, 'LOCAL', 0)
  `).run(
    cleanStaffNo,
    cleanFirst,
    cleanLast,
    cleanName,
    deptId,
    cleanTitle,
    cleanEmail,
    cleanPhone,
    cleanUsername,
    passwordHash,
    activation.otpHash,
    activation.expiresAt,
    activation.tokenHash
  );

  const newUserId = Number(info.lastInsertRowid);
  checkpointDatabase(true);

  const { origin } = resolveRpAndOrigin(req);
  const dispatch = await dispatchActivationNotice({
    userId: newUserId,
    email: cleanEmail,
    telephone: cleanPhone,
    fullName: cleanName,
    otp: activation.otp,
    activationToken: activation.activationToken,
    origin,
  });

  logAudit({
    userId: newUserId,
    action: 'STAFF_SELF_REGISTERED',
    entityType: 'user',
    entityId: newUserId,
    description: `Hospital staff "${cleanName}" (${cleanStaffNo}) registered (${cleanUsername}); OTP email status: ${dispatch.emailStatus}.`,
    ipAddress: ip,
  });

  notifyAllAdmins({
    type: 'ACCOUNT_CREATED',
    title: 'New Staff Account Registered',
    message: `${cleanName} (${cleanStaffNo}) created a staff account (${cleanUsername}) and requested email OTP activation.`,
    relatedEntityType: 'user',
    relatedEntityId: newUserId,
    sendEmail: false,
  });

  clearIpRateLimit(ip);
  checkpointDatabase(true);
  res.status(201).json({
    ok: true,
    requiresActivation: true,
    email: cleanEmail,
    emailSent: dispatch.emailSent,
    emailStatus: dispatch.emailStatus,
    emailError: dispatch.emailError,
    previewOtp: dispatch.previewOtp,
    user: getUserPayload(newUserId),
  });
});

router.post('/verify-activation', (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 25, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many activation attempts. Please wait and try again.' });
    return;
  }

  const { email, otp, token } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();
  const cleanToken = String(token || '').trim();

  if (!cleanToken && (!cleanEmail || !cleanOtp)) {
    res.status(400).json({ error: 'Email and 6-digit OTP code (or activation link token) are required.' });
    return;
  }

  let user:
    | {
        id: number;
        username: string;
        email: string;
        is_verified: number;
        is_active: number;
        activation_otp_hash: string | null;
        activation_otp_expires_at: string | null;
        activation_token_hash: string | null;
      }
    | undefined;

  if (cleanToken) {
    const tHash = hashSha256(cleanToken);
    user = db
      .prepare(`
        SELECT id, username, email, is_verified, is_active, activation_otp_hash, activation_otp_expires_at, activation_token_hash
        FROM users WHERE activation_token_hash = ? LIMIT 1
      `)
      .get(tHash) as typeof user;
  } else {
    user = db
      .prepare(`
        SELECT id, username, email, is_verified, is_active, activation_otp_hash, activation_otp_expires_at, activation_token_hash
        FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1
      `)
      .get(cleanEmail, cleanEmail) as typeof user;
  }

  if (!user) {
    res.status(404).json({ error: 'Account or activation link not found.' });
    return;
  }
  if (user.is_active !== 1) {
    res.status(403).json({ error: 'Account has been disabled by the IT Administrator.' });
    return;
  }

  if (user.is_verified === 1) {
    const session = createSession(user.id, ip, req.headers['user-agent'] || '');
    const payload = getUserPayload(user.id) as { role?: 'ADMIN' | 'STAFF' } | null;
    setSessionCookie(req, res, session.token, payload?.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
    checkpointDatabase(true);
    res.json({
      ok: true,
      alreadyVerified: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: payload,
    });
    return;
  }

  if (!user.activation_otp_expires_at || new Date(user.activation_otp_expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Activation OTP/link has expired. Click "Resend OTP" to receive a new code.' });
    return;
  }

  if (!cleanToken) {
    const submittedOtpHash = hashSha256(cleanOtp);
    if (!user.activation_otp_hash || submittedOtpHash !== user.activation_otp_hash) {
      res.status(400).json({ error: 'Invalid 6-digit OTP code. Please check your email or SMS and try again.' });
      return;
    }
  }

  db.prepare(`
    UPDATE users
    SET is_verified = 1,
        activation_otp_hash = NULL,
        activation_otp_expires_at = NULL,
        activation_token_hash = NULL,
        last_login_at = datetime('now'),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(user.id);

  clearIpRateLimit(ip);
  const session = createSession(user.id, ip, req.headers['user-agent'] || '');
  const payload = getUserPayload(user.id) as { role?: 'ADMIN' | 'STAFF' } | null;
  setSessionCookie(req, res, session.token, payload?.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
  checkpointDatabase(true);
  logAudit({
    userId: user.id,
    action: 'ACCOUNT_ACTIVATED',
    entityType: 'user',
    entityId: user.id,
    description: `User "${user.username}" activated account via ${cleanToken ? 'activation email link' : 'OTP verification'}.`,
    ipAddress: ip,
  });

  res.json({
    ok: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: payload,
  });
});

router.post('/resend-activation', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 10, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many OTP resend requests. Please wait a few minutes.' });
    return;
  }

  const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    res.status(400).json({ error: 'Account email or username is required.' });
    return;
  }

  const user = db
    .prepare('SELECT id, full_name, email, telephone, is_verified, is_active FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? OR UPPER(staff_number) = UPPER(?) LIMIT 1')
    .get(cleanEmail, cleanEmail, cleanEmail) as
    | { id: number; full_name: string; email: string; telephone: string; is_verified: number; is_active: number }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'No account found with that email address.' });
    return;
  }
  if (user.is_active !== 1) {
    res.status(403).json({ error: 'Account is disabled. Contact the IT Administrator.' });
    return;
  }
  if (user.is_verified === 1) {
    res.status(400).json({ error: 'This account is already activated. You can sign in directly.' });
    return;
  }

  const activation = generateActivationCredentials();
  db.prepare(`
    UPDATE users
    SET activation_otp_hash = ?, activation_otp_expires_at = ?, activation_token_hash = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(activation.otpHash, activation.expiresAt, activation.tokenHash, user.id);
  checkpointDatabase(true);

  const { origin } = resolveRpAndOrigin(req);
  const dispatch = await dispatchActivationNotice({
    userId: user.id,
    email: user.email,
    telephone: user.telephone,
    fullName: user.full_name,
    otp: activation.otp,
    activationToken: activation.activationToken,
    origin,
  });
  checkpointDatabase(true);

  res.json({
    ok: true,
    email: user.email,
    emailSent: dispatch.emailSent,
    emailStatus: dispatch.emailStatus,
    emailError: dispatch.emailError,
    previewOtp: dispatch.previewOtp,
  });
});

router.post('/login', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 25, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many login attempts from this address. Please try again later.' });
    return;
  }

  const { username, password, portal } = req.body || {};
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  const requestedPortal = portal === 'ADMIN' || portal === 'STAFF' ? portal : null;

  const identifier = String(username).trim().toLowerCase();
  type LoginUserRow = {
    id: number;
    username: string;
    email: string;
    password_hash: string;
    role: 'ADMIN' | 'STAFF';
    is_active: number;
    is_verified: number;
    must_change_password: number;
    failed_login_attempts: number;
    locked_until: string | null;
  };
  let user = db.prepare(`
    SELECT id, username, email, password_hash, role, is_active, is_verified, must_change_password,
           failed_login_attempts, locked_until
    FROM users
    WHERE LOWER(username) = ? OR LOWER(email) = ? OR UPPER(staff_number) = UPPER(?)
    LIMIT 1
  `).get(identifier, identifier, identifier) as LoginUserRow | undefined;

  if (!user && !identifier.includes('@')) {
    const emailLocalMatches = db.prepare(`
      SELECT id, username, email, password_hash, role, is_active, is_verified, must_change_password,
             failed_login_attempts, locked_until
      FROM users
      WHERE LOWER(email) LIKE ?
      LIMIT 2
    `).all(`${identifier}@%`) as LoginUserRow[];
    if (emailLocalMatches.length === 1) {
      user = emailLocalMatches[0];
    } else {
      const fullNameMatches = db.prepare(`
        SELECT id, username, email, password_hash, role, is_active, is_verified, must_change_password,
               failed_login_attempts, locked_until
        FROM users
        WHERE LOWER(full_name) = ?
        LIMIT 2
      `).all(identifier) as LoginUserRow[];
      if (fullNameMatches.length === 1) {
        user = fullNameMatches[0];
      }
    }
  }

  if (!user) {
    logAudit({
      userId: null,
      action: 'LOGIN_FAILED',
      entityType: 'auth',
      description: `Failed login attempt for unknown username "${identifier}".`,
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  if (user.is_active !== 1) {
    logAudit({
      userId: user.id,
      action: 'LOGIN_BLOCKED_INACTIVE',
      entityType: 'user',
      entityId: user.id,
      description: `Inactive account "${user.username}" attempted to sign in.`,
      ipAddress: ip,
    });
    res.status(403).json({ error: 'Your account is deactivated. Please contact the IT Administrator.' });
    return;
  }

  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    const minsLeft = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
    res.status(429).json({ error: `Account temporarily locked due to repeated failed logins. Try again in ${minsLeft} minute(s).` });
    return;
  }

  const valid = verifyPassword(String(password), user.password_hash);
  if (!valid) {
    const maxAttempts = Number(getSetting('max_login_attempts', '5')) || 5;
    const lockoutMins = Number(getSetting('lockout_minutes', '15')) || 15;
    const nextAttempts = user.failed_login_attempts + 1;
    const lockUntil = nextAttempts >= maxAttempts ? new Date(Date.now() + lockoutMins * 60_000).toISOString() : null;

    db.prepare(`
      UPDATE users
      SET failed_login_attempts = ?, locked_until = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextAttempts, lockUntil, user.id);

    logAudit({
      userId: user.id,
      action: 'LOGIN_FAILED',
      entityType: 'user',
      entityId: user.id,
      description: `Invalid password for "${user.username}" (attempt ${nextAttempts}/${maxAttempts}).`,
      ipAddress: ip,
    });

    if (lockUntil) {
      res.status(429).json({ error: `Account locked for ${lockoutMins} minutes due to repeated failed attempts.` });
    } else {
      res.status(401).json({ error: 'Invalid username or password.' });
    }
    return;
  }

  if (requestedPortal === 'ADMIN' && user.role !== 'ADMIN') {
    res.status(403).json({
      error: 'Access denied. This portal is reserved for IT Administrators. Please sign in through the Hospital Staff Portal.',
    });
    return;
  }

  if (user.is_verified !== 1 && user.role !== 'ADMIN') {
    const profileRow = db
      .prepare('SELECT full_name, telephone FROM users WHERE id = ?')
      .get(user.id) as { full_name: string; telephone: string } | undefined;
    const activation = generateActivationCredentials();
    db.prepare(`
      UPDATE users
      SET activation_otp_hash = ?, activation_otp_expires_at = ?, activation_token_hash = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(activation.otpHash, activation.expiresAt, activation.tokenHash, user.id);
    checkpointDatabase(true);

    const { origin } = resolveRpAndOrigin(req);
    const dispatch = await dispatchActivationNotice({
      userId: user.id,
      email: user.email,
      telephone: profileRow?.telephone || '',
      fullName: profileRow?.full_name || user.username,
      otp: activation.otp,
      activationToken: activation.activationToken,
      origin,
    });
    checkpointDatabase(true);

    res.status(403).json({
      error: dispatch.emailSent
        ? `Account verification is required. A fresh 6-digit OTP has been sent to ${user.email}.`
        : 'Account verification is required. Please complete OTP activation below.',
      requiresActivation: true,
      email: user.email,
      emailSent: dispatch.emailSent,
      emailStatus: dispatch.emailStatus,
      emailError: dispatch.emailError,
      previewOtp: dispatch.previewOtp,
    });
    return;
  }

  clearIpRateLimit(ip);
  db.prepare(`
    UPDATE users
    SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ?
  `).run(user.id);

  const sessionPortal = user.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
  const session = createSession(user.id, ip, req.headers['user-agent'] || '');
  setSessionCookie(req, res, session.token, sessionPortal);
  checkpointDatabase(true);
  logAudit({
    userId: user.id,
    action: 'LOGIN_SUCCESS',
    entityType: 'user',
    entityId: user.id,
    description: `User "${user.username}" signed in with password.`,
    ipAddress: ip,
  });

  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: getUserPayload(user.id),
  });
});

router.post('/ad-login', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 25, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many Active Directory login attempts. Please try again later.' });
    return;
  }

  const { username, password } = req.body || {};
  if (!username || !password) {
    res.status(400).json({ error: 'Domain username or email and password are required.' });
    return;
  }

  try {
    const adProfile = await authenticateViaActiveDirectory(String(username), String(password));
    const cfg = getActiveDirectoryConfig();

    let existing = db
      .prepare(`
        SELECT id, is_active, role
        FROM users
        WHERE LOWER(username) = ? OR LOWER(email) = ? OR (ad_dn != '' AND ad_dn = ?)
        LIMIT 1
      `)
      .get(adProfile.username.toLowerCase(), adProfile.email.toLowerCase(), adProfile.dn) as
      | { id: number; is_active: number; role: 'ADMIN' | 'STAFF' }
      | undefined;

    if (existing) {
      if (existing.is_active !== 1) {
        res.status(403).json({ error: 'This account has been deactivated in the IT Asset system.' });
        return;
      }
      db.prepare(`
        UPDATE users
        SET is_verified = 1, auth_provider = 'ACTIVE_DIRECTORY', ad_dn = ?,
            last_login_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(adProfile.dn, existing.id);
    } else {
      if (!cfg.autoProvision) {
        res.status(403).json({ error: 'Your AD account is authenticated, but auto-provisioning is disabled. Contact IT Admin.' });
        return;
      }

      let deptId = 0;
      if (adProfile.department) {
        const matched = db
          .prepare('SELECT id FROM departments WHERE LOWER(name) LIKE LOWER(?) OR UPPER(code) = UPPER(?) LIMIT 1')
          .get(`%${adProfile.department}%`, adProfile.department) as { id: number } | undefined;
        if (matched) deptId = matched.id;
      }
      if (!deptId) {
        const opd = db.prepare("SELECT id FROM departments WHERE code = 'OPD' LIMIT 1").get() as { id: number } | undefined;
        const first = db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
        deptId = opd?.id || first?.id || 0;
      }

      const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
      const staffNumber = `LUB-AD-${String(countRow.cnt + 1).padStart(3, '0')}`;
      const randomPasswordHash = hashPassword(crypto.randomBytes(24).toString('hex'));

      const ins = db
        .prepare(`
          INSERT INTO users (
            staff_number, first_name, last_name, full_name, department_id, job_title,
            email, telephone, username, password_hash, role, is_active, is_verified,
            auth_provider, ad_dn, must_change_password, last_login_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STAFF', 1, 1, 'ACTIVE_DIRECTORY', ?, 0, datetime('now'))
        `)
        .run(
          staffNumber,
          adProfile.firstName,
          adProfile.lastName,
          adProfile.fullName,
          deptId,
          adProfile.title,
          adProfile.email,
          adProfile.telephone,
          adProfile.username,
          randomPasswordHash,
          adProfile.dn
        );

      const createdId = Number(ins.lastInsertRowid);
      existing = { id: createdId, is_active: 1, role: 'STAFF' };
      logAudit({
        userId: createdId,
        action: 'AD_ACCOUNT_PROVISIONED',
        entityType: 'user',
        entityId: createdId,
        description: `Auto-provisioned verified AD staff account "${adProfile.username}" (${adProfile.email}).`,
        ipAddress: ip,
      });
    }

    clearIpRateLimit(ip);
    const session = createSession(existing.id, ip, req.headers['user-agent'] || '');
    setSessionCookie(req, res, session.token, existing.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
    checkpointDatabase(true);
    logAudit({
      userId: existing.id,
      action: 'AD_LOGIN_SUCCESS',
      entityType: 'user',
      entityId: existing.id,
      description: `User "${adProfile.username}" signed in seamlessly via Active Directory.`,
      ipAddress: ip,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: getUserPayload(existing.id),
    });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Active Directory sign-in failed.' });
  }
});

router.post('/logout', (req, res) => {
  const requestedPortal = detectRequestPortal(req);
  const tokens = extractAllSessionTokens(req, requestedPortal);
  let loggedAudit = false;
  for (const token of tokens) {
    const tokenHash = hashSessionToken(token);
    const sessionRow = db
      .prepare('SELECT s.user_id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? LIMIT 1')
      .get(tokenHash) as { user_id: number; username: string; role: 'ADMIN' | 'STAFF' } | undefined;
    if (sessionRow) {
      if (requestedPortal && sessionRow.role !== requestedPortal) {
        continue;
      }
      db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE token_hash = ? AND revoked_at IS NULL").run(tokenHash);
      if (!loggedAudit) {
        loggedAudit = true;
        logAudit({
          userId: sessionRow.user_id,
          action: 'LOGOUT',
          entityType: 'user',
          entityId: sessionRow.user_id,
          description: `User "${sessionRow.username}" signed out.`,
          ipAddress: getClientIp(req),
        });
      }
    } else {
      const signed = parseAndVerifySignedSessionToken(token);
      if (signed) {
        const userRow = db.prepare('SELECT id, username, role FROM users WHERE id = ? LIMIT 1').get(signed.uid) as
          | { id: number; username: string; role: 'ADMIN' | 'STAFF' }
          | undefined;
        if (userRow && (!requestedPortal || userRow.role === requestedPortal)) {
          db.prepare(`
            INSERT OR IGNORE INTO sessions (token_hash, user_id, ip_address, user_agent, expires_at, revoked_at)
            VALUES (?, ?, ?, ?, ?, datetime('now'))
          `).run(
            tokenHash,
            userRow.id,
            getClientIp(req),
            String(req.headers['user-agent'] || '').slice(0, 250),
            new Date(signed.exp).toISOString()
          );
          db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE token_hash = ? AND revoked_at IS NULL").run(tokenHash);
          if (!loggedAudit) {
            loggedAudit = true;
            logAudit({
              userId: userRow.id,
              action: 'LOGOUT',
              entityType: 'user',
              entityId: userRow.id,
              description: `User "${userRow.username}" signed out.`,
              ipAddress: getClientIp(req),
            });
          }
        }
      }
    }
  }
  if (tokens.length > 0) {
    checkpointDatabase(true);
  }
  clearSessionCookie(req, res, requestedPortal);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: 'Not authenticated.' });
    return;
  }
  res.json({ user: getUserPayload(req.user.id) });
});

router.post('/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'Current password and new password are required.' });
    return;
  }

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(String(currentPassword), row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }

  if (String(currentPassword) === String(newPassword)) {
    res.status(400).json({ error: 'New password must be different from your current password.' });
    return;
  }

  const pwErr = validatePasswordStrength(String(newPassword));
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }

  const newHash = hashPassword(String(newPassword));
  db.prepare(`
    UPDATE users
    SET password_hash = ?, must_change_password = 0, updated_at = datetime('now')
    WHERE id = ?
  `).run(newHash, req.user.id);
  checkpointDatabase(true);

  logAudit({
    userId: req.user.id,
    action: 'PASSWORD_CHANGED',
    entityType: 'user',
    entityId: req.user.id,
    description: `User "${req.user.username}" updated their password.`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, user: getUserPayload(req.user.id) });
});

router.put('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { full_name, email, telephone } = req.body || {};
  if (!full_name || !email || !telephone) {
    res.status(400).json({ error: 'Full name, email, and telephone are required.' });
    return;
  }
  const trimmedEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const duplicate = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(trimmedEmail, req.user.id);
  if (duplicate) {
    res.status(409).json({ error: 'Another account is already using this email address.' });
    return;
  }

  db.prepare(`
    UPDATE users SET full_name = ?, email = ?, telephone = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(String(full_name).trim(), trimmedEmail, String(telephone).trim(), req.user.id);

  logAudit({
    userId: req.user.id,
    action: 'PROFILE_UPDATED',
    entityType: 'user',
    entityId: req.user.id,
    description: `User "${req.user.username}" updated permitted profile contact details.`,
    ipAddress: getClientIp(req),
  });

  res.json({ user: getUserPayload(req.user.id) });
});

// ======================== WEBAUTHN BIOMETRIC AUTH ========================

router.get('/webauthn/credentials', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const creds = db.prepare(`
    SELECT id, credential_id, device_type, backed_up, transports, label, created_at, last_used_at
    FROM webauthn_credentials
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(req.user.id);
  res.json({ credentials: creds });
});

router.delete('/webauthn/credentials/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const credId = Number(req.params.id);
  const existing = db.prepare('SELECT id, user_id, label FROM webauthn_credentials WHERE id = ?').get(credId) as
    | { id: number; user_id: number; label: string }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Biometric passkey not found.' });
    return;
  }
  if (existing.user_id !== req.user.id && req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'You cannot revoke another user’s biometric passkey.' });
    return;
  }

  db.prepare('DELETE FROM webauthn_credentials WHERE id = ?').run(credId);
  logAudit({
    userId: req.user.id,
    action: 'BIOMETRIC_REVOKED',
    entityType: 'webauthn_credential',
    entityId: credId,
    description: `Biometric passkey "${existing.label}" removed for user ID ${existing.user_id}.`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

router.post('/webauthn/register-options', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { rpID, origin, rpName } = resolveRpAndOrigin(req);

  const existingCreds = db.prepare('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?').all(
    req.user.id
  ) as Array<{ credential_id: string; transports: string }>;

  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(String(req.user.id)),
    userName: req.user.username,
    userDisplayName: `${req.user.full_name} (${req.user.staff_number})`,
    attestationType: 'none',
    excludeCredentials: existingCreds.map((c) => ({
      id: c.credential_id,
      transports: JSON.parse(c.transports || '[]') as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'required',
    },
  });

  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  db.prepare("DELETE FROM auth_challenges WHERE expires_at <= datetime('now')").run();
  db.prepare(`
    INSERT INTO auth_challenges (challenge, user_id, type, rp_id, origin, expires_at)
    VALUES (?, ?, 'register', ?, ?, ?)
  `).run(options.challenge, req.user.id, rpID, origin, expiresAt);

  res.json({ options });
});

router.post('/webauthn/register-verify', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { response, label } = req.body as { response?: RegistrationResponseJSON; label?: string };
  if (!response) {
    res.status(400).json({ error: 'Biometric attestation response is required.' });
    return;
  }

  const challengeRow = db.prepare(`
    SELECT id, challenge, rp_id, origin, expires_at
    FROM auth_challenges
    WHERE user_id = ? AND type = 'register'
    ORDER BY id DESC
    LIMIT 1
  `).get(req.user.id) as
    | { id: number; challenge: string; rp_id: string; origin: string; expires_at: string }
    | undefined;

  if (!challengeRow || new Date(challengeRow.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Biometric enrollment challenge expired. Please try again.' });
    return;
  }

  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: challengeRow.origin,
      expectedRPID: challengeRow.rp_id,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Biometric verification failed.' });
      return;
    }

    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(challengeRow.id);

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const publicKeyBase64 = Buffer.from(credential.publicKey).toString('base64url');
    const transports = JSON.stringify(credential.transports || response.response?.transports || []);
    const cleanLabel = String(label || 'Device Biometric Passkey').trim().slice(0, 80) || 'Device Biometric Passkey';

    const insertRes = db.prepare(`
      INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter, device_type, backed_up, transports, label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user.id,
      credential.id,
      publicKeyBase64,
      credential.counter,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      transports,
      cleanLabel
    );

    logAudit({
      userId: req.user.id,
      action: 'BIOMETRIC_ENROLLED',
      entityType: 'webauthn_credential',
      entityId: Number(insertRes.lastInsertRowid),
      description: `User "${req.user.username}" enrolled biometric passkey "${cleanLabel}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      verified: true,
      user: getUserPayload(req.user.id),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Biometric registration verification failed.' });
  }
});

router.post('/webauthn/login-options', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 25, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
    return;
  }

  const { rpID, origin } = resolveRpAndOrigin(req);
  const rawUsername = req.body?.username ? String(req.body.username).trim().toLowerCase() : '';
  const requestedPortal = req.body?.portal === 'ADMIN' || req.body?.portal === 'STAFF' ? req.body.portal : null;

  let userId: number | null = null;
  let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> | undefined = undefined;

  if (rawUsername) {
    const user = db.prepare(`
      SELECT id, role, is_active FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1
    `).get(rawUsername, rawUsername) as { id: number; role: 'ADMIN' | 'STAFF'; is_active: number } | undefined;

    if (!user) {
      res.status(404).json({ error: 'No account found with that username or email.' });
      return;
    }
    if (user.is_active !== 1) {
      res.status(403).json({ error: 'Account is deactivated. Contact the IT Administrator.' });
      return;
    }
    if (requestedPortal === 'ADMIN' && user.role !== 'ADMIN') {
      res.status(403).json({ error: 'This portal is reserved for IT Administrators. Please use the Hospital Staff Portal.' });
      return;
    }

    userId = user.id;
    const creds = db.prepare('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?').all(user.id) as Array<{
      credential_id: string;
      transports: string;
    }>;

    if (creds.length === 0) {
      res.status(400).json({
        error: 'No biometric passkey is enrolled for this account yet. Sign in with your password first and enroll biometrics in Profile & Security.',
      });
      return;
    }

    allowCredentials = creds.map((c) => ({
      id: c.credential_id,
      transports: JSON.parse(c.transports || '[]') as AuthenticatorTransport[],
    }));
  } else {
    const totalBiometrics = (db.prepare('SELECT COUNT(*) as cnt FROM webauthn_credentials').get() as { cnt: number }).cnt;
    if (totalBiometrics === 0) {
      res.status(400).json({
        error: 'No biometric passkeys have been enrolled on this system yet. Sign in with password first to enroll your device.',
      });
      return;
    }
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials,
  });

  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  db.prepare("DELETE FROM auth_challenges WHERE expires_at <= datetime('now')").run();
  const chRes = db.prepare(`
    INSERT INTO auth_challenges (challenge, user_id, type, rp_id, origin, expires_at)
    VALUES (?, ?, 'authenticate', ?, ?, ?)
  `).run(options.challenge, userId, rpID, origin, expiresAt);

  res.json({ options, challengeId: Number(chRes.lastInsertRowid) });
});

router.post('/webauthn/login-verify', async (req, res) => {
  const ip = getClientIp(req);
  const { response, challengeId, portal } = req.body as {
    response?: AuthenticationResponseJSON;
    challengeId?: number;
    portal?: string;
  };
  const requestedPortal = portal === 'ADMIN' || portal === 'STAFF' ? portal : null;
  if (!response || !challengeId) {
    res.status(400).json({ error: 'Biometric assertion response and challenge reference are required.' });
    return;
  }

  const challengeRow = db.prepare(`
    SELECT id, challenge, user_id, rp_id, origin, expires_at
    FROM auth_challenges
    WHERE id = ? AND type = 'authenticate'
  `).get(Number(challengeId)) as
    | { id: number; challenge: string; user_id: number | null; rp_id: string; origin: string; expires_at: string }
    | undefined;

  if (!challengeRow || new Date(challengeRow.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Biometric sign-in challenge expired. Please try again.' });
    return;
  }

  const credRow = db.prepare(`
    SELECT wc.*, u.username, u.email, u.role, u.is_active, u.is_verified, u.locked_until
    FROM webauthn_credentials wc
    JOIN users u ON u.id = wc.user_id
    WHERE wc.credential_id = ?
  `).get(response.id) as
    | {
        id: number;
        user_id: number;
        credential_id: string;
        public_key: string;
        counter: number;
        transports: string;
        username: string;
        email: string;
        role: 'ADMIN' | 'STAFF';
        is_active: number;
        is_verified: number;
        locked_until: string | null;
      }
    | undefined;

  if (!credRow) {
    logAudit({
      userId: challengeRow.user_id,
      action: 'BIOMETRIC_LOGIN_FAILED',
      entityType: 'auth',
      description: 'Unrecognized biometric credential presented.',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Biometric credential not recognized for this system.' });
    return;
  }

  if (challengeRow.user_id !== null && challengeRow.user_id !== credRow.user_id) {
    res.status(403).json({ error: 'Biometric credential does not match the requested account.' });
    return;
  }

  if (credRow.is_active !== 1) {
    res.status(403).json({ error: 'Account has been deactivated. Contact the IT Administrator.' });
    return;
  }

  if (credRow.is_verified !== 1 && credRow.role !== 'ADMIN') {
    res.status(403).json({
      error: 'Account activation via email or OTP is required before accessing the dashboard.',
      requiresActivation: true,
      email: credRow.email,
    });
    return;
  }

  if (credRow.locked_until && new Date(credRow.locked_until).getTime() > Date.now()) {
    res.status(429).json({ error: 'Account is temporarily locked.' });
    return;
  }

  if (requestedPortal === 'ADMIN' && credRow.role !== 'ADMIN') {
    res.status(403).json({ error: 'This portal is reserved for IT Administrators. Please use the Hospital Staff Portal.' });
    return;
  }

  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: challengeRow.origin,
      expectedRPID: challengeRow.rp_id,
      requireUserVerification: true,
      credential: {
        id: credRow.credential_id,
        publicKey: new Uint8Array(Buffer.from(credRow.public_key, 'base64url')),
        counter: credRow.counter,
        transports: JSON.parse(credRow.transports || '[]') as AuthenticatorTransport[],
      },
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Biometric signature verification failed.' });
      return;
    }

    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(challengeRow.id);
    db.prepare(`
      UPDATE webauthn_credentials
      SET counter = ?, last_used_at = datetime('now')
      WHERE id = ?
    `).run(verification.authenticationInfo.newCounter, credRow.id);

    db.prepare(`
      UPDATE users
      SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?
    `).run(credRow.user_id);

    clearIpRateLimit(ip);
    const session = createSession(credRow.user_id, ip, req.headers['user-agent'] || '');
    setSessionCookie(req, res, session.token, credRow.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
    checkpointDatabase(true);

    logAudit({
      userId: credRow.user_id,
      action: 'BIOMETRIC_LOGIN_SUCCESS',
      entityType: 'user',
      entityId: credRow.user_id,
      description: `User "${credRow.username}" authenticated via WebAuthn biometric passkey.`,
      ipAddress: ip,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: getUserPayload(credRow.user_id),
    });
  } catch (err) {
    logAudit({
      userId: credRow.user_id,
      action: 'BIOMETRIC_LOGIN_FAILED',
      entityType: 'user',
      entityId: credRow.user_id,
      description: `Biometric authentication error for "${credRow.username}": ${err instanceof Error ? err.message : 'unknown'}.`,
      ipAddress: ip,
    });
    res.status(401).json({ error: err instanceof Error ? err.message : 'Biometric authentication failed.' });
  }
});

router.post('/webauthn/stepup-options', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { rpID, origin } = resolveRpAndOrigin(req);
  const creds = db.prepare('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?').all(req.user.id) as Array<{
    credential_id: string;
    transports: string;
  }>;

  if (creds.length === 0) {
    res.status(400).json({ error: 'No biometric passkey enrolled for this account.' });
    return;
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials: creds.map((c) => ({
      id: c.credential_id,
      transports: JSON.parse(c.transports || '[]') as AuthenticatorTransport[],
    })),
  });

  const expiresAt = new Date(Date.now() + 3 * 60_000).toISOString();
  const chRes = db.prepare(`
    INSERT INTO auth_challenges (challenge, user_id, type, rp_id, origin, expires_at)
    VALUES (?, ?, 'stepup', ?, ?, ?)
  `).run(options.challenge, req.user.id, rpID, origin, expiresAt);

  res.json({ options, challengeId: Number(chRes.lastInsertRowid) });
});

router.post('/webauthn/stepup-verify', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const { response, challengeId } = req.body as { response?: AuthenticationResponseJSON; challengeId?: number };
  if (!response || !challengeId) {
    res.status(400).json({ error: 'Biometric verification response is required.' });
    return;
  }

  const challengeRow = db.prepare(`
    SELECT id, challenge, rp_id, origin, expires_at
    FROM auth_challenges
    WHERE id = ? AND user_id = ? AND type = 'stepup'
  `).get(Number(challengeId), req.user.id) as
    | { id: number; challenge: string; rp_id: string; origin: string; expires_at: string }
    | undefined;

  if (!challengeRow || new Date(challengeRow.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Step-up verification challenge expired.' });
    return;
  }

  const credRow = db.prepare(`
    SELECT id, credential_id, public_key, counter, transports
    FROM webauthn_credentials
    WHERE credential_id = ? AND user_id = ?
  `).get(response.id, req.user.id) as
    | { id: number; credential_id: string; public_key: string; counter: number; transports: string }
    | undefined;

  if (!credRow) {
    res.status(403).json({ error: 'Biometric credential does not belong to the signed-in user.' });
    return;
  }

  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: challengeRow.origin,
      expectedRPID: challengeRow.rp_id,
      requireUserVerification: true,
      credential: {
        id: credRow.credential_id,
        publicKey: new Uint8Array(Buffer.from(credRow.public_key, 'base64url')),
        counter: credRow.counter,
        transports: JSON.parse(credRow.transports || '[]') as AuthenticatorTransport[],
      },
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Biometric step-up verification failed.' });
      return;
    }

    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(challengeRow.id);
    db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = datetime(\'now\') WHERE id = ?').run(
      verification.authenticationInfo.newCounter,
      credRow.id
    );

    const stepUpToken = issueStepUpToken(req.user.id);
    res.json({ verified: true, stepUpToken });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Biometric step-up verification failed.' });
  }
});

export default router;
