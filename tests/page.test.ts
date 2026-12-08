// The page's logic (sc-model.mjs) and its wiring to the plugin's own routes. The DOM part (schedule.mjs) is run against a tiny
// fake document below, so a click really sends the PATCH and the form really sends the POST.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { actionsFor, addBody, groupDays, listPath, localDay, summary } from '../sc-model.mjs';
import { manifest, root } from './helpers.ts';

const now = new Date(2027, 2, 1, 9, 0);   // 1 March 2027, local time

describe('sc-model', () => {
  test('listPath: today to 60 days on, the status, the API\'s own cap of 200; an unknown status falls back to pending', () => {
    expect(listPath({}, now)).toBe('/api/schedule?status=pending&from=2027-03-01&to=2027-04-30&limit=200');
    expect(listPath({ status: 'all', days: 7 }, now)).toBe('/api/schedule?status=all&from=2027-03-01&to=2027-03-08&limit=200');
    expect(listPath({ status: 'zzz' }, now)).toContain('status=pending');
  });
  test('localDay is the browser\'s own day, not UTC', () => { expect(localDay(new Date(2027, 11, 31, 23, 59))).toBe('2027-12-31'); });
  test('groupDays keeps the API order, names today and tomorrow, and survives no events', () => {
    const days = groupDays([{ date: '2027-03-01', id: 1 }, { date: '2027-03-01', id: 2 }, { date: '2027-03-02', id: 3 }, { date: '2027-03-09', id: 4 }], now);
    expect(days.map((d: any) => [d.label, d.date, d.events.length])).toEqual([['today', '2027-03-01', 2], ['tomorrow', '2027-03-02', 1], ['2027-03-09', '2027-03-09', 1]]);
    expect(groupDays(undefined, now)).toEqual([]);
  });
  test('addBody trims, drops blanks, and refuses a form without a date or an event', () => {
    expect(addBody({ date: ' tomorrow ', event: ' standup ', time: '', notes: ' room 2 ' }) as unknown).toEqual({ date: 'tomorrow', event: 'standup', notes: 'room 2' });
    expect(addBody({ date: '', event: 'x' })).toBeNull();
    expect(addBody({ date: 'x', event: '   ' })).toBeNull();
    expect(addBody(undefined)).toBeNull();
  });
  test('actionsFor: a pending event can be finished or cancelled, any other can be reopened', () => {
    expect(actionsFor('pending').map(([to]: string[]) => to)).toEqual(['done', 'cancelled']);
    expect(actionsFor(null).map(([to]: string[]) => to)).toEqual(['done', 'cancelled']);
    expect(actionsFor('done')).toEqual([['pending', 'Reopen']]);
    expect(actionsFor('cancelled')).toEqual([['pending', 'Reopen']]);
  });
  test('summary', () => { expect([summary(0, 'pending'), summary(3, 'pending'), summary(2, 'all'), summary(0, 'all')]).toEqual(['nothing pending', '3 pending', '2 events', 'nothing scheduled']); });
});

describe('the page is declared and talks only to this plugin\'s routes', () => {
  test('plugin.json: one DOM page at /schedule, its module and its sibling both served (pages[].mjs and ui[])', () => {
    expect(manifest.pages).toEqual([{ path: '/schedule', mjs: 'schedule.mjs', kind: 'dom' }]);
    expect(manifest.ui).toEqual(['sc-model.mjs']);
    expect(readFileSync(join(root, 'schedule.mjs'), 'utf8')).toContain("from './sc-model.mjs'");
  });
  test('every URL the page module builds is one plugin.json declares', () => {
    const src = readFileSync(join(root, 'schedule.mjs'), 'utf8') + readFileSync(join(root, 'sc-model.mjs'), 'utf8');
    const urls = [...src.matchAll(/[`'"](\/api\/[^`'"?$]*)/g)].map((m) => m[1].replace(/\/$/, ''));
    expect(new Set(urls)).toEqual(new Set(['/api/schedule']));
    expect(src).toContain('`/api/schedule/${id}`');
    expect(manifest.apiRoutes.map((r: any) => r.path)).toEqual(expect.arrayContaining(['/api/schedule', '/api/schedule/:id']));
  });
  test('the module never sets innerHTML and imports nothing from the Studio', () => {
    const src = readFileSync(join(root, 'schedule.mjs'), 'utf8');
    expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval\(/);
    expect([...src.matchAll(/^import .* from '(.*)'/gm)].map((m) => m[1])).toEqual(['./sc-model.mjs']);
  });
});

// ---- schedule.mjs against a small fake DOM ----
class Node_ { children: Node_[] = []; listeners: Record<string, any> = {}; textContent = ''; className = ''; value = ''; constructor(public tag: string) {}
  append(...k: any[]) { this.children.push(...k.filter((x) => typeof x === 'object')); } replaceChildren(...k: any[]) { this.children = k; } remove() {} reset() {}
  all(): Node_[] { return [this, ...this.children.flatMap((c) => c.all())]; } }
function install() {
  (globalThis as any).document = { createElement: (tag: string) => new Node_(tag) };
  (globalThis as any).FormData = class { constructor(public form: any) {} *[Symbol.iterator]() { yield* Object.entries({ date: 'tomorrow', time: '', event: 'new thing', notes: '' }); } };
}
describe('schedule.mjs on a fake document', () => {
  test('mount loads the list, a button sends the PATCH, the form sends the POST, and both reload', async () => {
    install();
    const page = (await import('../schedule.mjs')).default;
    const calls: any[] = [];
    const host = { title: (t: any) => calls.push(['title', t]), fetchJson: async (path: string, init?: any) => {
      calls.push([init?.method ?? 'GET', path, init?.body]);
      return { total: 1, events: [{ id: 5, date: '2027-03-01', time: '09:00', event: 'standup', notes: null, status: 'pending' }], byDate: {} };
    } };
    const el = new Node_('div');
    const handle = page.mount(el, { el, host }); // as Studio calls it: mount(el, ctx) (arra-oracle-v3#3166)
    await new Promise((r) => setTimeout(r, 5));
    expect(calls[0][0]).toBe('GET');
    expect(calls[0][1]).toContain('/api/schedule?status=pending&from=');
    expect(calls.find((c) => c[0] === 'title')[1]).toMatchObject({ title: 'Schedule', meta: '1 pending' });

    const buttons = el.all().filter((n) => n.tag === 'button' && n.textContent === 'Done');
    expect(buttons).toHaveLength(1);
    (buttons[0] as any).onclick();
    await new Promise((r) => setTimeout(r, 5));
    expect(calls.find((c) => c[0] === 'PATCH')).toEqual(['PATCH', '/api/schedule/5', '{"status":"done"}']);

    const form = el.all().find((n) => n.tag === 'form') as any;
    await form.onsubmit({ preventDefault() {} });
    expect(calls.find((c) => c[0] === 'POST')).toEqual(['POST', '/api/schedule', '{"date":"tomorrow","event":"new thing"}']);
    expect(calls.filter((c) => c[0] === 'GET').length).toBeGreaterThanOrEqual(3);
    handle.dispose();
  });
});
