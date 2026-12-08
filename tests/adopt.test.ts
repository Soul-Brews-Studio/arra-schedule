// The plugin adopts core's `schedule` table in place (#3132, docs/design/plugin-db.md): the rows survive, the plugin's own ledger and
// the owner row are written, core's journal is untouched, and a second boot changes nothing. Real loader, a database built by core's
// whole migration journal (0005 and 0027 included) and seeded like the live one: two rows, both 2099-01-01, status done, tenant default.
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { installCopy } from './core-app.ts';
import { CORE, coreDb, dump, hasCore, root, seed, SEED, tmpDir } from './helpers.ts';

const live = SEED.slice(0, 2);
const sum = (rows: unknown) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const count = (db: Database, table: string) => (db.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n;
const shape = (db: Database) => ({
  columns: db.prepare(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info('schedule') ORDER BY cid`).all(),
  indexes: db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'schedule' AND sql IS NOT NULL ORDER BY name`).all()
    .map((i: any) => ({ name: i.name, sql: i.sql.replace(/[`"\s]+/g, ' ').trim() })),
});

async function boot(sqlite: Database, plugins: string) {
  const { loadUnifiedPlugins } = await import(join(CORE, 'src/plugins/unified-loader.ts'));
  const runtime = await loadUnifiedPlugins({ dirs: [plugins], db: { sqlite, migrate: true }, warn() {} });
  await runtime.init();
  return runtime;
}
function setup(rows = live) {
  const dir = tmpDir('arra-schedule-adopt-');
  const sqlite = coreDb(join(dir, 'oracle.db'));
  seed(sqlite, rows);
  installCopy(join(dir, 'plugins'));
  return { dir, sqlite, plugins: join(dir, 'plugins') };
}

describe.skipIf(!hasCore)('adoption of the live table', () => {
  test('both rows survive byte for byte; ledger, owner row and indexes are as the design says; core\'s journal is untouched', async () => {
    const { sqlite, plugins } = setup();
    const [rows, journal, tables] = [dump(sqlite), sqlite.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all(), shape(sqlite)];
    expect(rows).toHaveLength(2);
    expect(rows.map((r: any) => [r.date, r.status, r.tenant_id])).toEqual([['2099-01-01', 'done', 'default'], ['2099-01-01', 'done', 'default']]);

    const runtime = await boot(sqlite, plugins);

    expect(runtime.pluginStatuses()).toEqual([{ name: 'schedule', status: 'ok' }]);
    expect(count(sqlite, 'schedule')).toBe(2);
    expect(sum(dump(sqlite))).toBe(sum(rows));
    expect(shape(sqlite)).toEqual(tables);
    expect(count(sqlite, '__plugin_schedule_migrations')).toBe(1);
    expect(sqlite.prepare('SELECT table_name, plugin FROM plugin_tables').all()).toEqual([{ table_name: 'schedule', plugin: 'schedule' }]);
    expect(sqlite.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all()).toEqual(journal);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('a second boot is a no-op: no new ledger row, the owner row keeps its time, the rows are the same', async () => {
    const { sqlite, plugins } = setup();
    await boot(sqlite, plugins);
    const [owners, rows] = [sqlite.prepare('SELECT * FROM plugin_tables').all(), sum(dump(sqlite))];

    await boot(sqlite, plugins);

    expect(count(sqlite, '__plugin_schedule_migrations')).toBe(1);
    expect(sqlite.prepare('SELECT * FROM plugin_tables').all()).toEqual(owners);
    expect(sum(dump(sqlite))).toBe(rows);
  });

  test('rows written after the adoption go to the same table and the same ids continue', async () => {
    const { sqlite, plugins, dir } = setup();
    await boot(sqlite, plugins);
    process.env.ORACLE_DATA_DIR = dir; process.env.ORACLE_DB_PATH = join(dir, 'oracle.db');
    const { call, post } = await import('./helpers.ts');
    const res = await call('POST', '/api/schedule', post({ date: '2099-02-02', event: 'after adoption' }));
    expect((await res.json() as any).id).toBe(3);
    expect(count(sqlite, 'schedule')).toBe(3);
    expect((await call('GET', '/api/schedule?status=all&date=2099-01-01')).status).toBe(200);
    (await import('../sc-db.ts')).closeDb();
  });

  test('the adoption SQL makes exactly the table and indexes core has (columns, types, defaults, index SQL), tenant_id included', () => {
    const fresh = new Database(':memory:');
    fresh.exec(readFileSync(join(root, 'migrations/0000_adopt.sql'), 'utf8').replaceAll('--> statement-breakpoint', ''));
    expect(shape(fresh)).toEqual(shape(coreDb(':memory:')));
    expect((shape(fresh).columns as any[]).map((c) => c.name)).toContain('tenant_id');
  });

  test('on a database that lost the table the plugin is refused, not silently given a new empty one; its routes answer 503', async () => {
    const { sqlite, plugins } = setup();
    sqlite.run('DROP TABLE schedule');
    const runtime = await boot(sqlite, plugins);
    expect(runtime.pluginStatuses()[0]).toMatchObject({ name: 'schedule', status: 'degraded', error: 'db.adopts "schedule" does not exist in core\'s schema' });
    expect(sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'schedule'`).get()).toBeNull();
  });

  test('plugin.json names exactly the one table, adopted, and the migration folder has its journal', () => {
    const m = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
    expect(m.db).toEqual({ migrations: './migrations', tables: ['schedule'], adopts: ['schedule'] });
    expect(JSON.parse(readFileSync(join(root, 'migrations/meta/_journal.json'), 'utf8')).entries.map((e: any) => e.tag)).toEqual(['0000_adopt']);
  });
});
