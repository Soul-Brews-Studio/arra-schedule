// plugin.json against index.ts: what the manifest names is exported, nothing else is, the paths and methods are core's. Needs no core.
import { describe, expect, test } from 'bun:test';
import * as plugin from '../index.ts';
import { manifest } from './helpers.ts';

describe('plugin.json against index.ts', () => {
  test('every handler named by a route or a tool is an exported function', () => {
    const handlers = [...manifest.apiRoutes.map((r: any) => r.handler), ...manifest.mcpTools.map((t: any) => t.handler)];
    expect([...handlers].sort()).toEqual(['collection', 'markdown', 'mcpScheduleAdd', 'mcpScheduleList', 'update']);
    for (const h of handlers) expect(typeof (plugin as any)[h]).toBe('function');
  });
  test('index.ts exports only those, and has no default (the loader falls back to `default` for a handler it cannot find)', () => {
    expect(Object.keys(plugin).sort()).toEqual(['collection', 'markdown', 'mcpScheduleAdd', 'mcpScheduleList', 'update']);
    expect('default' in plugin).toBe(false);
  });
  test('the paths and methods are core\'s: GET and POST on the collection, GET md, PATCH :id', () => {
    expect(Object.fromEntries(manifest.apiRoutes.map((r: any) => [r.path, r.methods]))).toEqual({ '/api/schedule': ['GET', 'POST'], '/api/schedule/md': ['GET'], '/api/schedule/:id': ['PATCH'] });
  });
  test('the tools are core\'s two names, the name is the catalog\'s, the menu entry is the hidden one', () => {
    expect(manifest.mcpTools.map((t: any) => t.name)).toEqual(['oracle_schedule_add', 'oracle_schedule_list']);
    expect(manifest).toMatchObject({ name: 'schedule', tier: 'standard', entry: './index.ts' });
    expect(manifest.menu).toEqual([{ section: 'workspace', label: 'Schedule', path: '/schedule', order: 40, hidden: true }]);
  });
  test('no other plugin\'s path: nothing under /api/schedule is a wildcard', () => {
    for (const r of manifest.apiRoutes) expect(r.path).not.toContain('*');
  });
});
