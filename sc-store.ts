// The schedule table, in SQL. Copied in meaning from arra-oracle-v3 src/routes/schedule/{list,create,update,md}.ts (drizzle there,
// bun:sqlite here). The same conditions in the same order, so SQLite plans them alike and ties sort alike.
// Rows come back with the keys drizzle gives them: id, tenantId, date, dateRaw, time, event, notes, recurring, status, createdAt, updatedAt.
import type { Database } from 'bun:sqlite';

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

/** `tenant` undefined: no narrowing on reads, and writes use 'default' (core's tenantIdForWrite). */
export function scheduleStore(db: Database, tenant: string | undefined) {
  return {
    list(f: ListFilter): Row[] {
      const where: string[] = [], args: Array<string | number> = [];
      const add = (sql: string, ...values: Array<string | number>) => { where.push(sql); args.push(...values); };
      if (tenant) add('tenant_id = ?', tenant);
      if (f.status !== 'all') add('status = ?', f.status);
      if (f.date) add('date = ?', f.date);
      else add('date >= ?', f.from!), add('date <= ?', f.to!);
      if (f.filter) add('(event LIKE ? OR notes LIKE ?)', `%${f.filter}%`, `%${f.filter}%`);
      return db.prepare(`SELECT ${COLUMNS} FROM schedule WHERE ${where.join(' AND ')} ORDER BY date ASC, time ASC LIMIT ?`).all(...args, f.limit) as Row[];
    },

    insert(row: NewRow): number {
      const now = Date.now();
      const made = db.prepare(`INSERT INTO schedule (tenant_id, date, date_raw, time, event, notes, recurring, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?) RETURNING id`)
        .get(tenant ?? 'default', row.date, row.dateRaw, row.time, row.event, row.notes, row.recurring, now, now) as { id: number };
      return made.id;
    },

    /** false when no row of this tenant has that id. */
    update(id: number, changes: Changes): boolean {
      const keys = (Object.keys(changes) as Array<keyof Changes>).filter((k) => changes[k] !== undefined);
      const sets = [...keys.map((k) => `${COLUMN_OF[k]} = ?`), 'updated_at = ?'];
      const args: Array<string | number> = [...keys.map((k) => changes[k]!), Date.now(), id];
      if (tenant) args.push(tenant);
      const hit = db.prepare(`UPDATE schedule SET ${sets.join(', ')} WHERE id = ?${tenant ? ' AND tenant_id = ?' : ''} RETURNING id`).get(...args);
      return !!hit;
    },

    /** Every row of the tenant in date order, any status: what GET /api/schedule/md prints. */
    forTenant(id: string): Row[] {
      return db.prepare(`SELECT ${COLUMNS} FROM schedule WHERE tenant_id = ? ORDER BY date ASC, time ASC`).all(id) as Row[];
    },

    /** Pending rows in date order: what the markdown export of oracle_schedule_add prints. */
    pending(): Row[] {
      return db.prepare(`SELECT ${COLUMNS} FROM schedule WHERE status = 'pending' ORDER BY date ASC, time ASC`).all() as Row[];
    },
  };
}
