// schedule: appointments and events shared across oracles. Three route paths under /api/schedule (the loader mounts a
// route's `path` as written), two MCP tools, and a small page (schedule.mjs). Every handler is a named export; there is
// NO default: the loader falls back to `default` for a handler it cannot find, and for a write route that must be an error.
// The table is core's, adopted through plugin.json "db" (migrations/0000_adopt.sql): the rows stay. The database and the tenant
// are ctx.host.db and ctx.host.tenant (plugin.json "host"); the token check and the tenant header are the server's.
export { collection, markdown, update } from './sc-handlers.ts';
export { mcpScheduleAdd, mcpScheduleList } from './sc-tools.ts';
