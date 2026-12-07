const LEGACY_STORAGE_KEY = 'lubaga_it_session_token';

// Clean up any legacy localStorage token from prior versions so tokens are never persisted in Web Storage
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  }
} catch {
  // Ignore storage access errors in restricted contexts
}

let accessToken: string | null = null;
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

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { stepUpToken?: string } = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'LubagaITDesk');
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (options.stepUpToken) {
    headers.set('x-biometric-stepup', options.stepUpToken);
  }

  const res = await fetch(path, {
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
      parsed = { error: text };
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
  });
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const res = await fetch(path, {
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
    throw new Error(errText || 'Failed to download file.');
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
