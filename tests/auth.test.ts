// Does arra's token check cover plugin routes? Since #3152 yes: the runtime-routes mount runs core's ARRA_API_KEY and ARRA_API_TOKEN checks
// (src/plugins/route-guard.ts) before a plugin handler, so this plugin has no check of its own. Measured on the real app (createApp, whole
// middleware chain, no port): the canary (a plugin route that checks nothing) answers 401 like core's own route, and the four routes of this
// plugin answer 401 with the same body as the canary, for reads as well as writes. Needs arra's checkout.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { buildWorld, type Fetch, type World } from './core-app.ts';
import { cleanEnv, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; cleanEnv(); w = await buildWorld(); });
afterAll(() => { cleanEnv(); });

const v1 = (path: string) => path.replace(/^\/api\//, '/api/v1/');
type Route = [method: string, path: string];
const ROUTES: Route[] = [['GET', '/api/schedule'], ['POST', '/api/schedule'], ['PATCH', '/api/schedule/1'], ['GET', '/api/schedule/md']];
const call = (f: Fetch, [method, path]: Route, headers: Record<string, string> = {}, body: unknown = { date: '2027-01-01', event: 'x' }) =>
  f(v1(path), method === 'GET' ? { method, headers } : { method, ...post(body, headers) });

describe.skipIf(!hasCore)('ARRA_API_TOKEN', () => {
  beforeAll(() => { process.env.ARRA_API_TOKEN = 'secret'; });
  afterAll(() => { delete process.env.ARRA_API_TOKEN; });

  test('CANARY: a plugin route with no check of its own answers 401 without a token, like core\'s own route (arra guards plugin routes, #3152)', async () => {
    expect((await call(w.core.fetch, ROUTES[0])).status).toBe(401);
    const canary = await w.canary('/api/v1/schedule/canary');
    expect(canary.status).toBe(401);
    expect(await canary.json()).toEqual({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } });
  });

  test('the plugin answers 401 on all four routes without a token, with core\'s exact body and the security headers', async () => {
    for (const route of ROUTES) {
      const [a, b] = [await call(w.core.fetch, route), await call(w.plugin.fetch, route)];
      expect([route.join(' '), b.status]).toEqual([route.join(' '), 401]);
      expect(await b.text()).toBe(await a.text());
      expect([route.join(' '), b.headers.get('x-content-type-options'), b.headers.get('cache-control')]).toEqual([route.join(' '), 'nosniff', a.headers.get('cache-control')]);
    }
  });

  test('a wrong token, a malformed header and the right token', async () => {
    for (const authorization of ['Bearer wrong', 'Basic secret', 'Bearer', 'secret']) expect((await call(w.plugin.fetch, ROUTES[1], { authorization })).status).toBe(401);
    expect((await call(w.plugin.fetch, ROUTES[0], { authorization: 'Bearer secret' })).status).toBe(200);
    expect((await call(w.plugin.fetch, ROUTES[0], { authorization: 'Bearer   secret  ' })).status).toBe(200);
    expect((await call(w.plugin.fetch, ROUTES[3], { authorization: 'Bearer secret' })).status).toBe(404);   // the file is not there: past the guard
  });

  test('a refused POST and PATCH wrote nothing', async () => {
    const before = w.plugin.sqlite.prepare('SELECT * FROM schedule ORDER BY id').all();
    expect((await call(w.plugin.fetch, ROUTES[1], { authorization: 'Bearer nope' }, { date: '2027-01-01', event: 'refused-1' })).status).toBe(401);
    expect((await call(w.plugin.fetch, ROUTES[2], {}, { status: 'cancelled' })).status).toBe(401);
    expect(w.plugin.sqlite.prepare('SELECT * FROM schedule ORDER BY id').all()).toEqual(before);
  });

  test('an unauthenticated request with a bad body is 401: no validation detail leaks to a caller without the token', async () => {
    expect((await call(w.plugin.fetch, ROUTES[1], {}, {})).status).toBe(401);
  });

  test('a malformed tenant header is refused by the server\'s own fetch layer before any route, core\'s or the plugin\'s: 400 on both', async () => {
    const [a, b] = [await call(w.core.fetch, ROUTES[0], { 'x-oracle-tenant': '!!bad' }), await call(w.plugin.fetch, ROUTES[0], { 'x-oracle-tenant': '!!bad' })];
    expect([a.status, b.status]).toEqual([400, 400]);
  });

  test('DIFFERENCE from core, on purpose: core validates the body before it checks the token, so it answers 422 to an unauthenticated bad body; the plugin route is guarded first', async () => {
    expect((await call(w.core.fetch, ROUTES[1], {}, {})).status).toBe(422);
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('core refuses, the canary refuses, the plugin refuses with core\'s body (missing and invalid)', async () => {
    expect((await w.canary('/api/v1/schedule/canary')).status).toBe(401);
    for (const route of ROUTES) for (const headers of [{}, { authorization: 'Bearer wrong' }] as Array<Record<string, string>>) {
      const [a, b] = [await call(w.core.fetch, route, headers), await call(w.plugin.fetch, route, headers)];
      expect([route.join(' '), a.status, b.status]).toEqual([route.join(' '), 401, 401]);
      expect(await b.text()).toBe(await a.text());
    }
    expect((await call(w.plugin.fetch, ROUTES[0], { authorization: 'Bearer k-1' })).status).toBe(200);
  });

  test('with both set a request needs both: the key alone is not enough', async () => {
    process.env.ARRA_API_TOKEN = 'secret';
    try {
      expect((await call(w.plugin.fetch, ROUTES[0], { authorization: 'Bearer k-1' })).status).toBe(401);
      expect((await call(w.core.fetch, ROUTES[0], { authorization: 'Bearer k-1' })).status).toBe(401);
    } finally { delete process.env.ARRA_API_TOKEN; }
  });
});
