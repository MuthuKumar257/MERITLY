const RAW_API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

function resolveApiBase(): string {
  if (!RAW_API_URL) return '/api/v1';
  const clean = RAW_API_URL.replace(/\/+$/, '');
  return clean.endsWith('/api/v1') ? clean : `${clean}/api/v1`;
}

export const API_BASE = resolveApiBase();

const ACCESS_KEY = 'blanket_run_access_token';
const REFRESH_KEY = 'blanket_run_refresh_token';

export function getStoredTokens(): { accessToken: string | null; refreshToken: string | null } {
  return {
    accessToken: localStorage.getItem(ACCESS_KEY),
    refreshToken: localStorage.getItem(REFRESH_KEY),
  };
}

export function setStoredTokens(accessToken: string | null, refreshToken: string | null): void {
  if (accessToken) localStorage.setItem(ACCESS_KEY, accessToken);
  else localStorage.removeItem(ACCESS_KEY);

  if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken);
  else localStorage.removeItem(REFRESH_KEY);
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

let inFlightRefresh: Promise<string | null> | null = null;

async function tryRefreshAccessToken(): Promise<string | null> {
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return null;

  if (!inFlightRefresh) {
    inFlightRefresh = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        const payload = (await res.json().catch(() => null)) as
          | { success: true; data: { accessToken: string; refreshToken: string } }
          | { success: false }
          | null;
        if (!res.ok || !payload || !payload.success) {
          setStoredTokens(null, null);
          return null;
        }
        setStoredTokens(payload.data.accessToken, payload.data.refreshToken);
        return payload.data.accessToken;
      } catch {
        return null;
      } finally {
        inFlightRefresh = null;
      }
    })();
  }

  return inFlightRefresh;
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    skipAuthRefresh?: boolean;
  } = {},
): Promise<T> {
  const execute = async (token: string | null) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    };

    return fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  };

  let { accessToken } = getStoredTokens();
  let res = await execute(accessToken);

  if (
    res.status === 401 &&
    !options.skipAuthRefresh &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register') &&
    !path.startsWith('/auth/refresh')
  ) {
    const nextToken = await tryRefreshAccessToken();
    if (nextToken) {
      accessToken = nextToken;
      res = await execute(accessToken);
    }
  }

  const payload = (await res.json().catch(() => null)) as
    | { success: true; data: T }
    | { success: false; error: { code: string; message: string; details?: unknown } }
    | null;

  if (!res.ok || !payload || !payload.success) {
    const err = payload && !payload.success ? payload.error : null;
    const errCode = err?.code ?? 'API_ERROR';
    if (
      res.status === 401 &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/register')
    ) {
      setStoredTokens(null, null);
      window.dispatchEvent(new CustomEvent('meritly:auth-invalidated', { detail: { code: errCode } }));
    } else if (
      res.status === 403 &&
      (errCode === 'ACCOUNT_SUSPENDED' || errCode === 'ACCOUNT_REJECTED' || errCode === 'ACCOUNT_BLOCKED')
    ) {
      setStoredTokens(null, null);
      window.dispatchEvent(new CustomEvent('meritly:auth-invalidated', { detail: { code: errCode } }));
    }
    throw new ApiClientError(
      res.status,
      errCode,
      err?.message ?? `Request failed with status ${res.status}`,
      err?.details,
    );
  }

  return payload.data;
}
