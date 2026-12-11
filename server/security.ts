import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { checkpointDatabase, db } from './db.ts';

export const ADMIN_SESSION_COOKIE_NAME = 'lubaga_it_admin_session';
export const STAFF_SESSION_COOKIE_NAME = 'lubaga_it_staff_session';
export const SESSION_COOKIE_NAME = 'lubaga_it_session';
export type PortalScope = 'ADMIN' | 'STAFF';
// Keep sessions active continuously until explicit logout (365-day persistent rolling window)
export const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const SESSION_RENEW_THRESHOLD_MS = SESSION_TTL_MS - 24 * 60 * 60 * 1000;

export interface AuthUser {
  id: number;
  staff_number: string;
  first_name: string;
  last_name: string;
  full_name: string;
  department_id: number;
  department_name: string;
  department_code: string;
  job_title: string;
  email: string;
  telephone: string;
  username: string;
  role: 'ADMIN' | 'STAFF';
  is_active: number;
  is_verified: number;
  auth_provider: string;
  must_change_password: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hexDigest] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexDigest, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const fwdProto = req.headers['x-forwarded-proto'];
  if (typeof fwdProto === 'string' && fwdProto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  const fwdScheme = req.headers['x-forwarded-scheme'];
  if (typeof fwdScheme === 'string' && fwdScheme.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  const fwdSsl = req.headers['x-forwarded-ssl'];
  if (typeof fwdSsl === 'string' && fwdSsl.trim().toLowerCase() === 'on') {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('https://')) {
    return true;
  }
  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.startsWith('https://')) {
    return true;
  }
  const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase() : '';
  const hostHeader = (fwdHost || req.headers.host || '').toLowerCase();
  const hostname = hostHeader.split(':')[0];
  if (
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.vercel.app') ||
    hostname.endsWith('.aistudio.google.com') ||
    hostname.endsWith('.googleusercontent.com')
  ) {
    return true;
  }
  return process.env.NODE_ENV === 'production' && hostname !== 'localhost' && hostname !== '127.0.0.1';
}

function isEmbeddedRequest(req: Request): boolean {
  const embeddedHdr = req.headers['x-app-embedded'];
  if (embeddedHdr === '1') return true;
  if (embeddedHdr === '0') return false;
  const fetchDest = typeof req.headers['sec-fetch-dest'] === 'string' ? req.headers['sec-fetch-dest'].toLowerCase() : '';
  const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
  return fetchDest === 'iframe' || fetchSite === 'cross-site';
}

export function getCookieNameForPortal(portal: PortalScope): string {
  return portal === 'ADMIN' ? ADMIN_SESSION_COOKIE_NAME : STAFF_SESSION_COOKIE_NAME;
}

export function detectRequestPortal(req: Request): PortalScope | null {
  const rawUrl = (req.originalUrl || req.url || '').split('?')[0].toLowerCase();
  if (rawUrl.startsWith('/api/admin')) return 'ADMIN';
  if (rawUrl.startsWith('/api/staff')) return 'STAFF';
  const hdr = typeof req.headers['x-app-portal'] === 'string' ? req.headers['x-app-portal'].trim().toUpperCase() : '';
  if (hdr === 'ADMIN') return 'ADMIN';
  if (hdr === 'STAFF') return 'STAFF';
  return null;
}

function readNamedCookies(req: Request, cookieName: string): string[] {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === cookieName) {
      const rawVal = part.slice(idx + 1).trim();
      let decoded = rawVal;
      try {
        decoded = rawVal ? decodeURIComponent(rawVal) : '';
      } catch {
        decoded = rawVal || '';
      }
      if (decoded && !seen.has(decoded)) {
        seen.add(decoded);
        results.push(decoded);
      }
    }
  }
  return results;
}

export function getSessionCookies(req: Request, portal?: PortalScope | null): string[] {
  const orderedNames =
    portal === 'ADMIN'
      ? [ADMIN_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME]
      : portal === 'STAFF'
        ? [STAFF_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME]
        : [STAFF_SESSION_COOKIE_NAME, ADMIN_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME];

  const results: string[] = [];
  const seen = new Set<string>();
  for (const name of orderedNames) {
    for (const val of readNamedCookies(req, name)) {
      if (!seen.has(val)) {
        seen.add(val);
        results.push(val);
      }
    }
  }
  return results;
}

export function getSessionCookie(req: Request, portal?: PortalScope | null): string | null {
  const cookies = getSessionCookies(req, portal);
  return cookies.length > 0 ? cookies[0] : null;
}

