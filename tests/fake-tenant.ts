// A stand-in for the part of arra's fetch layer that reads the tenant (src/middleware/tenant.ts createTenantFetch): the explicit headers, an API
// key from ORACLE_TENANT_API_KEYS, then the token check from ORACLE_TENANT_TOKENS. The plugin itself no longer parses any of this (it asks
// ctx.host.tenant); the tests that run the handlers without arra put this in front of them, so a malformed header is a 400 before the route,
// as on the real server (tests/wire.test.ts compares the two on the real app). `undefined` means no tenant.

const TENANT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const RESERVED = new Set(['constructor', 'prototype']);
const ID_HEADERS = ['X-Oracle-Tenant', 'X-Tenant-ID', 'X-Org-Id'];
type Env = Record<string, string | undefined>;
type TokenMap = Record<string, string>;

const validId = (id: string) => TENANT_PATTERN.test(id) && !RESERVED.has(id.toLowerCase());
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function parseTokens(raw = ''): TokenMap {
  const value = raw.trim();
  if (!value) return {};
  let entries: [string, unknown][];
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('object expected');
      entries = Object.entries(parsed);
    } catch {
      throw new Error('invalid tenant token config');
    }
  } else {
    entries = value.split(',').map((entry) => { const [tenant, ...rest] = entry.split('='); return [tenant.trim(), rest.join('=').trim()]; });
  }
  const map: TokenMap = {};
  for (const [rawTenant, rawToken] of entries) {
    const tenant = rawTenant.trim();
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!tenant && !token) continue;
    if (!tenant || !token || (tenant !== '*' && !validId(tenant))) throw new Error('invalid tenant token config');
    map[tenant] = token;
  }
  return map;
}

function explicitTenant(headers: Headers): string | undefined {
  let resolved: string | undefined;
  for (const name of ID_HEADERS) {
    const tenant = headers.get(name)?.trim();
    if (!tenant) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    if (resolved && resolved !== tenant) throw new Error('conflicting tenant headers');
    resolved = tenant;
  }
  return resolved;
}

function keyTenant(headers: Headers, keys: TokenMap): string | undefined {
  const bearer = (headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  const actual = headers.get('X-API-Key')?.trim() || bearer;
  if (!actual) return undefined;
  for (const [tenant, expected] of Object.entries(keys)) {
    if (tenant === '*' || !expected || !same(actual, expected)) continue;
    if (!validId(tenant)) throw new Error('invalid tenant id');
    return tenant;
  }
  return undefined;
}

export function tenantFromHeaders(headers: Headers, env: Env = process.env): string | undefined {
  const explicit = explicitTenant(headers);
  const fromKey = keyTenant(headers, parseTokens(env.ORACLE_TENANT_API_KEYS));
  if (explicit && fromKey && explicit !== fromKey) throw new Error('conflicting tenant credentials');
  const tenant = explicit ?? fromKey;
  if (!tenant) return undefined;
  const expected = parseTokens(env.ORACLE_TENANT_TOKENS);
  const wanted = expected[tenant] ?? expected['*'];
  if (wanted) {
    const given = headers.get('X-Oracle-Tenant-Token')?.trim() ?? '';
    if (!given) throw new Error('tenant token required');
    if (!same(given, wanted)) throw new Error('invalid tenant token');
  }
  return tenant;
}
