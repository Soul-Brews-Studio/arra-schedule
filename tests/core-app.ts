// Builds arra's real Elysia app in-process (src/server.ts createApp: the whole middleware chain, no port) twice: once with core's own
// schedule extension on, once with it off (ORACLE_DISABLE_EXTENSION=schedule) and this plugin loaded by arra's real plugin loader,
// which migrates (adopts) the table on its own database. Each side has its own data folder and database, seeded alike. Only for the
// tests that need core (ARRA_CORE=<path>); every import is dynamic so a missing core only skips them.
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORE, coreDb, hasCore, root, seed, tmpDir } from './helpers.ts';

export type Fetch = (path: string, init?: RequestInit) => Promise<Response>;
export type Side = { fetch: Fetch; dir: string; sqlite: any };
export type World = { core: Side; plugin: Side; canary: Fetch; runtime: any; tmp: string; make: (dirs: string[], disabled: boolean, db?: any) => Promise<{ fetch: Fetch; runtime: any; app: any }> };

const SKIP = new Set(['.git', 'node_modules', 'tests', 'scripts']);

/** A copy of this plugin (its shipped files only) in `dir/<name>`: what `maw plugin install` leaves behind. */
export function installCopy(dir: string, name = 'schedule', overrides: Record<string, string> = {}): void {
  const to = join(dir, name);
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(root)) if (!SKIP.has(f)) cpSync(join(root, f), join(to, f), { recursive: true });
  for (const [file, text] of Object.entries(overrides)) writeFileSync(join(to, file), text);   // a damaged copy, for the fail-closed tests
}

/** A plugin that answers a schedule path with no check of its own: the canary for "does the host guard plugin routes". */
export function installCanary(dir: string): void {
  const to = join(dir, 'canary');
  mkdirSync(to, { recursive: true });
  Bun.write(join(to, 'plugin.json'), JSON.stringify({ name: 'canary', version: '0.0.1', entry: './index.ts', apiRoutes: [{ path: '/api/schedule/canary', methods: ['GET'], handler: 'h' }] }));
  Bun.write(join(to, 'index.ts'), 'export const h = () => ({ reached: true });');
}

export async function buildWorld(): Promise<World> {
  if (!hasCore) throw new Error('no core');
  const coreDir = tmpDir('arra-schedule-wire-core-'), pluginDir = tmpDir('arra-schedule-wire-plugin-');
  process.env.ORACLE_DATA_DIR = coreDir;
  process.env.ORACLE_DB_PATH = join(coreDir, 'oracle.db');
  await import(join(CORE, 'src/db/sqlite-runtime.ts'));
  const [{ createApp }, { loadUnifiedPlugins }, ext, { createExtensionRegistry }, dbMod, chain] = await Promise.all([
    import(join(CORE, 'src/server.ts')), import(join(CORE, 'src/plugins/unified-loader.ts')),
    import(join(CORE, 'src/extensions/index.ts')), import(join(CORE, 'src/extensions/registry.ts')),
    import(join(CORE, 'src/db/index.ts')), import(join(CORE, 'src/middleware/chain.ts')),
  ]);
  const quiet = { warn() {} };
  const pluginSqlite = coreDb(join(pluginDir, 'oracle.db'));
  seed(dbMod.sqlite); seed(pluginSqlite);
  // ctx.host.db is core's one connection (src/db/index.ts); the plugin side has a database of its own, so point the host at it.
  (await import(join(CORE, 'src/plugins/sdk/db.ts'))).setHostDbConnection(pluginSqlite);
  const make = async (dirs: string[], disabled: boolean, db?: any) => {
    ext.setExtensionsForTests(createExtensionRegistry(ext.BUILTIN_EXTENSIONS, disabled ? { ORACLE_DISABLE_EXTENSION: 'schedule' } : {}, quiet));
    const runtime = await loadUnifiedPlugins({ dirs, warn() {}, ...(db ? { db: { sqlite: db, migrate: true } } : {}) });
    await runtime.init();
    const app = createApp({ unifiedPlugins: runtime, dataDir: disabled ? pluginDir : coreDir, vectorUrl: '' });
    const serve = chain.wrapFetchChain((request: Request) => app.fetch(request));
    return { runtime, app, fetch: ((path, init) => { if (disabled) { process.env.ORACLE_DATA_DIR = pluginDir; process.env.ORACLE_DB_PATH = join(pluginDir, 'oracle.db'); } return serve(new Request(new URL(path, 'http://local'), init)); }) as Fetch };
  };
  const plugins = join(pluginDir, 'plugins'); installCopy(plugins);
  const canaries = join(pluginDir, 'canary-plugins'); installCanary(canaries);
  const coreApp = await make([], false);
  const pluginApp = await make([plugins], true, pluginSqlite);
  const canary = await make([canaries], true);
  process.env.ORACLE_DATA_DIR = pluginDir; process.env.ORACLE_DB_PATH = join(pluginDir, 'oracle.db');
  return {
    core: { fetch: coreApp.fetch, dir: coreDir, sqlite: dbMod.sqlite }, plugin: { fetch: pluginApp.fetch, dir: pluginDir, sqlite: pluginSqlite },
    canary: canary.fetch, runtime: pluginApp.runtime, tmp: pluginDir, make,
  };
}