export function setSessionCookie(req: Request, res: Response, token: string, portal: PortalScope = 'STAFF'): void {
  const isHttps = isHttpsRequest(req);
  const embedded = isEmbeddedRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const expiresUtc = new Date(Date.now() + SESSION_TTL_MS).toUTCString();
  const cookieName = getCookieNameForPortal(portal);
  const attrs = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    `Expires=${expiresUtc}`,
    'HttpOnly',
  ];
  if (isHttps) {
    if (embedded) {
      attrs.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      // Top-level browser tab or installed PWA: standard first-party cookie never blocked by tracking prevention
      attrs.push('SameSite=Lax', 'Secure');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response, portal?: PortalScope | null): void {
  const isHttps = isHttpsRequest(req);
  const namesToClear =
    portal === 'ADMIN'
      ? [ADMIN_SESSION_COOKIE_NAME]
      : portal === 'STAFF'
        ? [STAFF_SESSION_COOKIE_NAME]
        : [ADMIN_SESSION_COOKIE_NAME, STAFF_SESSION_COOKIE_NAME, SESSION_COOKIE_NAME];

  for (const cookieName of namesToClear) {
    const baseAttrs = [
      `${cookieName}=`,
      'Path=/',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
    ];
    if (isHttps) {
      res.append('Set-Cookie', [...baseAttrs, 'SameSite=Lax', 'Secure'].join('; '));
      res.append('Set-Cookie', [...baseAttrs, 'SameSite=None', 'Secure', 'Partitioned'].join('; '));
      res.append('Set-Cookie', [...baseAttrs, 'SameSite=None', 'Secure'].join('; '));
    } else {
      res.append('Set-Cookie', [...baseAttrs, 'SameSite=Lax'].join('; '));
    }
  }
}

export function extractSessionToken(req: Request, portal?: PortalScope | null): { token: string | null; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, fromCookie: false };
    }
  }
  const cookieToken = getSessionCookie(req, portal);
  if (cookieToken) {
    return { token: cookieToken, fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

export function extractAllSessionTokens(req: Request, portal?: PortalScope | null): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && !seen.has(bearer)) {
      seen.add(bearer);
      tokens.push(bearer);
    }
  }
  if (portal) {
    for (const c of readNamedCookies(req, getCookieNameForPortal(portal))) {
      if (!seen.has(c)) {
        seen.add(c);
        tokens.push(c);
      }
    }
  } else {
    for (const c of getSessionCookies(req)) {
      if (!seen.has(c)) {
        seen.add(c);
        tokens.push(c);
      }
    }
  }
  return tokens;
}

function isTrustedCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'LubagaITDesk') {
    return true;
  }
  const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const expectedHost = (fwdHost || req.headers.host || '').toLowerCase();
  if (!expectedHost) return false;
  const expectedHostname = expectedHost.split(':')[0];
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : typeof req.headers.referer === 'string' ? req.headers.referer : '';
  if (!originHeader) return false;
  try {
    const parsed = new URL(originHeader);
    return parsed.host.toLowerCase() === expectedHost || parsed.hostname.toLowerCase() === expectedHostname;
  } catch {
    return false;
  }
}

let cachedSigningSecret: string | null = null;

function getSessionSigningSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  if (cachedSigningSecret) {
    return cachedSigningSecret;
  }
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'session_signing_secret' LIMIT 1")
    .get() as { value: string } | undefined;
  if (row && row.value) {
    cachedSigningSecret = row.value;
    return cachedSigningSecret;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('session_signing_secret', ?)").run(generated);
  const persisted = db
    .prepare("SELECT value FROM app_settings WHERE key = 'session_signing_secret' LIMIT 1")
    .get() as { value: string } | undefined;
  cachedSigningSecret = persisted?.value || generated;
  checkpointDatabase(true);
  return cachedSigningSecret;
}

function passwordVersion(passwordHash: string): string {
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);
}

interface SignedSessionPayload {
  jti: string;
  uid: number;
  iat: number;
  exp: number;
  pv: string;
}

function signSessionPayload(payload: SignedSessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const data = `v1.${encoded}`;
  const sig = crypto.createHmac('sha256', getSessionSigningSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function parseAndVerifySignedSessionToken(token: string): SignedSessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    return null;
  }
  const data = `${parts[0]}.${parts[1]}`;
  const providedSig = parts[2];
  const expectedSig = crypto.createHmac('sha256', getSessionSigningSecret()).update(data).digest('base64url');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as Partial<SignedSessionPayload>;
    if (
      typeof parsed.uid !== 'number' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.pv !== 'string' ||
      typeof parsed.jti !== 'string'
    ) {
      return null;
    }
    return parsed as SignedSessionPayload;
  } catch {
    return null;
  }
}

