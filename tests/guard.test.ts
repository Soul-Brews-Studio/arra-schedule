// The plugin's own token check and its fail-closed behaviour, without arra (tests/auth.test.ts runs the same on the real app).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { refusal } from '../sc-guard.ts';
import { call, cleanEnv, post, tmpDir } from './helpers.ts';

beforeEach(cleanEnv);
afterEach(() => { cleanEnv(); delete process.env.ORACLE_DB_PATH; });
const req = (authorization?: string) => new Request('http://local/api/schedule', { headers: authorization ? { authorization } : {} });

describe('refusal()', () => {
  test('no key and no token configured: everything goes through (as in core)', () => {
    expect(refusal(req())).toBeNull();
    expect(refusal(req('Bearer anything'))).toBeNull();
  });

  test('ARRA_API_TOKEN: missing, wrong and malformed are 401 api_auth_required; the token, in any case of "Bearer", passes', async () => {
    process.env.ARRA_API_TOKEN = '  secret  ';
    for (const h of [undefined, 'Bearer wrong', 'Basic secret', 'secret', 'Bearer ']) {
      const r = refusal(req(h));
      expect(r?.status).toBe(401);
      expect(await r!.json()).toEqual({ success: false, error: 'api_auth_required', code: 401, details: { message: 'ARRA API token required' } });
    }
    expect(refusal(req('Bearer secret'))).toBeNull();
    expect(refusal(req('bearer   secret '))).toBeNull();
  });

  test('ARRA_API_KEY: 401 api_key_auth_required with reason missing (no header) or invalid (any header that does not match)', async () => {
    process.env.ARRA_API_KEY = 'k-1';
    expect((await refusal(req())!.json()).details).toEqual({ reason: 'missing', message: 'Authorization: Bearer token required' });
    expect((await refusal(req('Bearer nope'))!.json()).details).toEqual({ reason: 'invalid', message: 'Invalid API key' });
    expect((await refusal(req('Bearer k-1, x'))!.json()).details.reason).toBe('invalid');
    expect(refusal(req('Bearer k-1'))).toBeNull();
  });

  test('a whitespace-only token or key does not turn the check on', () => {
    process.env.ARRA_API_TOKEN = '   '; process.env.ARRA_API_KEY = '  ';
    expect(refusal(req())).toBeNull();
  });

  test('no request object at all is refused, never let through', () => {
    expect(refusal(undefined)?.status).toBe(401);
  });
});

describe('fail closed', () => {
  test('every route checks the guard before it opens the database or reads the body: a missing database file is never touched', async () => {
    const missing = join(tmpDir('arra-schedule-guard-'), 'nope.db');
    process.env.ORACLE_DB_PATH = missing;
    process.env.ARRA_API_TOKEN = 'secret';
    for (const [m, p] of [['GET', '/api/schedule'], ['GET', '/api/schedule/md'], ['POST', '/api/schedule'], ['PATCH', '/api/schedule/1']] as const) {
      const r = await call(m, p, m === 'GET' ? {} : post({}));
      expect([m, p, r.status]).toEqual([m, p, 401]);
    }
    expect(existsSync(missing)).toBe(false);
  });

  test('a database that is not there fails (and is not created): the loader would answer 500 { ok:false }, never an empty list', async () => {
    const missing = join(tmpDir('arra-schedule-guard-'), 'nope.db');
    process.env.ORACLE_DB_PATH = missing;
    await expect(call('GET', '/api/schedule')).rejects.toThrow();
    expect(existsSync(missing)).toBe(false);
  });
});
