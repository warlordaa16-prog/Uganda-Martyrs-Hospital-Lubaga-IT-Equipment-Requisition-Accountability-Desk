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
import express from 'express';
import { db, getSetting } from '../db.ts';
import { notifyAllAdmins } from '../mailer.ts';
import {
  type AuthenticatedRequest,
  checkIpRateLimit,
  clearIpRateLimit,
  createSession,
  getClientIp,
  hashPassword,
  issueStepUpToken,
  logAudit,
  requireAuth,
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

function getUserPayload(userId: number) {
  const user = db.prepare(`
    SELECT u.id, u.staff_number, u.full_name, u.department_id,
           d.name AS department_name, d.code AS department_code,
           u.job_title, u.email, u.telephone, u.username, u.role,
           u.is_active, u.must_change_password, u.last_login_at
    FROM users u
    JOIN departments d ON d.id = u.department_id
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
  res.json({
    initialized: row.cnt > 0,
    hasAdmin: adminRow.cnt > 0,
    hasStaff: staffRow.cnt > 0,
    totalUsers: row.cnt,
    departments,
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
          username, password_hash, role, is_active, must_change_password, last_login_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ADMIN', 1, 0, datetime('now'))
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

router.post('/register', (req, res) => {
  const ip = getClientIp(req);
  if (!checkIpRateLimit(ip, 15, 15 * 60 * 1000)) {
    res.status(429).json({ error: 'Too many registration attempts from this address. Please try again later.' });
    return;
  }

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

  if (!staff_number || !full_name || !department_id || !job_title || !email || !telephone || !username || !password) {
    res.status(400).json({ error: 'All registration fields are required.' });
    return;
  }

  const cleanStaffNo = String(staff_number).trim().toUpperCase();
  const cleanName = String(full_name).trim();
  const deptId = Number(department_id);
  const cleanTitle = String(job_title).trim();
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPhone = String(telephone).trim();
  const cleanUsername = String(username).trim().toLowerCase();

  if (!cleanUsername) {
    res.status(400).json({ error: 'Username is required.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid official email address.' });
    return;
  }
  const pwErr = validatePasswordStrength(String(password));
  if (pwErr) {
    res.status(400).json({ error: pwErr });
    return;
  }

  const deptExists = db.prepare('SELECT id FROM departments WHERE id = ? AND is_active = 1').get(deptId);
  if (!deptExists) {
    res.status(400).json({ error: 'Selected hospital department is invalid or inactive.' });
    return;
  }

  const duplicate = db.prepare(`
    SELECT id, username, email, staff_number FROM users
    WHERE LOWER(username) = ? OR LOWER(email) = ? OR UPPER(staff_number) = ?
    LIMIT 1
  `).get(cleanUsername, cleanEmail, cleanStaffNo) as
    | { id: number; username: string; email: string; staff_number: string }
    | undefined;

  if (duplicate) {
    if (duplicate.username === cleanUsername) {
      res.status(409).json({ error: 'That username is already taken. Please choose another.' });
      return;
    }
    if (duplicate.email === cleanEmail) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }
    res.status(409).json({ error: 'An account with this staff number already exists.' });
    return;
  }

  const passwordHash = hashPassword(String(password));
  const info = db.prepare(`
    INSERT INTO users (
      staff_number, full_name, department_id, job_title, email, telephone,
      username, password_hash, role, is_active, must_change_password
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'STAFF', 1, 0)
  `).run(
    cleanStaffNo,
    cleanName,
    deptId,
    cleanTitle,
    cleanEmail,
    cleanPhone,
    cleanUsername,
    passwordHash
  );

  const newUserId = Number(info.lastInsertRowid);
  logAudit({
    userId: newUserId,
    action: 'STAFF_SELF_REGISTERED',
    entityType: 'user',
    entityId: newUserId,
    description: `Hospital staff member "${cleanName}" (${cleanStaffNo}) registered account "${cleanUsername}".`,
    ipAddress: ip,
  });

  notifyAllAdmins({
    type: 'ACCOUNT_CREATED',
    title: 'New Staff Account Registered',
    message: `${cleanName} (${cleanStaffNo}) created a Staff Portal account.`,
    relatedEntityType: 'user',
    relatedEntityId: newUserId,
    sendEmail: false,
  });

  res.status(201).json({
    ok: true,
    user: getUserPayload(newUserId),
  });
});

router.post('/login', (req, res) => {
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
  const user = db.prepare(`
    SELECT id, username, password_hash, role, is_active, must_change_password,
           failed_login_attempts, locked_until
    FROM users
    WHERE LOWER(username) = ? OR LOWER(email) = ?
    LIMIT 1
  `).get(identifier, identifier) as
    | {
        id: number;
        username: string;
        password_hash: string;
        role: 'ADMIN' | 'STAFF';
        is_active: number;
        must_change_password: number;
        failed_login_attempts: number;
        locked_until: string | null;
      }
    | undefined;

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
  if (requestedPortal === 'STAFF' && user.role !== 'STAFF') {
    res.status(403).json({
      error: 'IT Administrator accounts must sign in through the IT Administrator Portal.',
    });
    return;
  }

  clearIpRateLimit(ip);
  db.prepare(`
    UPDATE users
    SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ?
  `).run(user.id);

  const session = createSession(user.id, ip, req.headers['user-agent'] || '');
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

router.post('/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare("UPDATE sessions SET revoked_at = datetime('now') WHERE token_hash = ?").run(req.sessionTokenHash);
  }
  if (req.user) {
    logAudit({
      userId: req.user.id,
      action: 'LOGOUT',
      entityType: 'user',
      entityId: req.user.id,
      description: `User "${req.user.username}" signed out.`,
      ipAddress: getClientIp(req),
    });
  }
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
    if (requestedPortal === 'STAFF' && user.role !== 'STAFF') {
      res.status(403).json({ error: 'IT Administrator accounts must sign in through the IT Administrator Portal.' });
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
    SELECT wc.*, u.username, u.role, u.is_active, u.locked_until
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
        role: 'ADMIN' | 'STAFF';
        is_active: number;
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

  if (credRow.locked_until && new Date(credRow.locked_until).getTime() > Date.now()) {
    res.status(429).json({ error: 'Account is temporarily locked.' });
    return;
  }

  if (requestedPortal === 'ADMIN' && credRow.role !== 'ADMIN') {
    res.status(403).json({ error: 'This portal is reserved for IT Administrators. Please use the Hospital Staff Portal.' });
    return;
  }
  if (requestedPortal === 'STAFF' && credRow.role !== 'STAFF') {
    res.status(403).json({ error: 'IT Administrator accounts must sign in through the IT Administrator Portal.' });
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
