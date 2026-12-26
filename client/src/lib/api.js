const TOKEN_KEY = 'kb:token';

export const storage = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full or blocked: the app works without it */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* as above */ }
  },
};

export const getToken = () => storage.get(TOKEN_KEY);
export const setToken = (token) => (token ? storage.set(TOKEN_KEY, token) : storage.remove(TOKEN_KEY));

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || 'Something went wrong. Try again.');
    this.status = status;
    this.code = body?.error?.code || 'UNKNOWN';
    this.details = body?.error || {};
  }
}

export async function api(path, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const token = getToken();
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': body instanceof Blob ? body.type : 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body && !(body instanceof Blob) ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError(0, { error: { code: 'OFFLINE', message: "Can't reach Krikbuzz. Check your connection and try again." } });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
