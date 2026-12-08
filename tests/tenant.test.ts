// Tenant by API key and by token, on the real app, core against the plugin: the server's fetch layer resolves the tenant for both, and the
// plugin also reads it from the same headers itself (sc-tenant.ts), so a key that names a tenant scopes a write and a read alike.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2027-03-01T08:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); });

const S = '/api/v1/schedule';
const strip = (t: string) => t.replace(/"correlationId":"[^"]*"/g, '"correlationId":"-"');
async function both(path: string, init?: RequestInit) {
  const [a, b] = [await w.core.fetch(path, init), await w.plugin.fetch(path, init)];
  return { a, b, ta: strip(await a.text()), tb: strip(await b.text()) };
}

describe.skipIf(!hasCore)('ORACLE_TENANT_API_KEYS', () => {
  beforeAll(() => { process.env.ORACLE_TENANT_API_KEYS = 'acme=key-acme,globex=key-globex'; });
  afterAll(() => { delete process.env.ORACLE_TENANT_API_KEYS; });

  test('a key picks the tenant: list, create and md answer alike, and the rows land under that tenant', async () => {
    const rows = (t: string) => `from=2027-01-01&to=2099-12-31&status=all&limit=200&t=${t}`;
    const cases: Array<[string, string, RequestInit]> = [
      ['list as acme', `${S}?${rows('a')}`, { headers: { 'x-api-key': 'key-acme' } }],
      ['list as globex (no rows yet)', `${S}?${rows('g')}`, { headers: { 'x-api-key': 'key-globex' } }],
      ['create as globex', S, { method: 'POST', ...post({ date: '2027-08-08', event: 'globex only' }, { 'x-api-key': 'key-globex' }) }],
      ['create with a bearer key', S, { method: 'POST', ...post({ date: '2027-08-09', event: 'bearer globex' }, { authorization: 'Bearer key-globex' }) }],
      ['list as globex', `${S}?${rows('g2')}`, { headers: { 'x-api-key': 'key-globex' } }],
      ['md as globex', `${S}/md`, { headers: { 'x-api-key': 'key-globex' } }],
      ['key and header agree', `${S}?${rows('x')}`, { headers: { 'x-api-key': 'key-acme', 'x-oracle-tenant': 'acme' } }],
      ['key and header disagree', `${S}?${rows('y')}`, { headers: { 'x-api-key': 'key-acme', 'x-oracle-tenant': 'globex' } }],
      ['an unknown key is no tenant', `${S}?${rows('z')}`, { headers: { 'x-api-key': 'nope' } }],
    ];
    for (const [name, path, init] of cases) {
      const { a, b, ta, tb } = await both(path, init);
      expect([name, b.status, tb]).toEqual([name, a.status, ta]);
    }
    expect(w.plugin.sqlite.prepare(`SELECT event FROM schedule WHERE tenant_id = 'globex' ORDER BY id`).all()).toEqual([{ event: 'globex only' }, { event: 'bearer globex' }]);
  });
});

describe.skipIf(!hasCore)('ORACLE_TENANT_TOKENS', () => {
  beforeAll(() => { process.env.ORACLE_TENANT_TOKENS = 'acme=tok-acme'; });
  afterAll(() => { delete process.env.ORACLE_TENANT_TOKENS; });

  test('a tenant that has a token needs it: missing and wrong are refused the same, the right one passes the same', async () => {
    for (const [name, token] of [['no token', undefined], ['wrong token', 'nope'], ['right token', 'tok-acme']] as const) {
      const headers: Record<string, string> = { 'x-oracle-tenant': 'acme', ...(token ? { 'x-oracle-tenant-token': token } : {}) };
      const { a, b, ta, tb } = await both(`${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers });
      expect([name, b.status, tb]).toEqual([name, a.status, ta]);
    }
    const ok = await w.plugin.fetch(`${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers: { 'x-oracle-tenant': 'acme', 'x-oracle-tenant-token': 'tok-acme' } });
    expect(ok.status).toBe(200);
    expect((await w.plugin.fetch(S, { headers: { 'x-oracle-tenant': 'acme' } })).status).toBe(400);
  });
});
