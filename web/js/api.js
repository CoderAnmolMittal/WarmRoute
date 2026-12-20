// API client with session handling (Cognito tokens in AWS, local tokens in dev).
const KEY = 'wr-session';
let session = JSON.parse(localStorage.getItem(KEY) || 'null');
const listeners = new Set();

export const getSession = () => session;
export const onSessionChange = (fn) => listeners.add(fn);
export function setSession(tokens) {
  session = tokens ? { idToken: tokens.idToken, refreshToken: tokens.refreshToken || session?.refreshToken, exp: Date.now() + (tokens.expiresIn || 3600) * 1000 } : null;
  if (session) localStorage.setItem(KEY, JSON.stringify(session));
  else localStorage.removeItem(KEY);
  listeners.forEach((fn) => fn(session));
}

let refreshing = null;
async function refresh() {
  if (!session?.refreshToken) throw new Error('signed out');
  refreshing ||= raw('POST', '/api/auth/refresh', { refreshToken: session.refreshToken }, false)
    .then((t) => setSession(t))
    .finally(() => (refreshing = null));
  return refreshing;
}

async function raw(method, path, body, withAuth = true) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (withAuth && session?.idToken) headers.authorization = `Bearer ${session.idToken}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    Object.assign(err, { status: res.status, code: data.code });
    throw err;
  }
  return data;
}

export async function api(method, path, body) {
  if (session && session.exp - Date.now() < 60_000) await refresh().catch(() => setSession(null));
  try {
    return await raw(method, path, body);
  } catch (e) {
    if (e.status === 401 && session?.refreshToken) {
      try {
        await refresh();
        return await raw(method, path, body);
      } catch {
        setSession(null);
        location.hash = '#/signin';
      }
    }
    throw e;
  }
}
