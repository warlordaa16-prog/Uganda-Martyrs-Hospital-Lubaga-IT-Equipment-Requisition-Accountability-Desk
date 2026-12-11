const LEGACY_STORAGE_KEY = 'lubaga_it_session_token';

// Clean up any legacy localStorage token from prior versions so tokens are never persisted in Web Storage
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  }
} catch {
  // Ignore storage access errors in restricted contexts
}

export type PortalScope = 'ADMIN' | 'STAFF';

let accessToken: string | null = null;
let activePortal: PortalScope | null = null;
type UnauthorizedListener = (message: string) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

const PUBLIC_AUTH_PATHS = new Set([
  '/api/auth/setup-status',
  '/api/auth/setup-admin',
  '/api/auth/register',
  '/api/auth/verify-activation',
  '/api/auth/resend-activation',
  '/api/auth/login',
  '/api/auth/ad-login',
  '/api/auth/webauthn/login-options',
  '/api/auth/webauthn/login-verify',
  '/api/auth/logout',
  '/api/auth/me',
]);

export function onUnauthorizedSession(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function setActivePortal(portal: PortalScope | null): void {
  activePortal = portal;
}

export function getActivePortal(): PortalScope | null {
  return activePortal;
}

function resolveEffectivePortal(): PortalScope | null {
  if (activePortal) return activePortal;
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/admin')) return 'ADMIN';
  const rawHash = window.location.hash.replace(/^#/, '');
  const hashPortal = (new URLSearchParams(rawHash).get('portal') || '').toUpperCase();
  if (hashPortal === 'ADMIN' || hashPortal === 'STAFF') return hashPortal;
  const queryPortal = (new URLSearchParams(window.location.search).get('portal') || '').toUpperCase();
  if (queryPortal === 'ADMIN' || queryPortal === 'STAFF') return queryPortal;
  return null;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (!token) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const NETWORK_ERROR_MESSAGE =
  'Unable to reach the hospital server right now. Please check your connection and retry.';
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [300, 600];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(path: string, init: RequestInit): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD';
  const maxAttempts = canRetry ? RETRY_DELAYS_MS.length + 1 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(path, init);
      if (canRetry && RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts - 1) {
        await delay(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      return res;
    } catch {
      if (canRetry && attempt < maxAttempts - 1) {
        await delay(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
    }
  }

  throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
}

function isEmbeddedFrame(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { stepUpToken?: string } = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'LubagaITDesk');
  headers.set('X-App-Embedded', isEmbeddedFrame() ? '1' : '0');
  if (!headers.has('X-App-Portal')) {
    const portal = resolveEffectivePortal();
    if (portal) {
      headers.set('X-App-Portal', portal);
    }
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (options.stepUpToken) {
    headers.set('x-biometric-stepup', options.stepUpToken);
  }

  const res = await fetchWithRetry(path, {
    ...options,
    credentials: 'include',
    headers,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      const trimmed = text.trim().toLowerCase();
      if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
        parsed = {
          error:
            res.status >= 500
              ? `Server temporarily unavailable (${res.status}). Please retry.`
              : `Unexpected server response (${res.status}).`,
        };
      } else {
        parsed = { error: text };
      }
    }
  }

  if (!res.ok) {
    const errMsg = typeof parsed.error === 'string' ? parsed.error : `Request failed (${res.status})`;
    const cleanPath = path.split('?')[0];
    if (res.status === 401 && !PUBLIC_AUTH_PATHS.has(cleanPath)) {
      setAccessToken(null);
      for (const listener of unauthorizedListeners) {
        listener(errMsg);
      }
    }
    throw new ApiError(errMsg, res.status, parsed);
  }

  return parsed as T;
}

export async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const headers = new Headers({
    'X-Requested-With': 'LubagaITDesk',
    'X-App-Embedded': isEmbeddedFrame() ? '1' : '0',
  });
  const portal = resolveEffectivePortal();
  if (portal) {
    headers.set('X-App-Portal', portal);
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const res = await fetchWithRetry(path, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 401) {
      setAccessToken(null);
      for (const listener of unauthorizedListeners) {
        listener('Session expired or signed out. Please sign in again.');
      }
    }
    let message = errText || `Failed to download file (${res.status}).`;
    try {
      const parsed = JSON.parse(errText) as Record<string, unknown>;
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      const trimmed = errText.trim().toLowerCase();
      if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
        message = NETWORK_ERROR_MESSAGE;
      }
    }
    throw new ApiError(message, res.status);
  }

  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match ? match[1] : fallbackFilename;

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
