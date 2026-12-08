// arra's own plugin-split gate (docs/plugin-split/RECIPE.md section 6, scripts/plugin-split-gate.ts) run on this folder with the old URLs
// and tools: it must exit 0. The gate checks the manifest with arra's loader, the handler exports, the old URLs, file sizes and core imports.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CORE, root } from './helpers.ts';

const gate = join(CORE, 'scripts/plugin-split-gate.ts');

describe.skipIf(!existsSync(gate))('plugin-split gate', () => {
  test('exits 0 with the four old URLs and the two tool names', () => {
    const run = Bun.spawnSync(['bun', gate, root, '--json', '--url', 'GET /api/schedule', '--url', 'POST /api/schedule', '--url', 'PATCH /api/schedule/:id', '--url', 'GET /api/schedule/md',
      '--tool', 'oracle_schedule_add', '--tool', 'oracle_schedule_list'], { cwd: CORE });
    const out = JSON.parse(run.stdout.toString());
    expect(out.checks.filter((c: any) => c.level === 'fail')).toEqual([]);
    expect(run.exitCode).toBe(0);
    expect(out.checks.map((c: any) => c.name)).toEqual(expect.arrayContaining(['loader', 'handlers', 'shims', 'size', 'core-imports', 'tests']));
  });
  test('a URL core served that the manifest dropped would fail it', () => {
    const run = Bun.spawnSync(['bun', gate, root, '--json', '--url', 'DELETE /api/schedule/:id'], { cwd: CORE });
    expect(run.exitCode).toBe(1);
  });
});
