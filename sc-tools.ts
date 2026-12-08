// The two MCP tools, oracle_schedule_add and oracle_schedule_list. In core they are definitions in src/tools/schedule.ts that
// nothing registered ("HTTP-only at /api/schedule/*"); the plugin wires them (the definitions are in plugin.json now: same names,
// descriptions and input schemas). They answer what the HTTP routes answer, as MCP text: the POST body, and the list body.
// Differences from the unwired handlers, all deliberate: the tenant is honoured (ORACLE_TENANT_ID, as arra-forum does), the list
// limit is capped at 200 like the route, and a bad input answers `Error: ...` with isError instead of a throw.
// arra's MCP server answers a throw as `Error: <message>` with isError; a plugin throw would not carry the prefix, so every
// handler catches and answers that itself.
import type { Database } from 'bun:sqlite';
import { parseDate } from './sc-date.ts';
import { defaultWindow, readLimit } from './sc-handlers.ts';
import { exportMarkdown } from './sc-markdown.ts';
import { scheduleStore } from './sc-store.ts';
import { tenantFromArgs } from './sc-tenant.ts';

export type ToolResponse = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
type Ctx = { body?: unknown; args?: unknown[] };
type Args = Record<string, any>;

const text = (value: unknown): ToolResponse => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const fail = (message: string): ToolResponse => ({ content: [{ type: 'text', text: `Error: ${message}` }], isError: true });
const STATUSES = ['pending', 'done', 'cancelled', 'all'];
const RECURRING = ['daily', 'weekly', 'monthly'];
const isText = (v: unknown): v is string => typeof v === 'string';

export function createToolHandlers(open: () => Database) {
  const argsOf = (ctx: Ctx): Args => ((ctx.body ?? ctx.args?.[0]) ?? {}) as Args;

  async function guarded(fn: () => ToolResponse): Promise<ToolResponse> {
    try { return fn(); } catch (error) { return fail(error instanceof Error ? error.message : String(error)); }
  }

  const mcpScheduleAdd = (ctx: Ctx) => guarded(() => {
    const input = argsOf(ctx);
    if (!isText(input.date) || !input.date.trim()) return fail("oracle_schedule_add requires 'date' (non-empty string)");
    if (!isText(input.event) || !input.event.trim()) return fail("oracle_schedule_add requires 'event' (non-empty string)");
    for (const key of ['time', 'notes'] as const) if (input[key] !== undefined && !isText(input[key])) return fail(`'${key}' must be a string`);
    if (input.recurring !== undefined && !RECURRING.includes(input.recurring)) return fail("'recurring' must be daily, weekly or monthly");
    const tenant = tenantFromArgs(input);
    const db = open();
    const store = scheduleStore(db, tenant);
    const date = parseDate(input.date);
    const id = store.insert({ date, dateRaw: input.date, time: input.time || null, event: input.event, notes: input.notes || null, recurring: input.recurring || null });
    // The markdown file is the no-tenant view (GET /api/schedule/md serves it); a tenant has its own view built on demand.
    if (!tenant) exportMarkdown(store.pending());
    return text({ success: true, id, date, dateRaw: input.date, event: input.event, time: input.time || 'TBD', notes: input.notes || '', message: 'Event added to schedule' });
  });

  const mcpScheduleList = (ctx: Ctx) => guarded(() => {
    const input = argsOf(ctx);
    for (const key of ['date', 'from', 'to', 'filter'] as const) if (input[key] !== undefined && !isText(input[key])) return fail(`'${key}' must be a string`);
    if (input.status !== undefined && !STATUSES.includes(input.status)) return fail("'status' must be pending, done, cancelled or all");
    const limit = readLimit(input.limit === undefined ? undefined : String(input.limit));
    if (typeof limit === 'string') return fail(limit);
    const window = defaultWindow();
    const events = scheduleStore(open(), tenantFromArgs(input)).list({
      limit, status: input.status || 'pending', filter: input.filter || undefined,
      date: input.date ? parseDate(input.date) : undefined,
      from: input.from ? parseDate(input.from) : window.from, to: input.to ? parseDate(input.to) : window.to,
    });
    const byDate: Record<string, typeof events> = {};
    for (const ev of events) (byDate[ev.date] ??= []).push(ev);
    return text({
      total: events.length,
      events: events.map((e) => ({ id: e.id, date: e.date, dateRaw: e.dateRaw, time: e.time || 'TBD', event: e.event, notes: e.notes, recurring: e.recurring, status: e.status })),
      byDate,
    });
  });

  return { mcpScheduleAdd, mcpScheduleList };
}
