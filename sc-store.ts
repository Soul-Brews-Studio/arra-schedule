// The schedule table, in SQL, through ctx.host.db. Copied in meaning from arra-oracle-v3 src/routes/schedule/{list,create,update,md}.ts (drizzle there). The same conditions in the same order, so SQLite plans them alike and ties sort alike.
// Rows come back with the keys drizzle gives them: id, tenantId, date, dateRaw, time, event, notes, recurring, status, createdAt, updatedAt.
import type { HostDb, HostTenant } from './plugin-sdk.d.ts';
import { activeTenant } from './sc-host.ts';

export type Row = {
  id: number; tenantId: string; date: string; dateRaw: string | null; time: string | null; event: string; notes: string | null;
  recurring: string | null; status: string | null; createdAt: number; updatedAt: number;
};
export type ListFilter = { status: string; date?: string; from?: string; to?: string; filter?: string; limit: number };
export type NewRow = { date: string; dateRaw: string; time: string | null; event: string; notes: string | null; recurring: string | null };
/** The fields a PATCH may change; the key `date` also rewrites `date_raw` (the route does that, not the store). */
export type Changes = Partial<Record<'date' | 'dateRaw' | 'event' | 'time' | 'notes' | 'recurring' | 'status', string>>;

const COLUMNS = `id, tenant_id AS tenantId, date, date_raw AS dateRaw, time, event, notes, recurring, status, created_at AS createdAt, updated_at AS updatedAt`;
const COLUMN_OF: Record<keyof Changes, string> = { date: 'date', dateRaw: 'date_raw', event: 'event', time: 'time', notes: 'notes', recurring: 'recurring', status: 'status' };

/** The active tenant narrows reads and owns writes; with none, reads see every row and writes use 'default' (core's tenantIdForWrite). */
export function scheduleStore(db: HostDb, tenant: HostTenant) {
  /** `schedule.tenant_id = ?` with its value, or nothing: first in every WHERE, as core's list put it. */
  const narrow = (): { where: string[]; args: Array<string | number> } => {
    const t = tenant.where('schedule');
    return t.clause ? { where: [t.clause.replace(/^AND\s+/, '')], args: [...t.params] } : { where: [], args: [] };
  };
  return {
    list(f: ListFilter): Row[] {
      const { where, args } = narrow();
      const add = (sql: string, ...values: Array<string | number>) => { where.push(sql); args.push(...values); };
      if (f.status !== 'all') add('status = ?', f.status);
      if (f.date) add('date = ?', f.date);
      else add('date >= ?', f.from!), add('date <= ?', f.to!);
      if (f.filter) add('(event LIKE ? OR notes LIKE ?)', `%${f.filter}%`, `%${f.filter}%`);
      return db.all<Row>(`SELECT ${COLUMNS} FROM schedule WHERE ${where.join(' AND ')} ORDER BY date ASC, time ASC LIMIT ?`, [...args, f.limit]);
    },

    insert(row: NewRow): number {
      const now = Date.now();
      const made = db.run(`INSERT INTO schedule (tenant_id, date, date_raw, time, event, notes, recurring, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`, [tenant.id(), row.date, row.dateRaw, row.time, row.event, row.notes, row.recurring, now, now]);
      return Number(made.lastInsertRowid);
    },

    /** false when no row of this tenant has that id. */
    update(id: number, changes: Changes): boolean {
      const keys = (Object.keys(changes) as Array<keyof Changes>).filter((k) => changes[k] !== undefined);
      const sets = [...keys.map((k) => `${COLUMN_OF[k]} = ?`), 'updated_at = ?'];
      const { where, args } = narrow();
      const sql = `UPDATE schedule SET ${sets.join(', ')} WHERE id = ?${where.length ? ` AND ${where[0]}` : ''}`;
      return db.run(sql, [...keys.map((k) => changes[k]!), Date.now(), id, ...args]).changes > 0;
    },

    /** Every row of the tenant in date order, any status: what GET /api/schedule/md prints. */
    forTenant(id: string): Row[] {
      return db.all<Row>(`SELECT ${COLUMNS} FROM schedule WHERE tenant_id = ? ORDER BY date ASC, time ASC`, [id]);
    },

    /** Pending rows in date order: what the markdown export of oracle_schedule_add prints. */
    pending(): Row[] {
      return db.all<Row>(`SELECT ${COLUMNS} FROM schedule WHERE status = 'pending' ORDER BY date ASC, time ASC`);
    },

    /** The tenant a call runs in, undefined when none. */
    tenantId: (): string | undefined => activeTenant(tenant),
  };
}
