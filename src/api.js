// Tiny router shared by the Lambda handler and the local dev server.
import { AuthError, ConflictError, NotFoundError, ValidationError } from './core.js';

const R = (method, path, fn) => [method, new RegExp(`^${path.replace(/:\w+/g, '([\\w-]+)')}$`), fn];
const routes = [
  R('GET', '/api/config', (s) => s.config()),
  R('GET', '/api/public', (s) => s.publicState()),
  R('POST', '/api/auth/signup', (s, _, b) => s.signUp(b)),
  R('POST', '/api/auth/signin', (s, _, b) => s.signIn(b)),
  R('POST', '/api/auth/refresh', (s, _, b) => s.refresh(b)),
  R('POST', '/api/auth/confirm', (s, _, b) => s.confirm(b)),
  R('POST', '/api/auth/forgot', (s, _, b) => s.forgotPassword(b)),
  R('POST', '/api/auth/reset', (s, _, b) => s.resetPassword(b)),
  R('GET', '/api/me', (s, _, __, t) => s.me(t)),
  R('POST', '/api/me/onboard', (s, _, b, t) => s.onboard(t, b)),
  R('PATCH', '/api/me', (s, _, b, t) => s.updateProfile(t, b)),
  R('GET', '/api/state', (s, _, __, t) => s.state(t)),
  R('POST', '/api/donations', (s, _, b, t) => s.donate(t, b)),
  R('POST', '/api/donations/:id/cancel', (s, [id], _, t) => s.cancelDonation(t, id)),
  R('POST', '/api/runs/:id/claim', (s, [id], b, t) => s.claim(t, id, b)),
  R('POST', '/api/runs/:id/pickup', (s, [id], b, t) => s.pickup(t, id, b)),
  R('POST', '/api/runs/:id/release', (s, [id], _, t) => s.release(t, id)),
  R('POST', '/api/runs/:id/redirect', (s, [id], b, t) => s.redirect(t, id, b)),
  R('POST', '/api/runs/:id/deliver', (s, [id], b, t) => s.deliver(t, id, b)),
  R('GET', '/api/runs/:id/check', (s, [id], _, t) => s.check(t, id)),
  R('POST', '/api/shelter/understand', (s, _, b, t) => s.understand(t, b)),
  R('PUT', '/api/shelter/needs', (s, _, b, t) => s.setNeeds(t, b)),
  R('POST', '/api/shelter/code', (s, _, __, t) => s.newDeliveryCode(t)),
  R('POST', '/api/shelter/receive/:id', (s, [id], _, t) => s.confirmReceipt(t, id)),
  R('POST', '/api/admin/shelters/:id/verify', (s, [id], b, t) => s.verifyShelter(t, id, b)),
  R('POST', '/api/call/turn', (s, _, b) => s.callTurn(b)),
  R('POST', '/api/weather/refresh', (s, _, __, t) => s.refreshWeatherAsAdmin(t)),
  R('POST', '/api/demo/reset', (s, _, __, t) => s.reset(t)),
];

export async function handle(svc, method, path, body, headers = {}) {
  const authz = headers.authorization || headers.Authorization || '';
  const token = authz.startsWith('Bearer ') ? authz.slice(7) : null;
  try {
    for (const [m, re, fn] of routes) {
      const match = path.match(re);
      if (match && m === method) return { status: 200, body: (await fn(svc, match.slice(1), body || {}, token)) ?? { ok: true } };
    }
    return { status: 404, body: { error: 'Not found' } };
  } catch (e) {
    if (e instanceof AuthError) return { status: e.status, body: { error: e.message, code: e.status === 401 ? 'AUTH' : 'FORBIDDEN' } };
    if (e instanceof ConflictError) return { status: 409, body: { error: e.message, code: e.code } };
    if (e instanceof NotFoundError) return { status: 404, body: { error: e.message } };
    if (e instanceof ValidationError) return { status: 400, body: { error: e.message } };
    console.error(e);
    return { status: 500, body: { error: 'Something went wrong. Please try again.' } };
  }
}
