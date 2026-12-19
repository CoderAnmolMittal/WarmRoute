// Tiny router shared by the Lambda handler and the local dev server.
import { ConflictError, NotFoundError, ValidationError } from './core.js';

const routes = [
  ['GET', /^\/api\/state$/, (svc) => svc.state()],
  ['POST', /^\/api\/bundles$/, (svc, _m, body) => svc.addBundle(body)],
  ['POST', /^\/api\/bundles\/([\w-]+)\/claim$/, (svc, [id], body) => svc.claim(id, body)],
  ['POST', /^\/api\/bundles\/([\w-]+)\/pickup$/, (svc, [id], body) => svc.pickup(id, body)],
  ['POST', /^\/api\/bundles\/([\w-]+)\/release$/, (svc, [id], body) => svc.release(id, body)],
  ['POST', /^\/api\/bundles\/([\w-]+)\/redirect$/, (svc, [id], body) => svc.redirect(id, body)],
  ['POST', /^\/api\/bundles\/([\w-]+)\/deliver$/, (svc, [id], body) => svc.deliver(id, body)],
  ['GET', /^\/api\/bundles\/([\w-]+)\/check$/, (svc, [id]) => svc.check(id)],
  ['PUT', /^\/api\/shelters\/([\w-]+)\/needs$/, (svc, [id], body) => svc.setNeeds(id, body)],
  ['POST', /^\/api\/shelters\/([\w-]+)\/understand$/, (svc, [id], body) => svc.understand(id, body)],
  ['POST', /^\/api\/call\/turn$/, (svc, _m, body) => svc.callTurn(body)],
  ['POST', /^\/api\/weather\/refresh$/, (svc) => svc.refreshWeather()],
  ['POST', /^\/api\/demo\/reset$/, (svc, _m, _b, opts) => {
    if (!opts.allowReset) throw new NotFoundError('Not found');
    return svc.reset();
  }],
];

export async function handle(svc, method, path, body, opts = {}) {
  try {
    for (const [m, re, fn] of routes) {
      const match = path.match(re);
      if (match && m === method) return { status: 200, body: await fn(svc, match.slice(1), body || {}, opts) };
    }
    return { status: 404, body: { error: 'Not found' } };
  } catch (e) {
    if (e instanceof ConflictError) return { status: 409, body: { error: e.message, code: e.code } };
    if (e instanceof NotFoundError) return { status: 404, body: { error: e.message } };
    if (e instanceof ValidationError) return { status: 400, body: { error: e.message } };
    console.error(e);
    return { status: 500, body: { error: 'Something went wrong' } };
  }
}