export function createSession(userId: number, ipAddress: string, userAgent: string): { token: string; expiresAt: string } {
  const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ? LIMIT 1').get(userId) as
    | { password_hash: string }
    | undefined;
  const nowMs = Date.now();
  const expMs = nowMs + SESSION_TTL_MS;
  const expiresAt = new Date(expMs).toISOString();

  const rawToken = userRow
    ? signSessionPayload({
        jti: crypto.randomBytes(16).toString('hex'),
        uid: userId,
        iat: nowMs,
        exp: expMs,
        pv: passwordVersion(userRow.password_hash),
      })
    : crypto.randomBytes(32).toString('base64url');

  const tokenHash = hashSessionToken(rawToken);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, ip_address, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, ipAddress, userAgent.slice(0, 250), expiresAt);
  checkpointDatabase(true);

  return { token: rawToken, expiresAt };
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim().length > 0) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function logAudit(params: {
  userId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  description: string;
  ipAddress?: string;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (user_id, action, entity_type, entity_id, description, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.action,
    params.entityType,
    params.entityId != null ? String(params.entityId) : '',
    params.description,
    params.ipAddress || ''
  );
}

const ipAttemptWindows = new Map<string, { count: number; resetAt: number }>();

export function checkIpRateLimit(ip: string, maxAttempts = 20, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  const entry = ipAttemptWindows.get(ip);
  if (!entry || entry.resetAt <= now) {
    ipAttemptWindows.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function clearIpRateLimit(ip: string): void {
  ipAttemptWindows.delete(ip);
}

type SessionQueryRow = AuthUser & { token_hash: string; expires_at: string; revoked_at: string | null };

function findSessionRow(tokenHash: string): SessionQueryRow | undefined {
  return db.prepare(`
    SELECT s.token_hash, s.expires_at, s.revoked_at,
           u.id, u.staff_number, u.first_name, u.last_name, u.full_name, u.department_id,
           COALESCE(d.name, 'Unassigned') AS department_name,
           COALESCE(d.code, 'N/A') AS department_code,
           u.job_title, u.email, u.telephone, u.username, u.role, u.is_active,
           u.is_verified, u.auth_provider, u.must_change_password
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE s.token_hash = ?
  `).get(tokenHash) as SessionQueryRow | undefined;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const requestedPortal = detectRequestPortal(req);
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() || null : null;
  const cookieTokens = getSessionCookies(req, requestedPortal);
  const fromCookie = !bearerToken && cookieTokens.length > 0;

  if (!bearerToken && cookieTokens.length === 0) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (fromCookie && !isTrustedCookieMutation(req)) {
    res.status(403).json({ error: 'Cross-site request validation failed.' });
    return;
  }

  const candidateTokens = bearerToken ? [bearerToken, ...cookieTokens.filter((c) => c !== bearerToken)] : cookieTokens;
  const nowMs = Date.now();

  let matchedToken: string | null = null;
  let matchedTokenHash: string | null = null;
  let matchedRow: SessionQueryRow | undefined;
  let sawExpired = false;

  for (const candidate of candidateTokens) {
    const candidateHash = hashSessionToken(candidate);
    let row = findSessionRow(candidateHash);
    if (row) {
      if (row.revoked_at !== null) {
        continue;
      }
      const expiresMs = new Date(row.expires_at).getTime();
      if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(candidateHash);
        sawExpired = true;
        continue;
      }
      // When a specific portal cookie was requested on /api/auth/me (without an explicit Bearer override),
      // skip legacy fallback tokens belonging to the opposite portal so portals stay cleanly isolated.
      if (requestedPortal && !bearerToken) {
        const portalCookieVals = readNamedCookies(req, getCookieNameForPortal(requestedPortal));
        if (!portalCookieVals.includes(candidate) && row.role !== requestedPortal) {
          continue;
        }
      }
      matchedToken = candidate;
      matchedTokenHash = candidateHash;
      matchedRow = row;
      break;
    }

    // Fallback: verify signed hybrid token if DB session row is missing (e.g. server restart / instance scale)
    const signedPayload = parseAndVerifySignedSessionToken(candidate);
    if (!signedPayload) {
      continue;
    }
    if (signedPayload.exp <= nowMs) {
      sawExpired = true;
      continue;
    }
    const userRow = db
      .prepare('SELECT id, password_hash, is_active, is_verified, role FROM users WHERE id = ? LIMIT 1')
      .get(signedPayload.uid) as
      | { id: number; password_hash: string; is_active: number; is_verified: number; role: 'ADMIN' | 'STAFF' }
      | undefined;
    if (!userRow || passwordVersion(userRow.password_hash) !== signedPayload.pv) {
      continue;
    }
    if (requestedPortal && !bearerToken) {
      const portalCookieVals = readNamedCookies(req, getCookieNameForPortal(requestedPortal));
      if (!portalCookieVals.includes(candidate) && userRow.role !== requestedPortal) {
        continue;
      }
    }

    // Re-hydrate the session row in SQLite so subsequent lookups and revocations work consistently
    db.prepare(`
      INSERT OR IGNORE INTO sessions (token_hash, user_id, ip_address, user_agent, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      candidateHash,
      userRow.id,
      getClientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 250),
      new Date(signedPayload.exp).toISOString()
    );
    row = findSessionRow(candidateHash);
    if (row && row.revoked_at === null) {
      matchedToken = candidate;
      matchedTokenHash = candidateHash;
      matchedRow = row;
      break;
    }
  }

  if (!matchedRow || !matchedToken || !matchedTokenHash) {
    if (cookieTokens.length > 0 && requestedPortal) {
      clearSessionCookie(req, res, requestedPortal);
    } else if (cookieTokens.length > 0 && sawExpired) {
      clearSessionCookie(req, res);
    }
    if (sawExpired) {
      res.status(401).json({ error: 'Session has expired. Please sign in again.', expired: true });
    } else {
      res.status(401).json({ error: 'Session expired or signed out. Please sign in again.' });
    }
    return;
  }

  if (matchedRow.is_active !== 1) {
    clearSessionCookie(req, res, matchedRow.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
    res.status(403).json({ error: 'Account has been deactivated. Contact the IT Administrator.' });
    return;
  }
  if (matchedRow.is_verified !== 1 && matchedRow.role !== 'ADMIN') {
    clearSessionCookie(req, res, 'STAFF');
    res.status(403).json({
      error: 'Account activation via email or OTP is required before accessing the dashboard.',
      requiresActivation: true,
    });
    return;
  }

  // Rolling 365-day renewal on activity, plus self-healing into portal-scoped cookie
  const expiresMs = new Date(matchedRow.expires_at).getTime();
  const sessionPortal: PortalScope = matchedRow.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
  const portalCookieTokens = readNamedCookies(req, getCookieNameForPortal(sessionPortal));
  const needsRenewal = expiresMs - nowMs < SESSION_RENEW_THRESHOLD_MS;
  const needsCookieSync = !portalCookieTokens.includes(matchedToken);

  if (needsRenewal) {
    const nextExpiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(nextExpiresAt, matchedTokenHash);
  }
  if (needsRenewal || needsCookieSync) {
    setSessionCookie(req, res, matchedToken, sessionPortal);
  }

  req.user = {
    id: matchedRow.id,
    staff_number: matchedRow.staff_number,
    first_name: matchedRow.first_name,
    last_name: matchedRow.last_name,
    full_name: matchedRow.full_name,
    department_id: matchedRow.department_id,
    department_name: matchedRow.department_name,
    department_code: matchedRow.department_code,
    job_title: matchedRow.job_title,
    email: matchedRow.email,
    telephone: matchedRow.telephone,
    username: matchedRow.username,
    role: matchedRow.role,
    is_active: matchedRow.is_active,
    is_verified: matchedRow.is_verified,
    auth_provider: matchedRow.auth_provider,
    must_change_password: matchedRow.must_change_password,
  };
  req.sessionTokenHash = matchedTokenHash;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Access denied. IT Administrator privileges are required.' });
    return;
  }
  next();
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  return null;
}

const stepUpTokens = new Map<string, { userId: number; expiresAt: number }>();

export function issueStepUpToken(userId: number): string {
  const token = crypto.randomBytes(24).toString('base64url');
  stepUpTokens.set(token, { userId, expiresAt: Date.now() + 5 * 60 * 1000 });
  return token;
}

export function verifyStepUpToken(token: string | undefined, userId: number): boolean {
  if (!token) return false;
  const entry = stepUpTokens.get(token);
  if (!entry) return false;
  if (entry.userId !== userId || entry.expiresAt <= Date.now()) {
    stepUpTokens.delete(token);
    return false;
  }
  stepUpTokens.delete(token);
  return true;
}
