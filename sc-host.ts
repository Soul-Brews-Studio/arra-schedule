// What the schedule asks of ctx.host (plugin.json: host.needs ["db", "tenant"], host.write ["db"]), in one place.
// `db` is core's connection, limited to the tables this plugin owns (the schedule table, adopted from core). `tenant` is the tenant the
// server resolved for the request (the fetch layer answered a bad header with 400 before any route) or, over MCP, the caller's.
import { join, resolve } from 'node:path';
import type { HostDb, HostTenant, PluginHost } from './plugin-sdk.d.ts';

export type Scope = { db: HostDb; tenant: HostTenant };

/** The two members the plugin cannot run without; a host built from another manifest throws here, not deep in a query. */
export function scopeOf(host: PluginHost | undefined): Scope {
  if (!host?.db || !host.tenant) throw new Error('schedule needs ctx.host.db and ctx.host.tenant (plugin.json host.needs)');
  return { db: host.db, tenant: host.tenant };
}

/** The tenant a request or tool call runs in, or undefined when there is none (reads are then not narrowed, writes use `default`). */
export function activeTenant(tenant: HostTenant): string | undefined {
  return tenant.where('schedule').params[0];
}

/** arra's data folder. `host.plugin.dataDir` is `<data folder>/plugins/schedule`, so two levels up; ψ/inbox/schedule.md lives in the data folder (the vault rule). */
export function dataRoot(host: PluginHost): string {
  return resolve(host.plugin.dataDir, '..', '..');
}

export const schedulePath = (host: PluginHost): string => join(dataRoot(host), 'ψ/inbox/schedule.md');
