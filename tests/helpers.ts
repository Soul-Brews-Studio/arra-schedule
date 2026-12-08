// Shared by the tests: the plugin's handlers called the way the loader calls them (with a fake ctx.host over a sqlite file), and where arra's core is.
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HostDb, HostTenant, PluginHost } from '../plugin-sdk.d.ts';
import * as plugin from '../index.ts';
import { tenantFromHeaders } from './fake-tenant.ts';

export const root = join(import.meta.dir, '..');
export const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));

/** arra's checkout, for the tests that compare against core: ARRA_CORE, else the sibling folder of this repo (with node_modules, new enough for plugin-owned tables). */
export const CORE = process.env.ARRA_CORE ?? join(root, '..', 'arra-oracle-v3');
export const hasCore = existsSync(join(CORE, 'src', 'plugins', 'plugin-db.ts')) && existsSync(join(CORE, 'node_modules'));

/** A package from CORE's node_modules (drizzle-orm): the plugin repo has none of its own. */
export const fromCore = <T = any>(name: string): T => createRequire(join(CORE, 'package.json'))(name);

const dirs: string[] = [];
process.on('exit', () => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
export const tmpDir = (prefix: string): string => { const dir = mkdtempSync(join(tmpdir(), prefix)); dirs.push(dir); return dir; };

/** A sqlite file built by core's whole migration journal, with foreign keys ON as the server sets them. */
export function coreDb(path: string): Database {
  const sqlite = new Database(path);
  sqlite.run('PRAGMA foreign_keys = ON');
  const { drizzle } = fromCore('drizzle-orm/bun-sqlite');
  const { migrate } = fromCore('drizzle-orm/bun-sqlite/migrator');
  migrate(drizzle(sqlite), { migrationsFolder: join(CORE, 'src/db/migrations') });
  return sqlite;
}

/** A database with only the plugin's own adoption SQL applied: the table and its indexes, no core. Lets the route tests run anywhere. */
export function plainDb(path: string): Database {
  const sqlite = new Database(path);
  sqlite.exec(readFileSync(join(root, 'migrations/0000_adopt.sql'), 'utf8').replaceAll('--> statement-breakpoint', ''));
  return sqlite;
}

type Row = { date: string; event: string; time?: string | null; notes?: string | null; recurring?: string | null; status?: string; tenant?: string; raw?: string | null };
/** Rows with fixed times so two databases seeded alike stay equal. The first two are the live database's. */
export const SEED: Row[] = [
  { date: '2099-01-01', event: 'test leftover one', status: 'done' },
  { date: '2099-01-01', event: 'test leftover two', status: 'done' },
  { date: '2027-03-05', event: 'standup', time: '09:00', notes: 'daily sync', raw: '5 Mar 2027', recurring: 'daily' },
  { date: '2027-03-05', event: 'retro', time: '16:30', raw: '5 Mar' },
  { date: '2027-03-06', event: 'dentist', notes: 'bring card', status: 'cancelled' },
  { date: '2027-04-01', event: 'planning', time: '10:00', tenant: 'acme' },
  { date: '2027-04-01', event: 'acme offsite', notes: 'private to acme', tenant: 'acme', status: 'done' },
];
export function seed(sqlite: Database, rows: Row[] = SEED): void {
  const at = 1_780_000_000_000;
  const insert = sqlite.prepare(`INSERT INTO schedule (tenant_id, date, date_raw, time, event, notes, recurring, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  rows.forEach((r, i) => insert.run(r.tenant ?? 'default', r.date, r.raw ?? null, r.time ?? null, r.event, r.notes ?? null, r.recurring ?? null, r.status ?? 'pending', at + i, at + i));
}
export const dump = (sqlite: Database) => sqlite.prepare('SELECT * FROM schedule ORDER BY id').all();

/** The database and the data folder the fake host hands to a handler. */
export type Fixture = { sqlite: Database; dir: string };
let world: Fixture | null = null;
/** Points the handlers at a database and a data folder for one test file; the returned function lets go. */
export function useWorld(sqlite: Database, dir: string): () => void { world = { sqlite, dir }; return () => { world = null; }; }

/** ctx.host as the plugin's manifest asks for it (db with write, tenant), over a plain sqlite file: no ownership check, no query_only. */
export function fakeHost(w: Fixture, tenant?: string): PluginHost {
  const db: HostDb = {
    all: (sql, params = []) => w.sqlite.prepare(sql).all(...(params as any[])) as any[],
    get: (sql, params = []) => (w.sqlite.prepare(sql).get(...(params as any[])) ?? null) as any,
    run: (sql, params = []) => { const r = w.sqlite.prepare(sql).run(...(params as any[])); return { changes: r.changes, lastInsertRowid: r.lastInsertRowid }; },
    transaction: (fn) => fn(db),
  };
  const tenantApi: HostTenant = {
    id: () => tenant ?? 'default',
    where: (alias = 'd') => (tenant ? { clause: `AND ${alias}.tenant_id = ?`, params: [tenant] } : { clause: '', params: [] }),
    dataPath: (path) => path,
  };
  return {
    sdk: { version: '0.2.0', has: () => true },
    plugin: { name: 'schedule', version: manifest.version, dir: root, dataDir: join(w.dir, 'plugins', 'schedule') },
    config: { get: () => ({}) }, log: { info() {}, warn() {}, error() {} },
    db, tenant: tenantApi,
  };
}

/** The 400 arra's fetch layer answers for a malformed tenant header before any route runs (`application/json;charset=utf-8`). */
const tenantRefusal = (error: unknown) => new Response(JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) }), { status: 400, headers: { 'content-type': 'application/json;charset=utf-8' } });

const AUTH_ENV = ['ARRA_API_TOKEN', 'ARRA_API_KEY', 'ORACLE_TENANT_TOKENS', 'ORACLE_TENANT_API_KEYS', 'ORACLE_TENANT_ID', 'ORACLE_TENANT', 'ORACLE_DATA_DIR', 'ORACLE_DB_PATH'];
export function cleanEnv(): void { for (const k of AUTH_ENV) delete process.env[k]; }

/** What Elysia hands a route as `body`: parsed JSON or form, the raw text for anything else, undefined when empty. */
export async function parseBody(request: Request): Promise<unknown> {
  const text = await request.clone().text();
  if (!text) return undefined;
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('json')) return JSON.parse(text);
  if (type.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

/** Call the handler plugin.json names for this method and path with the context the loader builds (unified-loader.ts invoke()). */
export async function call(method: string, path: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(path, 'http://local');
  const hit = manifest.apiRoutes.map((r: any) => ({ r, m: matchPath(r.path, url.pathname) })).find((x: any) => x.m && x.r.methods.includes(method));
  if (!hit) return new Response('NOT_FOUND', { status: 404 });
  const request = new Request(url, { ...init, method });
  let tenant: string | undefined;
  try { tenant = tenantFromHeaders(request.headers); } catch (error) { return tenantRefusal(error); }
  if (!world) throw new Error('call(): no database, run useWorld(sqlite, dir) first');
  const body = method === 'GET' ? undefined : await parseBody(request);
  const result = await (plugin as any)[hit.r.handler]({ source: 'api', plugin: manifest.name, request, params: hit.m, query: Object.fromEntries(url.searchParams), body, args: body, host: fakeHost(world, tenant) });
  if (!(result instanceof Response)) throw new Error(`handler ${hit.r.handler} returned a ${typeof result}, not a Response`);
  return result;
}

/** `/api/schedule/:id` against `/api/schedule/7` -> { id: '7' }; null when it does not match. Static paths win by order in the manifest. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const a = pattern.split('/'), b = pathname.replace(/\/+$/, '').split('/');
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export const post = (body: unknown, headers: Record<string, string> = {}) =>
  ({ headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

/** Core's 422 carries TypeBox's `errors` array and a random correlation id; the plugin has neither. Everything else must match. */
export function strip(t: string): string {
  try {
    const v = JSON.parse(t);
    if (v?.details?.message) { const m = JSON.parse(v.details.message); delete m.errors; v.details = { message: m }; }
    return JSON.stringify(v);
  } catch { return t; }
}
