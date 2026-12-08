// On the real app (src/server.ts createApp, every middleware in place, the server's fetch chain around it) the plugin, loaded by arra's real
// plugin loader, answers the 121 requests of tests/golden/wire.json exactly as core's own schedule routes did (status, content-type, body):
// that file is what core answered, recorded from core before its routes were removed (GOLDEN, see README). Needs arra's checkout
// (ARRA_CORE, default ../arra-oracle-v3). The same replay runs without arra in tests/golden.test.ts.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildWorld, type World } from './core-app.ts';
import { cleanEnv, hasCore, strip } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; setSystemTime(new Date('2027-03-01T08:00:00.000Z')); cleanEnv(); w = await buildWorld(); });
afterAll(() => { setSystemTime(); cleanEnv(); });

type Entry = { name: string; method: string; path: string; headers: Record<string, string>; body: string | null; status: number; type: string | null; text: string }
  | { step: 'write'; file: string; text: string };
const entries: Entry[] = JSON.parse(readFileSync(join(import.meta.dir, 'golden/wire.json'), 'utf8'));
const S = '/api/schedule';
const J = { 'content-type': 'application/json' };

/** The server's fetch chain sends an unversioned /api/x to /api/v1/x with a 308 and serves the versioned path; a client follows it, so the cases ask for /api/v1/x. */
const v1 = (path: string) => path.replace(/^\/api\//, '/api/v1/');
const noCharset = (type: string | null) => type?.replace(';charset=utf-8', '') ?? null;

describe.skipIf(!hasCore)('the real app, the plugin against what core answered', () => {
  // One test, because the requests are a sequence: each write changes what the next read sees.
  test('every one of the 121 recorded requests gets the recorded status, content-type and body', async () => {
    const wrong: unknown[] = [];
    let n = 0;
    for (const e of entries) {
      if ('step' in e) { mkdirSync(dirname(join(w.plugin.dir, e.file)), { recursive: true }); writeFileSync(join(w.plugin.dir, e.file), e.text); continue; }
      const res = await w.plugin.fetch(v1(e.path), { method: e.method, headers: e.headers, ...(e.body === null ? {} : { body: e.body }) });
      const got = [res.status, noCharset(res.headers.get('content-type')), strip(await res.text())];
      n += 1;
      if (JSON.stringify(got) !== JSON.stringify([e.status, noCharset(e.type), e.text])) wrong.push({ name: e.name, expected: [e.status, e.type, e.text.slice(0, 300)], got: got.map((g) => String(g).slice(0, 300)) });
    }
    expect(wrong).toEqual([]);
    expect(n).toBe(121);
  });

  test('the writes landed: the table holds more than the seed', () => {
    expect((w.plugin.sqlite.prepare('SELECT count(*) AS n FROM schedule').get() as { n: number }).n).toBeGreaterThan(14);
  });

  test('plugin answers carry the security and no-store headers core puts on its own (#3152)', async () => {
    for (const [method, path] of [['GET', S], ['GET', `${S}/md`], ['PATCH', `${S}/1`]] as const) {
      const res = await w.plugin.fetch(v1(path), { method, ...(method === 'GET' ? {} : { headers: J, body: '{}' }) });
      expect([path, res.headers.get('x-content-type-options'), res.headers.get('cache-control')]).toEqual([path, 'nosniff', 'no-cache, no-store, must-revalidate']);
    }
  });

  describe('wrong method', () => {
    // The 405 is built by arra's own runtime-routes.ts for the plugin; `allowedMethods` also lists HEAD (and for /md the PATCH of /:id).
    for (const [name, method, path] of [['DELETE one', 'DELETE', `${S}/1`], ['PUT collection', 'PUT', S], ['GET one', 'GET', `${S}/1`], ['POST md', 'POST', `${S}/md`], ['PATCH collection', 'PATCH', S], ['DELETE collection', 'DELETE', S]] as const) {
      test(`${name}: ${method} ${path}`, async () => {
        const res = await w.plugin.fetch(v1(path), { method });
        const body = JSON.parse(await res.text());
        expect([res.status, body.error, body.details.path, body.details.method]).toEqual([405, 'Method Not Allowed', v1(path), method]);
        expect(body.details.allowedMethods.length).toBeGreaterThan(0);
        expect(body.details.allowedMethods).not.toContain(method);
      });
    }
  });

  describe('KNOWN GAP: a body that is not JSON', () => {
    // Elysia fails to parse it before any handler runs. Core's own routes answered its error envelope ({ success:false, error:'Bad Request', code:400 });
    // a plugin route has no such middleware, so the answer is the bare text. Status is the same.
    for (const [method, path] of [['POST', S], ['PATCH', `${S}/3`]]) test(`${method} ${path}`, async () => {
      const res = await w.plugin.fetch(v1(path), { method, headers: J, body: '{bad' });
      expect([res.status, await res.text()]).toEqual([400, 'Bad Request']);
    });
  });

  test('an unversioned path is redirected to /api/v1, method and all (a 308, as for core routes)', async () => {
    for (const [method, path] of [['GET', S], ['POST', S], ['PATCH', `${S}/3`], ['GET', `${S}/md`]]) {
      const res = await w.plugin.fetch(path, { method, redirect: 'manual' });
      expect(res.status).toBe(308);
      expect(new URL(res.headers.get('location')!).pathname).toBe(v1(path));
    }
  });
});
