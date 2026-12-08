// The two MCP tools, through arra's real loader (runtime.callMcpTool: what tools/call reaches) and against the unwired handlers of
// core (src/tools/schedule.ts handleScheduleAdd / handleScheduleList) on two databases seeded alike: same text, same schedule.md.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installCopy } from './core-app.ts';
import { CORE, cleanEnv, coreDb, fromCore, hasCore, manifest, seed, tmpDir, useWorld } from './helpers.ts';

let runtime: any, mine: any, theirs: any, core: any, coreCtx: any, coreFile = '', release = () => {};
const dir = tmpDir('arra-schedule-tools-');
// GOLDEN=1 records core's handlers' answers (tests/golden/tools.json) so tests/golden.test.ts can replay them on the plugin alone.
const golden: any = { defs: [], adds: [], lists: [], file: '' };
const call = (name: string, args: unknown) => runtime.callMcpTool(name, args);
const textOf = (r: any) => r.content[0].text as string;
const pluginFile = () => join(dir, 'ψ/inbox/schedule.md');

beforeAll(async () => {
  cleanEnv();
  setSystemTime(new Date('2027-03-01T08:00:00.000Z'));
  mine = coreDb(join(dir, 'oracle.db')); seed(mine);
  installCopy(join(dir, 'plugins'));
  process.env.ORACLE_DATA_DIR = dir;
  if (!hasCore) return;
  const { loadUnifiedPlugins } = await import(join(CORE, 'src/plugins/unified-loader.ts'));
  runtime = await loadUnifiedPlugins({ dirs: [join(dir, 'plugins')], db: { sqlite: mine, migrate: true }, warn() {} });
  await runtime.init();
  (await import(join(CORE, 'src/plugins/sdk/db.ts'))).setHostDbConnection(mine);   // ctx.host.db is core's one connection: point it at this test's file
  release = useWorld(mine, dir);
  // core's side: its own data folder (config.ts reads it on import), its own database
  const coreDir = tmpDir('arra-schedule-tools-core-');
  process.env.ORACLE_DATA_DIR = coreDir;
  theirs = coreDb(join(coreDir, 'oracle.db')); seed(theirs);
  core = await import(join(CORE, 'src/tools/schedule.ts'));
  coreFile = (await import(join(CORE, 'src/config.ts'))).SCHEDULE_PATH;
  coreCtx = { db: fromCore('drizzle-orm/bun-sqlite').drizzle(theirs) };
  process.env.ORACLE_DATA_DIR = dir;   // the host reads the data folder when it is asked: the plugin's side
});
afterAll(() => { setSystemTime(); release(); cleanEnv(); if (process.env.GOLDEN) writeFileSync(join(import.meta.dir, 'golden/tools.json'), JSON.stringify(golden, null, 1) + '\n'); });

describe.skipIf(!hasCore)('the tools are wired', () => {
  test('the loader lists both, with the names and input schemas of core\'s unwired definitions', async () => {
    const defs = await import(join(CORE, 'src/tools/schedule.ts'));
    const listed = runtime.mcpTools.filter((t: any) => t.plugin === 'schedule');
    expect(listed.map((t: any) => t.name).sort()).toEqual(['oracle_schedule_add', 'oracle_schedule_list']);
    for (const def of [defs.scheduleAddToolDef, defs.scheduleListToolDef]) {
      golden.defs.push({ name: def.name, description: def.description, inputSchema: def.inputSchema });
      const tool = listed.find((t: any) => t.name === def.name);
      expect([tool.description, tool.inputSchema]).toEqual([def.description, def.inputSchema]);
    }
  });
  test('the plugin is ok after adopting the table', () => { expect(runtime.pluginStatuses()).toEqual([{ name: 'schedule', status: 'ok' }]); });
});

describe.skipIf(!hasCore)('oracle_schedule_add answers and writes like core\'s handler', () => {
  const ADDS = [
    { date: '5 Mar 2027', event: 'review', time: '11:00', notes: 'room 2', recurring: 'weekly' }, { date: 'tomorrow', event: 'tmr' }, { date: '28 ก.พ. 2028', event: 'นัดอ.เศรษฐ์', recurring: 'monthly' },
    { date: 'whenever', event: 'garbled date', time: '' }, { date: '2027-12-24', event: 'xmas', notes: 'gifts', recurring: 'daily' },
  ];
  for (const input of ADDS) test(`add ${JSON.stringify(input)}`, async () => {
    const [a, b] = [await core.handleScheduleAdd(coreCtx, input), await call('oracle_schedule_add', input)];
    golden.adds.push({ input, text: textOf(a) });
    expect(textOf(b)).toBe(textOf(a));
    expect(b.isError).toBeUndefined();
  });
  test('after all of them: the same rows, and schedule.md is byte for byte the file core wrote', () => {
    const rows = (s: any) => s.prepare('SELECT * FROM schedule ORDER BY id').all();
    expect(rows(mine)).toEqual(rows(theirs));
    expect(rows(mine).length).toBe(7 + ADDS.length);
    expect(existsSync(coreFile) && existsSync(pluginFile())).toBe(true);
    expect(readFileSync(pluginFile(), 'utf8')).toBe(readFileSync(coreFile, 'utf8'));
    golden.file = readFileSync(coreFile, 'utf8');
    expect(readFileSync(pluginFile(), 'utf8')).toContain('## Recurring');
  });
  test('and GET /api/schedule/md serves that file', async () => {
    const { call: http } = await import('./helpers.ts');
    expect(await (await http('GET', '/api/schedule/md')).text()).toBe(readFileSync(coreFile, 'utf8'));
  });
});

describe.skipIf(!hasCore)('oracle_schedule_list answers like core\'s handler', () => {
  const LISTS: Array<Record<string, unknown>> = [{}, { status: 'all' }, { status: 'done', from: '2099-01-01', to: '2099-12-31' }, { date: '5 Mar 2027' }, { date: 'tomorrow', status: 'all' },
    { from: '2027-01-01', to: '2027-12-31', filter: 'sync' }, { from: '2027-01-01', to: '2027-12-31', filter: 'bring', status: 'all' }, { status: 'all', from: '1999-01-01', to: '2099-12-31', limit: 3 },
    { status: 'cancelled', from: '2027-01-01', to: '2027-12-31' }, { filter: 'nomatch' }];
  for (const input of LISTS) test(`list ${JSON.stringify(input)}`, async () => {
    const [a, b] = [await core.handleScheduleList(coreCtx, input), await call('oracle_schedule_list', input)];
    golden.lists.push({ input, text: textOf(a) });
    expect(textOf(b)).toBe(textOf(a));
    expect(b.isError).toBeUndefined();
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
    expect((mine.prepare('SELECT count(*) AS n FROM schedule').get() as any).n).toBe(12);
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
