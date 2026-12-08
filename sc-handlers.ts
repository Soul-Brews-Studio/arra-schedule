// The four schedule routes as handlers. Copied in meaning from arra-oracle-v3 src/routes/schedule/{list,create,update,md}.ts.
// Each answers with a Response so the status and the bytes match core (a thrown error would become { ok:false, error } 500).
// Order of checks: the token (the plugin's own, sc-guard.ts), the tenant header (400), the schema (422), then the route.
// `open` is where the database comes from (sc-db.ts today, ctx.host.db later).
import type { Database } from 'bun:sqlite';
import { parseDate, fmt } from './sc-date.ts';
import { refusal } from './sc-guard.ts';
import { readScheduleFile, tenantMarkdown } from './sc-markdown.ts';
import { reply, standard, text } from './sc-reply.ts';
import { scheduleStore, type Changes } from './sc-store.ts';
import { tenantFromHeaders } from './sc-tenant.ts';
import { CREATE, LIST, UPDATE, refuse, validationResponse, type Shape } from './sc-validate.ts';

export type Ctx = { request?: Request; params?: Record<string, string>; query?: Record<string, string>; body?: unknown };

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/** The limit, or the sentence core answers with when it is not an integer from 1 up. */
export function readLimit(value?: string): number | string {
  if (value === undefined) return DEFAULT_LIMIT;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1) return `limit must be an integer between 1 and ${MAX_LIMIT}`;
  return Math.min(limit, MAX_LIMIT);
}

/** The default window of a list: today (UTC) to 14 days on. */
export function defaultWindow(): { from: string; to: string } {
  const to = new Date();
  to.setDate(to.getDate() + 14);
  return { from: fmt(new Date()), to: fmt(to) };
}

export function createHandlers(open: () => Database) {
  /** What stops a request before its route runs: the token, a bad tenant header, the schema. Else the store for its tenant.
   *  On the real server the tenant header is judged even earlier, by the fetch layer (src/middleware/tenant.ts createTenantFetch), so a bad
   *  one is a 400 before the schema is looked at; the plugin keeps that order so it answers the same without the layer too. */
  function gate(ctx: Ctx, shape: Shape | null, value?: unknown) {
    const denied = refusal(ctx.request);
    if (denied) return { response: denied };
    let tenant: string | undefined;
    try {
      tenant = ctx.request ? tenantFromHeaders(ctx.request.headers) : undefined;
    } catch (error) {
      return { response: reply({ success: false, error: error instanceof Error ? error.message : String(error) }, 400) };
    }
    const bad = shape ? refuse(shape, value) : null;
    if (shape && bad) return { response: validationResponse(shape, value, bad, ctx.request) };
    // Outside the try: a database that cannot be opened is the server's fault, not a 400; the loader answers a throw as 500 { ok:false }.
    return { store: scheduleStore(open(), tenant), tenant };
  }

  function list(ctx: Ctx): Response {
    const query = ctx.query ?? {};
    const g = gate(ctx, LIST, query);
    if (!g.store) return g.response;
    const limit = readLimit(query.limit);
    if (typeof limit === 'string') return reply({ success: false, error: limit, total: 0, events: [], byDate: {} }, 400);
    const window = defaultWindow();
    const events = g.store.list({
      limit, status: query.status || 'pending', filter: query.filter || undefined,
      date: query.date ? parseDate(query.date) : undefined,
      from: query.from ? parseDate(query.from) : window.from,
      to: query.to ? parseDate(query.to) : window.to,
    });
    const byDate: Record<string, typeof events> = {};
    for (const event of events) (byDate[event.date] ??= []).push(event);
    return standard({
      total: events.length,
      events: events.map((e) => ({ id: e.id, date: e.date, dateRaw: e.dateRaw, time: e.time || 'TBD', event: e.event, notes: e.notes, recurring: e.recurring, status: e.status })),
      byDate,
    });
  }

  function create(ctx: Ctx): Response {
    const g = gate(ctx, CREATE, ctx.body);
    if (!g.store) return g.response;
    const data = (ctx.body ?? {}) as Record<string, any>;
    const date = parseDate(data.date);
    const id = g.store.insert({ date, dateRaw: data.date, time: data.time || null, event: data.event, notes: data.notes || null, recurring: data.recurring || null });
    return reply({ success: true, id, date, dateRaw: data.date, event: data.event, time: data.time || 'TBD', notes: data.notes || '', message: 'Event added to schedule' });
  }

  function update(ctx: Ctx): Response {
    const g = gate(ctx, UPDATE, ctx.body);
    if (!g.store) return g.response;
    const id = Number(ctx.params?.id);
    if (!(Number.isSafeInteger(id) && id > 0)) return reply({ success: false, error: 'Invalid schedule id' }, 400);
    const data = (typeof ctx.body === 'object' && ctx.body !== null ? ctx.body : {}) as Record<string, string>;
    // Only the six fields the schema names. Core spreads the whole body into the UPDATE, so a body with `tenantId`, `id`
    // or `createdAt` could rewrite those columns: a deliberate difference (PHASE-B.md, "Deliberate differences").
    const changes: Changes = {};
    for (const key of ['event', 'time', 'notes', 'recurring', 'status'] as const) if (key in data) changes[key] = data[key];
    if (typeof data.date === 'string') { changes.date = parseDate(data.date); changes.dateRaw = data.date; }
    if (!g.store.update(id, changes)) return reply({ success: false, error: 'Schedule entry not found' }, 404);
    return reply({ success: true, id });
  }

  function markdown(ctx: Ctx): Response {
    const g = gate(ctx, null);
    if (!g.store) return g.response;
    if (g.tenant) return text(tenantMarkdown(g.tenant, g.store.forTenant(g.tenant)));
    const file = readScheduleFile();
    return file === null ? new Response('', { status: 404, headers: { 'content-type': 'application/json' } }) : text(file);
  }

  /** GET and POST share one path; the loader gives both to one handler and the request says which. */
  const collection = (ctx: Ctx): Response => (ctx.request?.method.toUpperCase() === 'POST' ? create(ctx) : list(ctx));

  return { collection, list, create, update, markdown };
}
