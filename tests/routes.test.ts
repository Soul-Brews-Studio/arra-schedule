// The routes on their own, no arra needed: a database made from the plugin's adoption SQL. Ports tests/http/schedule/tenant-isolation.test.ts
// of core, then the places where the plugin differs from core on purpose.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { call, cleanEnv, matchPath, plainDb, post, tmpDir, useWorld } from './helpers.ts';

const dir = tmpDir('arra-schedule-routes-');
const sqlite = plainDb(join(dir, 'oracle.db'));
let release = () => {};
beforeAll(() => { cleanEnv(); release = useWorld(sqlite, dir); });
afterAll(() => { release(); cleanEnv(); });

const stamp = `${Date.now()}`;
const [A, B] = [`tenant-a-${stamp}`, `tenant-b-${stamp}`];
const as = (tenant: string) => ({ 'x-oracle-tenant': tenant });
const json = async (r: Response) => await r.json() as any;
const make = async (tenant: string, event: string, date = '2036-04-05') =>
  (await json(await call('POST', '/api/schedule', post({ date, event, time: '10:00', notes: tenant }, as(tenant))))).id as number;

describe('ported from core: tenant isolation', () => {
  test('create, list, update and markdown are isolated by tenant', async () => {
    const [idA, idB] = [await make(A, `A planning ${stamp}`), await make(B, `B planning ${stamp}`)];
    expect(sqlite.prepare('SELECT tenant_id FROM schedule WHERE id IN (?, ?) ORDER BY id').all(idA, idB)).toEqual([{ tenant_id: A }, { tenant_id: B }]);
    const [la, lb] = [await json(await call('GET', '/api/schedule?date=2036-04-05&status=all', { headers: as(A) })), await json(await call('GET', '/api/schedule?date=2036-04-05&status=all', { headers: as(B) }))];
    expect(la.events.map((e: any) => e.event)).toEqual([`A planning ${stamp}`]);
    expect(lb.events.map((e: any) => e.event)).toEqual([`B planning ${stamp}`]);
    expect((await call('PATCH', `/api/schedule/${idA}`, post({ status: 'done' }, as(B)))).status).toBe(404);
    expect((await call('PATCH', `/api/schedule/${idA}`, post({ status: 'done' }, as(A)))).status).toBe(200);
    const md = await (await call('GET', '/api/schedule/md', { headers: as(A) })).text();
    expect(md).toContain(`A planning ${stamp}`);
    expect(md).not.toContain(`B planning ${stamp}`);
  });

  test('invalid limits are 400, large limits are clamped', async () => {
    await make(B, 'limit one', '2036-05-06'); await make(B, 'limit two', '2036-05-07');
    const bad = await call('GET', '/api/schedule?status=all&limit=zero', { headers: as(B) });
    expect([bad.status, (await json(bad)).error]).toEqual([400, 'limit must be an integer between 1 and 200']);
    const q = 'status=all&from=2036-05-01&to=2036-05-31';
    expect((await json(await call('GET', `/api/schedule?${q}&limit=1`, { headers: as(B) }))).total).toBe(1);
    expect((await json(await call('GET', `/api/schedule?${q}&limit=999`, { headers: as(B) }))).events.length).toBeGreaterThanOrEqual(2);
  });

  test('update rejects bad ids and normalizes patched dates', async () => {
    const id = await make(A, `normalize ${stamp}`, '2036-04-08');
    const bad = await call('PATCH', '/api/schedule/not-a-number', post({ status: 'done' }, as(A)));
    expect([bad.status, await json(bad)]).toEqual([400, { success: false, error: 'Invalid schedule id' }]);
    expect((await call('PATCH', `/api/schedule/${id}`, post({ date: '5 Mar 2036' }, as(A)))).status).toBe(200);
    expect(sqlite.prepare('SELECT date, date_raw FROM schedule WHERE id = ?').get(id)).toEqual({ date: '2036-03-05', date_raw: '5 Mar 2036' });
  });
});

describe('the path parameter and the paths', () => {
  test('/api/schedule/:id matches a number, and `md` too (core answers PATCH md as id "md": 400)', async () => {
    expect(matchPath('/api/schedule/:id', '/api/schedule/7')).toEqual({ id: '7' });
    expect(matchPath('/api/schedule', '/api/schedule/7')).toBeNull();
    const r = await call('PATCH', '/api/schedule/md', post({ status: 'done' }));
    expect([r.status, await json(r)]).toEqual([400, { success: false, error: 'Invalid schedule id' }]);
  });
  test('without a tenant, reads are not narrowed and writes use "default"', async () => {
    const id = (await json(await call('POST', '/api/schedule', post({ date: '2036-06-01', event: 'no tenant' })))).id;
    expect(sqlite.prepare('SELECT tenant_id FROM schedule WHERE id = ?').get(id)).toEqual({ tenant_id: 'default' });
    const all = await json(await call('GET', '/api/schedule?status=all&from=2036-01-01&to=2036-12-31&limit=200'));
    expect(new Set(all.events.map((e: any) => e.event))).toContain('no tenant');
    expect(all.events.length).toBeGreaterThan(3);
  });
  test('the markdown file comes from the data folder the host names (not HOME) and is 404 with an empty body when it is missing', async () => {
    const none = await call('GET', '/api/schedule/md');
    expect([none.status, await none.text()]).toEqual([404, '']);
    mkdirSync(join(dir, 'ψ/inbox'), { recursive: true });
    writeFileSync(join(dir, 'ψ/inbox/schedule.md'), '# Schedule\n');
    expect(await (await call('GET', '/api/schedule/md')).text()).toBe('# Schedule\n');
  });
});

describe('DIFFERENCE from core, on purpose: PATCH changes only the six fields the schema names', () => {
  test('a body with id, tenantId, createdAt or dateRaw cannot rewrite those columns (core spreads the whole body into the UPDATE)', async () => {
    const id = await make(A, `keep me ${stamp}`, '2036-07-01');
    const before = sqlite.prepare('SELECT * FROM schedule WHERE id = ?').get(id) as any;
    const res = await call('PATCH', `/api/schedule/${id}`, post({ id: 9999, tenantId: B, tenant_id: B, createdAt: 1, created_at: 1, dateRaw: 'forged', event: 'renamed' }, as(A)));
    expect([res.status, await json(res)]).toEqual([200, { success: true, id }]);
    const after = sqlite.prepare('SELECT * FROM schedule WHERE id = ?').get(id) as any;
    expect(after).toMatchObject({ id, tenant_id: A, created_at: before.created_at, date_raw: before.date_raw, event: 'renamed' });
    expect(sqlite.prepare('SELECT count(*) AS n FROM schedule WHERE id = 9999').get()).toEqual({ n: 0 });
  });
});
