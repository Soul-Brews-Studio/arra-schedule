// On the real app (src/server.ts createApp, every middleware in place, the server's fetch chain around it): core's schedule
// extension and this plugin, loaded by arra's real plugin loader, answer alike. Every request runs on both sides in this order,
// against two databases seeded alike, so ids and rows grow the same way. Needs arra's checkout (ARRA_CORE, default ../arra-oracle-v3).
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, post, strip } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2027-03-01T08:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); });

type Req = [name: string, method: string, path: string, init?: RequestInit];
const J = { 'content-type': 'application/json' };
const S = '/api/schedule';
const create = (name: string, body: unknown, headers: Record<string, string> = {}): Req => [name, 'POST', S, post(body, headers)];
const patch = (name: string, id: string, body: unknown, headers: Record<string, string> = {}): Req => [name, 'PATCH', `${S}/${id}`, post(body, headers)];
const acme = { 'x-oracle-tenant': 'acme' };

const LIST: Req[] = [
  ['default window', 'GET', S], ['trailing slash', 'GET', `${S}/`], ['status all', 'GET', `${S}?status=all&from=2027-01-01&to=2099-12-31`],
  ['status done', 'GET', `${S}?status=done&from=2099-01-01&to=2099-01-01`], ['status cancelled', 'GET', `${S}?status=cancelled&from=2027-01-01&to=2027-12-31`],
  ['one date', 'GET', `${S}?date=2099-01-01&status=all`], ['date word', 'GET', `${S}?date=5%20Mar%202027`], ['date no year', 'GET', `${S}?date=6%20Mar&status=all`],
  ['date today', 'GET', `${S}?date=today&status=all`], ['date tomorrow', 'GET', `${S}?date=tomorrow&status=all`], ['date garbage', 'GET', `${S}?date=zzz&status=all`],
  ['from garbage', 'GET', `${S}?from=zzz&to=2099-01-01`], ['from slash', 'GET', `${S}?from=1/3&to=31/3&status=all`], ['thai month', 'GET', `${S}?date=5%20%E0%B8%A1%E0%B8%B5.%E0%B8%84.&status=all`],
  ['filter', 'GET', `${S}?filter=sync&from=2027-01-01&to=2027-12-31`], ['filter notes', 'GET', `${S}?filter=bring&status=all&from=2027-01-01&to=2027-12-31`],
  ['filter percent', 'GET', `${S}?filter=%25&from=2027-01-01&to=2027-12-31`], ['filter none', 'GET', `${S}?filter=nomatch&from=2027-01-01&to=2027-12-31`],
  ['limit 1', 'GET', `${S}?limit=1&from=2027-01-01&to=2027-12-31`], ['limit 500', 'GET', `${S}?limit=500&from=2027-01-01&to=2027-12-31`], ['limit 007', 'GET', `${S}?limit=007&from=2027-01-01&to=2027-12-31`],
  ['limit 0', 'GET', `${S}?limit=0`], ['limit abc', 'GET', `${S}?limit=abc`], ['limit 1.5', 'GET', `${S}?limit=1.5`], ['limit -1', 'GET', `${S}?limit=-1`], ['limit empty', 'GET', `${S}?limit=`],
  ['422 status zzz', 'GET', `${S}?status=zzz`], ['422 status empty', 'GET', `${S}?status=`], ['422 status twice', 'GET', `${S}?status=a&status=b`],
  ['422 with others', 'GET', `${S}?limit=5&status=zzz&extra=1&date=x`], ['unknown key', 'GET', `${S}?extra=1&from=2027-01-01&to=2027-12-31`],
  ['tenant acme', 'GET', `${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers: acme }], ['tenant other', 'GET', `${S}?status=all&from=2027-01-01&to=2099-12-31`, { headers: { 'x-oracle-tenant': 'nobody' } }],
  ['tenant x-tenant-id', 'GET', `${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers: { 'x-tenant-id': 'acme' } }], ['tenant x-org-id', 'GET', `${S}?status=all&from=2027-01-01&to=2027-12-31`, { headers: { 'x-org-id': 'acme' } }],
  ['400 tenant invalid', 'GET', S, { headers: { 'x-oracle-tenant': '!!bad' } }], ['400 tenant conflict', 'GET', S, { headers: { 'x-oracle-tenant': 'a', 'x-tenant-id': 'b' } }],
  ['422 before tenant 400', 'GET', `${S}?status=zzz`, { headers: { 'x-oracle-tenant': '!!bad' } }], ['limit 400 before tenant 400', 'GET', `${S}?limit=0`, { headers: { 'x-oracle-tenant': '!!bad' } }],
];
const CREATE: Req[] = [
  create('create full', { date: '5 Mar 2027', event: 'review', time: '11:00', notes: 'room 2', recurring: 'weekly' }), create('create minimal', { date: 'today', event: 'min' }),
  create('create tomorrow', { date: 'tomorrow', event: 'tmr', time: '' , notes: ''}), create('create thai month', { date: '28 ก.พ. 2028', event: 'นัดอ.เศรษฐ์' }),
  create('create iso', { date: '2027-12-24', event: 'xmas', time: 'TBD' }), create('create garbage date', { date: 'whenever', event: 'g' }), create('create extra key', { date: '2027-05-05', event: 'x', tenantId: 'acme', id: 77, status: 'done', zzz: 1 }),
  create('create edge, last day of the window', { date: '2027-03-15', event: 'edge in' }), create('create edge, one day past it', { date: '2027-03-16', event: 'edge out' }),
  create('create acme', { date: '2027-05-06', event: 'acme thing' }, acme), create('create bad tenant', { date: '2027-05-06', event: 'bad' }, { 'x-oracle-tenant': '!!bad' }),
  ['create form', 'POST', S, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'date=2027-06-01&event=form+post' }],
  ['create text/plain', 'POST', S, { headers: { 'content-type': 'text/plain' }, body: '{"date":"x","event":"e"}' }],
  ['422 no body', 'POST', S], ['422 null', 'POST', S, { headers: J, body: 'null' }], ['422 array', 'POST', S, { headers: J, body: '[]' }], ['422 number', 'POST', S, { headers: J, body: '5' }],
  create('422 empty', {}), create('422 date number', { date: 5, event: 'e' }), create('422 date empty', { date: '', event: 'e' }), create('422 event missing', { date: 'x' }),
  create('422 event empty', { date: 'x', event: '' }), create('422 event null', { date: 'x', event: null }), create('422 both empty', { date: '', event: '' }), create('422 time number', { date: 'x', event: 'e', time: 5 }),
  create('422 time null', { date: 'x', event: 'e', time: null }), create('422 notes number', { date: 'x', event: 'e', time: 5, notes: 7 }), create('422 recurring bad', { date: 'x', event: 'e', recurring: 'zzz' }),
  create('422 recurring number', { date: 'x', event: 'e', recurring: 5 }), create('422 recurring null', { date: 'x', event: 'e', recurring: null }), create('422 date object', { date: {}, event: 'e' }),
  create('422 date array', { date: [1, 2], event: 'e' }), create('422 date true', { date: true, event: 'e' }), create('422 extra then bad', { zzz: 1, event: 5, date: 'x' }),
  create('422 key order', { event: 5, date: 5 }), create('422 before tenant 400', { date: '' }, { 'x-oracle-tenant': '!!bad' }),
];
const PATCHES: Req[] = [
  patch('patch status', '1', { status: 'pending' }), patch('patch date', '3', { date: '7 Apr 2027' }), patch('patch many', '4', { event: 'retro 2', time: '17:00', notes: 'moved', recurring: 'monthly', status: 'done' }),
  patch('patch empty', '3', {}), patch('patch unknown keys', '5', { zzz: 1, status: 'pending' }), patch('patch time empty', '5', { time: '', notes: '' }), patch('patch date garbage', '5', { date: 'whenever' }),
  patch('patch as acme', '6', { notes: 'ok' }, acme), patch('patch other tenant row', '6', { notes: 'steal' }), patch('patch acme on default row', '3', { notes: 'steal' }, acme), patch('patch bad tenant', '3', { notes: 'x' }, { 'x-oracle-tenant': '!!bad' }),
  patch('400 id abc', 'abc', { status: 'done' }), patch('400 id 0', '0', {}), patch('400 id -1', '-1', {}), patch('400 id 1.5', '1.5', {}), patch('400 id md', 'md', {}), patch('404 id 99', '99', { status: 'done' }),
  patch('404 id 1e3', '1e3', {}), patch('400 id huge', '99999999999999999999', {}), patch('404 id 007', '007', {}),
  ['patch no body', 'PATCH', `${S}/3`], ['patch null body', 'PATCH', `${S}/3`, { headers: J, body: 'null' }], ['patch array', 'PATCH', `${S}/3`, { headers: J, body: '[]' }],
  ['patch number', 'PATCH', `${S}/3`, { headers: J, body: '5' }], ['patch text/plain', 'PATCH', `${S}/3`, { headers: { 'content-type': 'text/plain' }, body: 'abc' }],
  ['patch form', 'PATCH', `${S}/3`, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'status=done' }],
  patch('422 date empty', '3', { date: '' }), patch('422 event empty', '3', { event: '' }), patch('422 time number', '3', { time: 5 }), patch('422 notes number', '3', { notes: 5 }), patch('422 recurring', '3', { recurring: 'x' }),
  patch('422 status number', '3', { status: 5 }), patch('422 status all', '3', { status: 'all' }), patch('422 date+event', '3', { date: 5, event: 5 }), patch('422 time+date', '3', { time: 5, date: 5 }),
  patch('422 unknown+status', '3', { zzz: 1, status: 'q' }), patch('422 before id 400', 'abc', { status: 'q' }), patch('422 before tenant 400', '3', { status: 'q' }, { 'x-oracle-tenant': '!!bad' }),
];
const AFTER: Req[] = [
  ['default window again (the 14th day is in, the 15th is out)', 'GET', S],
  ['all rows', 'GET', `${S}?status=all&from=1999-01-01&to=2099-12-31&limit=200`], ['acme rows', 'GET', `${S}?status=all&from=1999-01-01&to=2099-12-31&limit=200`, { headers: acme }],
  ['md no tenant (file missing)', 'GET', `${S}/md`], ['md acme', 'GET', `${S}/md`, { headers: acme }], ['md tenant with no rows', 'GET', `${S}/md`, { headers: { 'x-oracle-tenant': 'nobody' } }],
  ['md default tenant', 'GET', `${S}/md`, { headers: { 'x-oracle-tenant': 'default' } }], ['md bad tenant', 'GET', `${S}/md`, { headers: { 'x-oracle-tenant': '!!bad' } }],
];
const WRONG: Req[] = [['DELETE one', 'DELETE', `${S}/1`], ['PUT collection', 'PUT', S], ['GET one', 'GET', `${S}/1`], ['POST md', 'POST', `${S}/md`], ['PATCH collection', 'PATCH', S], ['DELETE collection', 'DELETE', S]];

