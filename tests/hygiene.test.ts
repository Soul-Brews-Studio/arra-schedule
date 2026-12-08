// The plugin as a package: files are small, no address or secret, no file reaches into arra's source, the migration is plain idempotent DDL.
// Needs no core.
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './helpers.ts';

const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(ts|mjs|json|md|sql)$|justfile$/.test(f) && !/^(node_modules|\.git)\//.test(f) && !f.startsWith('tests/golden/'));   // the recording is data

describe('the shipped files', () => {
  test('at most 250 lines each', () => { for (const f of files) expect([f, readFileSync(join(root, f), 'utf8').split('\n').length <= 250]).toEqual([f, true]); });
  test('no address, tunnel name or secret in anything that ships', () => {
    for (const f of files.filter((f) => !f.startsWith('tests/'))) expect([f, /\b100\.\d+\.\d+\.\d+\b|\b192\.168\.|ts\.net|netbird|wireguard|PrivateKey|BEGIN [A-Z ]*KEY|sk-[A-Za-z0-9]{20,}/i.test(readFileSync(join(root, f), 'utf8'))]).toEqual([f, false]);
  });
  test('no file outside tests/ imports arra\'s source (@/ or @tools/): a plugin brings its own code', () => {
    for (const f of files.filter((f) => /\.(ts|mjs)$/.test(f) && !f.startsWith('tests/'))) expect([f, /from ['"](@\/|@tools\/|@tests\/)/.test(readFileSync(join(root, f), 'utf8'))]).toEqual([f, false]);
  });
  test('the migration is idempotent DDL on the one table: IF NOT EXISTS everywhere, no DROP, no ALTER, no row touched', () => {
    const sql = readFileSync(join(root, 'migrations/0000_adopt.sql'), 'utf8').replace(/^--.*$/gm, '');
    expect(sql).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|INSERT|RENAME)\b/i);
    for (const stmt of sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) expect(stmt).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS/);
  });
});
