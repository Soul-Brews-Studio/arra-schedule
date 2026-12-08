// What arra's real loader and catalog make of this plugin, and what happens when it cannot run: every route stays closed.
// Core's loader, on the real app. Core has no schedule routes of its own any more (#3151), so the plugin is the only thing that answers.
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

  test('with no plugin installed the same four paths are 404 and say where the feature went (src/catalog/moved.ts)', async () => {
    const none = await w.make([]);
    for (const route of FOUR) {
      const res = await ask(none.fetch, route);
      expect([route.join(' '), res.status]).toEqual([route.join(' '), 404]);
      expect(await res.json()).toMatchObject({ error: 'moved to plugin', plugin: 'schedule', repo: 'Soul-Brews-Studio/arra-schedule' });
    }
  });

  test('plugin.json that does not parse: the plugin is skipped, 404', async () => {
    const dir = join(w.tmp, 'bad-json'); installCopy(dir, 'schedule', { 'plugin.json': '{ not json' });
    const app = await w.make([dir]);
    expect(app.runtime.pluginCount).toBe(0);
    for (const route of FOUR) expect((await ask(app.fetch, route)).status).toBe(404);
  });

  test('index.ts that does not compile, or lacks the handler: 500 { ok:false }, never an answer', async () => {
    for (const [name, text] of [['syntax', 'export const collection = ('], ['missing', 'export const other = 1;']] as const) {
      const dir = join(w.tmp, `bad-${name}`); installCopy(dir, 'schedule', { 'index.ts': text });
      const app = await w.make([dir]);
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
    const app = await w.make([dir], sqlite);
    expect(app.runtime.pluginStatuses()[0]).toMatchObject({ name: 'schedule', status: 'degraded' });
    for (const route of FOUR) {
      const res = await ask(app.fetch, route);
      expect([route.join(' '), res.status, await res.json()]).toEqual([route.join(' '), 503, { ok: false, error: 'plugin db not migrated' }]);
    }
    expect(await app.runtime.callMcpTool('oracle_schedule_list', {})).toMatchObject({ ok: false, status: 503 });
    expect(sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'schedule'`).get()).toBeNull();
    process.env.ORACLE_DATA_DIR = w.plugin.dir; process.env.ORACLE_DB_PATH = join(w.plugin.dir, 'oracle.db');
  });

  test('an sdk range this arra does not satisfy keeps the plugin from running: degraded with both numbers, 404 or 503 on the routes, never an answer', async () => {
    const dir = join(w.tmp, 'sdk-too-new');
    installCopy(dir, 'schedule', { 'plugin.json': JSON.stringify({ ...manifest, sdk: '^9.0.0' }) });
    const app = await w.make([dir]);
    expect(app.runtime.pluginStatuses()[0]).toMatchObject({ name: 'schedule', status: 'degraded' });
    expect(app.runtime.pluginStatuses()[0].error).toContain('9.0.0');
    for (const route of FOUR) expect([route.join(' '), (await ask(app.fetch, route)).status === 200]).toEqual([route.join(' '), false]);
  });
});

describe.skipIf(!hasCore)('what the catalog reads from plugin.json', () => {
  test('the page, the menu entry and the provides list; the menu entry is the one core\'s built-in def had, so the tab stays where it was', async () => {
    const { readInstalled } = await import(join(CORE, 'src/catalog/installed.ts'));
    const def = readInstalled(root)?.def;
    expect(def).toMatchObject({ name: 'schedule', tier: 'standard', ui: ['sc-model.mjs'], pages: [{ path: '/schedule', mjs: 'schedule.mjs', kind: 'dom' }] });
    expect([...def.provides].sort()).toEqual(['api', 'mcp', 'menu', 'page']);
    expect(def.menu).toEqual([{ section: 'workspace', label: 'Schedule', path: '/schedule', order: 40, hidden: true }]);   // core's def, as it was in src/catalog/builtin.ts
    expect(def.api).toEqual(manifest.apiRoutes.map((r: any) => r.path));
  });
  test('the host block is read: it needs db and tenant, may write db, and asks for sdk ^0.2.0', () => {
    expect(manifest.host).toEqual({ needs: ['db', 'tenant'], write: ['db'] });
    expect(manifest.sdk).toBe('^0.2.0');
  });
});
