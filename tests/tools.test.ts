// The two MCP tools, through arra's real loader (runtime.callMcpTool: what tools/call reaches). In core they were definitions and handlers
// nobody registered (src/tools/schedule.ts); tests/golden/tools.json is what those handlers answered, recorded before core's copy was
// removed: every input, the text it returned, and the schedule.md it wrote. The plugin must answer the same text and write the same bytes.
// The same replay without arra runs in tests/golden.test.ts. Needs arra's checkout.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installCopy } from './core-app.ts';
import { CORE, cleanEnv, coreDb, hasCore, seed, tmpDir, useWorld } from './helpers.ts';

type Golden = { defs: Array<{ name: string; description: string; inputSchema: unknown }>; adds: Array<{ input: unknown; text: string }>; lists: Array<{ input: unknown; text: string }>; file: string };
const golden: Golden = JSON.parse(readFileSync(join(import.meta.dir, 'golden/tools.json'), 'utf8'));
let runtime: any, mine: any, release = () => {};
const dir = tmpDir('arra-schedule-tools-');
const call = (name: string, args: unknown) => runtime.callMcpTool(name, args);
const textOf = (r: any) => r.content[0].text as string;
const pluginFile = () => join(dir, 'ψ/inbox/schedule.md');

beforeAll(async () => {
  cleanEnv();
  setSystemTime(new Date('2027-03-01T08:00:00.000Z'));
  mine = coreDb(join(dir, 'oracle.db')); seed(mine);
  installCopy(join(dir, 'plugins'));
  process.env.ORACLE_DATA_DIR = dir;   // the host reads the data folder when it is asked
  if (!hasCore) return;
  const { loadUnifiedPlugins } = await import(join(CORE, 'src/plugins/unified-loader.ts'));
  runtime = await loadUnifiedPlugins({ dirs: [join(dir, 'plugins')], db: { sqlite: mine, migrate: true }, warn() {} });
  await runtime.init();
  (await import(join(CORE, 'src/plugins/sdk/db.ts'))).setHostDbConnection(mine);   // ctx.host.db is core's one connection: point it at this test's file
  release = useWorld(mine, dir);
});
afterAll(() => { setSystemTime(); release(); cleanEnv(); });

describe.skipIf(!hasCore)('the tools are wired', () => {
  test('the loader lists both, with the names, descriptions and input schemas of core\'s unwired definitions', () => {
    const listed = runtime.mcpTools.filter((t: any) => t.plugin === 'schedule');
    expect(listed.map((t: any) => t.name).sort()).toEqual(['oracle_schedule_add', 'oracle_schedule_list']);
    expect(golden.defs).toHaveLength(2);
    for (const def of golden.defs) {
      const tool = listed.find((t: any) => t.name === def.name);
      expect([tool.description, tool.inputSchema]).toEqual([def.description, def.inputSchema]);
    }
  });
  test('the plugin is ok after adopting the table', () => { expect(runtime.pluginStatuses()).toEqual([{ name: 'schedule', status: 'ok' }]); });
});

describe.skipIf(!hasCore)('oracle_schedule_add answers and writes like core\'s handler did', () => {
  test('all recorded adds: the same text each time', async () => {
    expect(golden.adds.length).toBeGreaterThanOrEqual(5);
    for (const { input, text } of golden.adds) {
      const res = await call('oracle_schedule_add', input);
      expect([JSON.stringify(input), textOf(res), res.isError]).toEqual([JSON.stringify(input), text, undefined]);
    }
  });
  test('after all of them: schedule.md is byte for byte the file core\'s handler wrote', () => {
    expect(mine.prepare('SELECT count(*) AS n FROM schedule').get()).toEqual({ n: 7 + golden.adds.length });
    expect(existsSync(pluginFile())).toBe(true);
    expect(readFileSync(pluginFile(), 'utf8')).toBe(golden.file);
    expect(golden.file).toContain('## Recurring');
  });
});

describe.skipIf(!hasCore)('oracle_schedule_list answers like core\'s handler did', () => {
  test('all recorded lists: the same text each time', async () => {
    expect(golden.lists.length).toBeGreaterThanOrEqual(10);
    for (const { input, text } of golden.lists) {
      const res = await call('oracle_schedule_list', input);
      expect([JSON.stringify(input), textOf(res), res.isError]).toEqual([JSON.stringify(input), text, undefined]);
    }
  });
});

describe.skipIf(!hasCore)('GET /api/schedule/md serves the file the tool wrote', () => {
  test('the same bytes', async () => {
    const { call: http } = await import('./helpers.ts');
    expect(await (await http('GET', '/api/schedule/md')).text()).toBe(golden.file);
  });
});

describe.skipIf(!hasCore)('bad input answers `Error: ...` with isError, never a throw or a 500', () => {
  test('add', async () => {
    for (const input of [{}, { date: 'x' }, { event: 'x' }, { date: '', event: 'e' }, { date: 5, event: 'e' }, { date: 'x', event: 'e', time: 5 }, { date: 'x', event: 'e', recurring: 'yearly' }, undefined]) {
      const r = await call('oracle_schedule_add', input);
      expect([JSON.stringify(input), r.isError, textOf(r).startsWith('Error: ')]).toEqual([JSON.stringify(input), true, true]);
    }
  });
  test('list', async () => {
    for (const input of [{ status: 'zzz' }, { limit: 0 }, { limit: 'abc' }, { date: 5 }, { filter: {} }]) {
      const r = await call('oracle_schedule_list', input);
      expect([JSON.stringify(input), r.isError]).toEqual([JSON.stringify(input), true]);
    }
    expect(textOf(await call('oracle_schedule_list', { limit: 999, status: 'all', from: '1999-01-01', to: '2099-12-31' }))).toContain('"total"');
  });
  test('nothing was written by any of them', () => {
    expect((mine.prepare('SELECT count(*) AS n FROM schedule').get() as any).n).toBe(7 + golden.adds.length);
  });
});

describe.skipIf(!hasCore)('DIFFERENCE from core\'s handlers, on purpose: the caller\'s tenant scopes the tools', () => {
  // arra's MCP server strips the `tenant` argument and runs the tool inside runWithTenant (src/mcp/server.ts); ctx.host.tenant reads it.
  test('a tenant adds and lists only its own rows, and the no-tenant file is not rewritten', async () => {
    const { runWithTenant } = await import(join(CORE, 'src/middleware/tenant.ts'));
    const before = readFileSync(pluginFile(), 'utf8');
    const added = JSON.parse(textOf(await runWithTenant('acme', () => call('oracle_schedule_add', { date: '2027-07-07', event: 'acme tool row' }))));
    expect(mine.prepare('SELECT tenant_id FROM schedule WHERE id = ?').get(added.id)).toEqual({ tenant_id: 'acme' });
    const listed = JSON.parse(textOf(await runWithTenant('acme', () => call('oracle_schedule_list', { status: 'all', from: '1999-01-01', to: '2099-12-31' }))));
    expect(new Set(listed.events.map((e: any) => e.event))).toEqual(new Set(['planning', 'acme offsite', 'acme tool row']));
    const other = JSON.parse(textOf(await runWithTenant('nobody', () => call('oracle_schedule_list', { status: 'all', from: '1999-01-01', to: '2099-12-31' }))));
    expect(other.total).toBe(0);
    expect(readFileSync(pluginFile(), 'utf8')).toBe(before);
  });
});
