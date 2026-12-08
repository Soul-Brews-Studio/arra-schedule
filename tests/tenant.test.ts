// Tenant by API key and by token, on the real app: the server's fetch layer (src/middleware/tenant.ts) resolves the tenant and the plugin
// reads it from ctx.host.tenant, so a key that names a tenant scopes a write and a read alike, and a tenant that has a token needs it.
// The answers below are the ones core's own routes gave for the same requests (compared one by one before core's routes were removed).
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, post } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2027-03-01T08:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); });

const S = '/api/v1/schedule';
const ALL = 'from=2027-01-01&to=2099-12-31&status=all&limit=200';

describe.skipIf(!hasCore)('ORACLE_TENANT_API_KEYS', () => {
  beforeAll(() => { process.env.ORACLE_TENANT_API_KEYS = 'acme=key-acme,globex=key-globex'; });
  afterAll(() => { delete process.env.ORACLE_TENANT_API_KEYS; });

  test('a key picks the tenant: list, create and md see and write that tenant\'s rows only', async () => {
    const acme = await (await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-acme' } })).json() as any;
    expect(acme.events.map((e: any) => e.event).sort()).toEqual(['acme offsite', 'planning']);
    expect(Object.values(acme.byDate).flat().every((e: any) => e.tenantId === 'acme')).toBe(true);
    expect((await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-globex' } })).status).toBe(200);
    expect((await (await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-globex' } })).json() as any).total).toBe(0);
    for (const [event, headers] of [['globex only', { 'x-api-key': 'key-globex' }], ['bearer globex', { authorization: 'Bearer key-globex' }]] as const) {
      const made = await w.plugin.fetch(S, { method: 'POST', ...post({ date: '2027-08-08', event }, headers) });
      expect([event, made.status]).toEqual([event, 200]);
    }
    expect(w.plugin.sqlite.prepare(`SELECT event FROM schedule WHERE tenant_id = 'globex' ORDER BY id`).all()).toEqual([{ event: 'globex only' }, { event: 'bearer globex' }]);
    const own = await (await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-globex' } })).json() as any;
    expect(own.events.map((e: any) => e.event)).toEqual(['globex only', 'bearer globex']);
    const md = await (await w.plugin.fetch(`${S}/md`, { headers: { 'x-api-key': 'key-globex' } })).text();
    expect(md).toContain('**Tenant**: globex');
    expect(md).toContain('globex only');
    expect(md).not.toContain('acme offsite');
  });

  test('the key and a header that agree pass; that disagree are refused by the fetch layer; an unknown key is no tenant', async () => {
    expect((await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-acme', 'x-oracle-tenant': 'acme' } })).status).toBe(200);
    const clash = await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'key-acme', 'x-oracle-tenant': 'globex' } });
    expect([clash.status, await clash.json()]).toEqual([400, { success: false, error: 'conflicting tenant credentials' }]);
    const none = await (await w.plugin.fetch(`${S}?${ALL}`, { headers: { 'x-api-key': 'nope' } })).json() as any;
    expect(none.total).toBeGreaterThan(4);   // no tenant: reads are not narrowed
  });
});

describe.skipIf(!hasCore)('ORACLE_TENANT_TOKENS', () => {
  beforeAll(() => { process.env.ORACLE_TENANT_TOKENS = 'acme=tok-acme'; });
  afterAll(() => { delete process.env.ORACLE_TENANT_TOKENS; });

  test('a tenant that has a token needs it: missing and wrong are refused, the right one passes', async () => {
    const ask = (token?: string) => w.plugin.fetch(`${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers: { 'x-oracle-tenant': 'acme', ...(token ? { 'x-oracle-tenant-token': token } : {}) } });
    const [none, wrong, right] = [await ask(), await ask('nope'), await ask('tok-acme')];
    expect([none.status, await none.json()]).toEqual([400, { success: false, error: 'tenant token required' }]);
    expect([wrong.status, await wrong.json()]).toEqual([400, { success: false, error: 'invalid tenant token' }]);
    expect(right.status).toBe(200);
    expect((await w.plugin.fetch(S, { headers: { 'x-oracle-tenant': 'acme' } })).status).toBe(400);
  });
});