/** The server's fetch chain sends an unversioned /api/x to /api/v1/x with a 308 and serves the versioned path; a client follows it, so the cases ask for /api/v1/x. */
const v1 = (path: string) => path.replace(/^\/api\//, '/api/v1/');
async function both(path: string, init?: RequestInit) {
  const [a, b] = [await w.core.fetch(v1(path), init), await w.plugin.fetch(v1(path), init)];
  return { a, b, ta: strip(await a.clone().text()), tb: strip(await b.clone().text()) };
}
// GOLDEN=1 records what core answered, in order, to tests/golden/wire.json: tests/golden.test.ts replays it on the plugin alone, so the proof
// outlives core's routes (PHASE-B.md). A `write` step puts schedule.md in the data folder, as the test below does on both sides.
const golden: unknown[] = [];
const run = (reqs: Req[]) => { for (const [name, method, path, init] of reqs) test(`${name}: ${method} ${path}`, async () => {
  const { a, b, ta, tb } = await both(path, { ...init, method });
  expect([b.status, b.headers.get('content-type'), tb]).toEqual([a.status, a.headers.get('content-type'), ta]);
  golden.push({ name, method, path, headers: Object.fromEntries(new Headers(init?.headers as any)), body: init?.body ?? null, status: a.status, type: a.headers.get('content-type'), text: ta });
}); };
afterAll(() => { if (process.env.GOLDEN) writeFileSync(join(import.meta.dir, 'golden/wire.json'), `[\n${golden.map((g) => JSON.stringify(g)).join(',\n')}\n]\n`); });

describe.skipIf(!hasCore)('the real app, core against the plugin', () => {
  describe('list', () => run(LIST));
  describe('create', () => run(CREATE));
  describe('update', () => run(PATCHES));
  describe('after the writes', () => {
    test('the schedule.md file is served alike once it exists', async () => {
      const text = '# Schedule\n\n**Updated**: 2027-03-01\n\n| a | b |\n';
      for (const dir of [w.core.dir, w.plugin.dir]) { mkdirSync(join(dir, 'ψ/inbox'), { recursive: true }); writeFileSync(join(dir, 'ψ/inbox/schedule.md'), text); }
      golden.push({ step: 'write', file: 'ψ/inbox/schedule.md', text });
      const { a, b, ta, tb } = await both(`${S}/md`);
      expect([a.status, ta]).toEqual([200, text]);
      expect([b.status, b.headers.get('content-type'), tb]).toEqual([a.status, a.headers.get('content-type'), ta]);
    });
    run(AFTER);
  });
  describe('wrong method', () => {
    // The 405 is built by arra's own runtime-routes.ts for the plugin: the same status, error and request echo as core's, but its
    // `allowedMethods` also lists HEAD (and for /md the PATCH of /:id), and the content-type has `;charset=utf-8`. Host details, pinned here.
    for (const [name, method, path] of WRONG) test(`${name}: ${method} ${path}`, async () => {
      const { a, b } = await both(path, { method });
      const [x, y] = [JSON.parse(await a.text()), JSON.parse(await b.text())];
      expect([b.status, y.error, y.details.path, y.details.method]).toEqual([405, x.error, x.details.path, x.details.method]);
      for (const m of x.details.allowedMethods) expect(y.details.allowedMethods).toContain(m);
    });
  });
  describe('KNOWN GAP: a body that is not JSON', () => {
    // Elysia fails to parse it before any handler runs. Core's error middleware answers its envelope; a plugin route has no such
    // middleware (the same gap arra-federation pins), so the answer is the bare text. Status is the same.
    for (const [method, path] of [['POST', S], ['PATCH', `${S}/3`]]) test(`${method} ${path}`, async () => {
      const { a, b } = await both(path, { method, headers: J, body: '{bad' });
      expect(a.status).toBe(400);
      expect(JSON.parse(await a.text())).toMatchObject({ success: false, error: 'Bad Request', code: 400 });
      expect([b.status, await b.text()]).toEqual([400, 'Bad Request']);
    });
  });
  test('an unversioned path is redirected to /api/v1 alike, method and all', async () => {
    for (const [method, path] of [['GET', S], ['POST', S], ['PATCH', `${S}/3`], ['GET', `${S}/md`]]) {
      const [a, b] = [await w.core.fetch(path, { method, redirect: 'manual' }), await w.plugin.fetch(path, { method, redirect: 'manual' })];
      expect([b.status, b.headers.get('location')]).toEqual([a.status, a.headers.get('location')]);
      expect(a.status).toBe(308);
    }
  });
  test('both databases hold the same rows at the end', () => {
    const rows = (s: any) => s.prepare('SELECT * FROM schedule ORDER BY id').all();
    expect(rows(w.plugin.sqlite).length).toBeGreaterThan(14);
    expect(rows(w.plugin.sqlite)).toEqual(rows(w.core.sqlite));
  });
});
