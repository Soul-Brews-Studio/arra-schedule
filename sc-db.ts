// sc-db.ts: the database of the schedule, opened once, read and write. The one place that knows where it is, so that
// when the handler context carries a db handle (#3133) this file is the only thing to delete.
// ORACLE_DB_PATH, else $ORACLE_DATA_DIR/oracle.db, else ~/.arra-oracle-v2/oracle.db (the order arra's config uses).
import { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;

/** arra's data folder: ORACLE_DATA_DIR, else ~/.arra-oracle-v2. The schedule.md of /api/schedule/md lives under it. */
export function dataDir(env: Env = process.env): string {
  return env.ORACLE_DATA_DIR?.trim() || join(homedir(), '.arra-oracle-v2');
}

export function dbPath(env: Env = process.env): string {
  return env.ORACLE_DB_PATH?.trim() || join(dataDir(env), 'oracle.db');
}

let db: Database | null = null;
let openedAt = '';

/** The shared handle; reopened when the configured path changed (tests). */
export function openDb(): Database {
  const path = dbPath();
  if (db && openedAt === path) return db;
  db?.close();
  db = new Database(path, { readwrite: true });   // never create a database: a wrong path must fail, not leave an empty oracle.db behind
  db.exec('PRAGMA busy_timeout = 5000');
  openedAt = path;
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
  openedAt = '';
}
