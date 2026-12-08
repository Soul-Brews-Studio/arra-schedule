// Does arra's token check cover plugin routes? Measured on the real app (createApp, whole middleware chain, no port).
// Answer: NO. A plugin route is answered in an onRequest hook (src/plugins/runtime-routes.ts) before onBeforeHandle runs, so
// ARRA_API_TOKEN and ARRA_API_KEY never see it. The canary below proves it; the rest show that this plugin guards itself
// (sc-guard.ts) with core's 401 bodies on all three paths, for reads as well as writes. Needs arra's checkout.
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

  test('CANARY: a plugin route with no check of its own answers 200 without a token; core\'s own route answers 401', async () => {
    expect((await call(w.core.fetch, ROUTES[0])).status).toBe(401);
    const canary = await w.canary('/api/v1/schedule/canary');
    expect(canary.status).toBe(200);   // if this turns 401, arra now guards plugin routes (#3152): PHASE-B.md can drop sc-guard.ts
    expect(await canary.json()).toEqual({ reached: true });
  });

  test('the plugin answers 401 on all four routes without a token, with core\'s exact body', async () => {
    for (const route of ROUTES) {
      const [a, b] = [await call(w.core.fetch, route), await call(w.plugin.fetch, route)];
      expect([route.join(' '), b.status]).toEqual([route.join(' '), 401]);
      expect(await b.text()).toBe(await a.text());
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

  test('DIFFERENCE from core, on purpose: core validates the body before it checks the token, so it answers 422 to an unauthenticated bad body', async () => {
    expect((await call(w.core.fetch, ROUTES[1], {}, {})).status).toBe(422);
  });
});

describe.skipIf(!hasCore)('ARRA_API_KEY', () => {
  beforeAll(() => { process.env.ARRA_API_KEY = 'k-1'; });
  afterAll(() => { delete process.env.ARRA_API_KEY; });

  test('core refuses, the canary slips through, the plugin refuses with core\'s body (missing and invalid)', async () => {
    expect((await w.canary('/api/v1/schedule/canary')).status).toBe(200);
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
