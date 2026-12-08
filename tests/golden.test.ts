// tests/golden/wire.json is what core answered, request by request, on a database seeded with SEED and a clock fixed at 2027-03-01 08:00 UTC
// (recorded with `GOLDEN=1 ARRA_CORE=<arra> bun test tests/wire.test.ts`, 121 requests). This replays it on the plugin alone, no arra, no
// server: the handlers behind the manifest, a database made from the adoption SQL. It is the proof that stays when core's routes are gone.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as plugin from '../index.ts';
import { call, cleanEnv, fakeHost, plainDb, seed, strip, tmpDir, useWorld } from './helpers.ts';

type Entry = { name: string; method: string; path: string; headers: Record<string, string>; body: string | null; status: number; type: string | null; text: string }
  | { step: 'write'; file: string; text: string };
const entries: Entry[] = JSON.parse(readFileSync(join(import.meta.dir, 'golden/wire.json'), 'utf8'));
const dir = tmpDir('arra-schedule-golden-');
let release = () => {};

beforeAll(() => { cleanEnv(); setSystemTime(new Date('2027-03-01T08:00:00.000Z')); const sqlite = plainDb(join(dir, 'oracle.db')); seed(sqlite); release = useWorld(sqlite, dir); });
afterAll(() => { setSystemTime(); release(); cleanEnv(); });

describe('core\'s recorded answers, replayed on the plugin', () => {
  test('the recording is whole: 121 requests and the schedule.md step, in the order they were made', () => {
    expect(entries.filter((e) => 'name' in e)).toHaveLength(121);
    expect(entries.filter((e) => 'step' in e)).toHaveLength(1);
  });

  // One test, because the requests are a sequence: each write changes what the next read sees.
  test('every answer matches in status, content-type and body, and the 400s and 422s are in the mix', async () => {
    const wrong: unknown[] = [];
    const seen = new Set<number>();
    for (const e of entries) {
      if ('step' in e) { mkdirSync(dirname(join(dir, e.file)), { recursive: true }); writeFileSync(join(dir, e.file), e.text); continue; }
      const res = await call(e.method, e.path, { headers: e.headers, ...(e.body === null ? {} : { body: e.body }) });
      // A malformed tenant header is answered by the server's fetch layer before any route (`application/json;charset=utf-8`); the stand-in in helpers.ts says the
      // same. Same status and body: the charset is not compared, as in tests/wire.test.ts.
      const got = [res.status, res.headers.get('content-type')?.replace(';charset=utf-8', '') ?? null, strip(await res.text())];
      e.type = e.type?.replace(';charset=utf-8', '') ?? null;
      seen.add(e.status);
      if (JSON.stringify(got) !== JSON.stringify([e.status, e.type, e.text])) wrong.push({ name: e.name, expected: [e.status, e.type, e.text.slice(0, 300)], got: got.map((g) => String(g).slice(0, 300)) });
    }
    expect(wrong).toEqual([]);
    expect([...seen].sort()).toEqual([200, 400, 404, 422]);
  });
});

// tests/golden/tools.json: what core's two unwired tool handlers answered, and the schedule.md the add wrote (recorded before core's copy was
// removed). Replayed on the tool handlers of index.ts with a fake host, on a fresh database seeded like the one the recording ran on.
describe('core\'s recorded tool answers, replayed on the plugin', () => {
  const tools = JSON.parse(readFileSync(join(import.meta.dir, 'golden/tools.json'), 'utf8')) as { adds: Array<{ input: any; text: string }>; lists: Array<{ input: any; text: string }>; file: string };
  test('every add and list gives the recorded text, and schedule.md is the recorded bytes', async () => {
    const toolDir = tmpDir('arra-schedule-golden-tools-');
    const sqlite = plainDb(join(toolDir, 'oracle.db')); seed(sqlite);
    const host = fakeHost({ sqlite, dir: toolDir });
    const text = (r: any) => r.content[0].text as string;
    for (const { input, text: expected } of tools.adds) expect([JSON.stringify(input), text(await (plugin as any).mcpScheduleAdd({ body: input, host }))]).toEqual([JSON.stringify(input), expected]);
    expect(readFileSync(join(toolDir, 'ψ/inbox/schedule.md'), 'utf8')).toBe(tools.file);
    for (const { input, text: expected } of tools.lists) expect([JSON.stringify(input), text(await (plugin as any).mcpScheduleList({ body: input, host }))]).toEqual([JSON.stringify(input), expected]);
    expect(tools.adds.length).toBeGreaterThanOrEqual(5);
    expect(tools.lists.length).toBeGreaterThanOrEqual(10);
  });
});
