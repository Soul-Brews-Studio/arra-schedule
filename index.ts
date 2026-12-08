// schedule: appointments and events shared across oracles. Three route paths under /api/schedule (the loader mounts a
// route's `path` as written), two MCP tools, and a small page (schedule.mjs). Every handler is a named export; there is
// NO default: the loader falls back to `default` for a handler it cannot find, and for a write route that must be an error.
// The table is core's, adopted through plugin.json "db" (migrations/0000_adopt.sql): the rows stay.
import { openDb } from './sc-db.ts';
import { createHandlers } from './sc-handlers.ts';
import { createToolHandlers } from './sc-tools.ts';

const routes = createHandlers(openDb);
const tools = createToolHandlers(openDb);

export const collection = routes.collection;
export const markdown = routes.markdown;
export const update = routes.update;
export const mcpScheduleAdd = tools.mcpScheduleAdd;
export const mcpScheduleList = tools.mcpScheduleList;
