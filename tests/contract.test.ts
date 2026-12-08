// What arra's real loader and catalog make of this plugin, and what happens when it cannot run: every route stays closed.
// Core's loader, on the real app, with core's own schedule extension switched off (ORACLE_DISABLE_EXTENSION=schedule).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildWorld, installCopy, type World } from './core-app.ts';
import { CORE, cleanEnv, coreDb, hasCore, manifest, root, seed } from './helpers.ts';

let w: World;
beforeAll(async () => { if (!hasCore) return; cleanEnv(); w = await buildWorld(); });
afterAll(cleanEnv);

type Route = [method: string, path: string];
const FOUR: Route[] = [['GET', '/api/v1/schedule'], ['POST', '/api/v1/schedule'], ['PATCH', '/api/v1/schedule/1'], ['GET', '/api/v1/schedule/md']];
const ask = (f: (p: string, i?: RequestInit) => Promise<Response>, [method, path]: Route) =>
  f(path, { method, headers: { 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify({ date: '2027-01-01', event: 'x' }) }) });

describe.skipIf(!hasCore)('the plugin on the real loader', () => {
  test('it is loaded and ok, and serves the four routes that core\'s extension served', async () => {
    expect(w.runtime.pluginStatuses()).toEqual([{ name: 'schedule', status: 'ok' }]);
    // the md route answers 404 with an empty body when schedule.md does not exist: that is its own answer, not a missing route
    for (const [route, status] of [[FOUR[0], 200], [FOUR[1], 200], [FOUR[2], 200], [FOUR[3], 404]] as const) {
      const res = await ask(w.plugin.fetch, route);
      expect([route.join(' '), res.status]).toEqual([route.join(' '), status]);
    }
  });

  test('core\'s extension is really off on that side: with no plugin installed the same four paths are 404', async () => {
    const none = await w.make([], true);
    for (const route of FOUR) expect([route.join(' '), (await ask(none.fetch, route)).status]).toEqual([route.join(' '), 404]);
  });

  test('plugin.json that does not parse: the plugin is skipped, 404', async () => {
    const dir = join(w.tmp, 'bad-json'); installCopy(dir, 'schedule', { 'plugin.json': '{ not json' });
    const app = await w.make([dir], true);
    expect(app.runtime.pluginCount).toBe(0);
    for (const route of FOUR) expect((await ask(app.fetch, route)).status).toBe(404);
  });

  test('index.ts that does not compile, or lacks the handler: 500 { ok:false }, never an answer', async () => {
    for (const [name, text] of [['syntax', 'export const collection = ('], ['missing', 'export const other = 1;']] as const) {
      const dir = join(w.tmp, `bad-${name}`); installCopy(dir, 'schedule', { 'index.ts': text });
      const app = await w.make([dir], true);
      for (const route of FOUR) {
        const res = await ask(app.fetch, route);
        expect([name, route.join(' '), res.status]).toEqual([name, route.join(' '), 500]);
        expect(await res.json()).toMatchObject({ ok: false });
      }
    }
  });

  test('a database that lost the table: the plugin is degraded, all four routes and both tools answer 503 "plugin db not migrated", nothing is created', async () => {
    const sqlite = coreDb(join(w.tmp, 'degraded.db')); seed(sqlite); sqlite.run('DROP TABLE schedule');
    const dir = join(w.tmp, 'degraded'); installCopy(dir);
    const app = await w.make([dir], true, sqlite);
    expect(app.runtime.pluginStatuses()[0]).toMatchObject({ name: 'schedule', status: 'degraded' });
    for (const route of FOUR) {
      const res = await ask(app.fetch, route);
      expect([route.join(' '), res.status, await res.json()]).toEqual([route.join(' '), 503, { ok: false, error: 'plugin db not migrated' }]);
    }
    expect(await app.runtime.callMcpTool('oracle_schedule_list', {})).toMatchObject({ ok: false, status: 503 });
    expect(sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'schedule'`).get()).toBeNull();
    process.env.ORACLE_DATA_DIR = w.plugin.dir; process.env.ORACLE_DB_PATH = join(w.plugin.dir, 'oracle.db');
  });
});

describe.skipIf(!hasCore)('what the catalog reads from plugin.json', () => {
  test('the page, the menu entry and the provides list; the menu entry is the built-in def\'s, so the tab stays where it was', async () => {
    const { readInstalled } = await import(join(CORE, 'src/catalog/installed.ts'));
    const { BUILTIN_PLUGINS } = await import(join(CORE, 'src/catalog/builtin.ts'));
    const def = readInstalled(root)?.def;
    expect(def).toMatchObject({ name: 'schedule', tier: 'standard', ui: ['sc-model.mjs'], pages: [{ path: '/schedule', mjs: 'schedule.mjs', kind: 'dom' }] });
    expect([...def.provides].sort()).toEqual(['api', 'mcp', 'menu', 'page']);
    const builtin = BUILTIN_PLUGINS.find((p: any) => p.name === 'schedule');
    expect(def.menu).toEqual(builtin.menu);                           // section workspace, label Schedule, path /schedule, order 40, hidden
    expect(def.pages[0].path).toBe(builtin.pages[0].path);
    expect(def.api).toEqual(manifest.apiRoutes.map((r: any) => r.path));
  });
});
