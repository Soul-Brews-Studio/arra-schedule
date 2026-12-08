# arra-schedule

Appointments and events shared across your oracles, as an arra plugin: list, add and update entries over HTTP or MCP, a markdown view of the schedule, and a small Schedule page. It was the `schedule` extension of arra core (the plugin keeps the name `schedule`, so a saved on/off switch carries over). The `schedule` table is core's own: the plugin adopts it in place and every row stays.

## Install

```
maw plugin install Soul-Brews-Studio/arra-schedule
```

Update: `maw plugin update schedule`

No restart: the routes answer and the tools appear as soon as the plugin is in `~/.arra/plugins/schedule`. Not installed means 404, as with `ORACLE_DISABLE_EXTENSION=schedule` before. Needs Bun (the server side opens arra's database with `bun:sqlite`) and an arra with plugin-owned tables (#3132).

## Quick start

Nothing to configure. The page is at `/schedule`; it left the menu bar on 2026-12-05 and waits, unticked, in the Menu editor.

```
ARRA=http://localhost:47778
curl -sL -X POST $ARRA/api/schedule -H 'content-type: application/json' -d '{"date":"tomorrow","event":"Team standup","time":"09:30"}'
curl -sL "$ARRA/api/schedule?from=2026-12-01&to=2026-12-31"
curl -sL -X PATCH $ARRA/api/schedule/1 -H 'content-type: application/json' -d '{"status":"done"}'
curl -sL $ARRA/api/schedule/md
```

| route | answers |
|---|---|
| `GET /api/schedule` | `{ total, events, byDate }`. Query: `date`, `from`, `to`, `filter`, `status` (`pending` default, `done`, `cancelled`, `all`), `limit` (default 50, max 200). No `date`: today to 14 days on. 400 `{ total: 0, events: [], byDate: {}, error }` for a bad limit |
| `POST /api/schedule` | `{ success, id, date, dateRaw, event, time, notes, message }`. Body: `date` and `event` (required), `time`, `notes`, `recurring` (`daily`, `weekly`, `monthly`) |
| `PATCH /api/schedule/:id` | `{ success: true, id }`; 400 `Invalid schedule id`, 404 `Schedule entry not found`. Body: any of `date`, `event`, `time`, `notes`, `recurring`, `status` |
| `GET /api/schedule/md` | the schedule as markdown: for a tenant, its own table; otherwise the file `ψ/inbox/schedule.md` under arra's data folder (404, empty body, when there is none) |

A body or query of the wrong shape is a 422 with core's validation fields in `details.message`. Dates are read as `2026-03-05`, `5 Mar`, `March 5 2026`, `5/3`, `today`, `tomorrow` and Thai months (`28 ก.พ.`); anything unreadable is stored as today.

**MCP tools** (new: in core they were definitions nobody registered): `oracle_schedule_add` (`date`, `event`, `time`, `notes`, `recurring`) and `oracle_schedule_list` (`date`, `from`, `to`, `filter`, `status`, `limit`). They answer what the HTTP routes answer, as text. `oracle_schedule_add` also rewrites `ψ/inbox/schedule.md` from the pending events, as the old handler did.

`arra-cli schedule` and `maw arra schedule` call `GET /api/schedule`; they need nothing from this repo.

## Configuration

| setting | default | |
|---|---|---|
| env `ORACLE_DB_PATH` | `$ORACLE_DATA_DIR/oracle.db` | the database file (arra's own, with the `schedule` table) |
| env `ORACLE_DATA_DIR` | `~/.arra-oracle-v2` | arra's data folder: the database, and `ψ/inbox/schedule.md` |
| env `ARRA_API_TOKEN`, `ARRA_API_KEY` | unset | when set, every route needs `Authorization: Bearer <value>` (see Safety) |
| header `X-Oracle-Tenant` (also `X-Tenant-ID`, `X-Org-Id`, a key from `ORACLE_TENANT_API_KEYS`) | none | which tenant's rows a call sees and writes; none: reads see all rows, writes use `default` |
| env `ORACLE_TENANT_ID` | unset | the tenant of the MCP tools (a tool call carries no header) |

## Safety

- **The plugin checks the token itself.** arra checks `ARRA_API_TOKEN` and `ARRA_API_KEY` in hooks that a plugin route never reaches (measured on the real app: `tests/auth.test.ts`), so without its own check the schedule would be readable and writable with no token on a server that has one. `sc-guard.ts` repeats core's two checks, on reads as well as writes, and answers with core's 401 bodies. It runs before the database is opened or the body is read. When arra runs the hooks for plugin routes (#3152) the file can go.
- **Closed when it cannot run.** A plugin that is not installed, whose `plugin.json` does not parse or whose `index.ts` does not load answers 404 or 500, never an empty list. When the table cannot be adopted the registry shows the plugin `degraded` and every route and tool answers 503 `plugin db not migrated`. A database file that is not there is an error, not a new empty database.
- **PATCH changes six fields.** Only `date`, `event`, `time`, `notes`, `recurring` and `status` (core copies the whole body into the UPDATE, so a body with `tenantId` or `id` could move a row to another tenant).

## Notes

- **While core still has its own schedule extension, core wins.** A fixed core route answers before a plugin route (`src/plugins/runtime-routes.ts`), and core's `/schedule` page is in the Studio build. Start arra with `ORACLE_DISABLE_EXTENSION=schedule` to let the plugin answer; the tools work either way. Once core drops the extension (phase B of #3151, `PHASE-B.md`) nothing is needed.
- **The table is adopted, not created.** `migrations/0000_adopt.sql` is core's DDL (migrations 0005 and 0027) as `IF NOT EXISTS`: on a database that has the table it changes nothing and records itself in `__plugin_schedule_migrations`; the owner row in `plugin_tables` is what changes. Nothing is ever dropped; uninstalling leaves the table and its rows. `tests/adopt.test.ts` runs it on a database built by core's whole journal with the two live rows.
- **What a plugin route does not get from arra today:** the `{ success, data }` wrapper, the no-store and security headers, the ETag and the error envelope are added by hooks that skip plugin routes. The plugin adds the wrapper and the 401/422 envelopes itself; it cannot add the headers. A body that is not JSON is answered by arra with the bare text `Bad Request` (400). Both are pinned as KNOWN GAP tests in `tests/wire.test.ts`.
- **`/api/schedule` is redirected to `/api/v1/schedule`** by arra's fetch chain (308, method kept); every client follows it. The tests ask for `/api/v1/...`.
- **The page** lists the next 60 days grouped by day, adds an event, and marks one done, cancelled or pending. It replaces the stub that pointed at `schedule.buildwithoracle.com` (which does not resolve).
- **Tests that compare with core** (`wire`, `auth`, `tenant`, `adopt`, `tools`, `contract`, `gate`) need a checkout of arra with `node_modules`: `ARRA_CORE=<path>`, default `../arra-oracle-v3`. They skip without it, so a CI must check arra out and fail on a skip. `tests/golden/wire.json` is core's recorded answers (121 requests); `tests/golden.test.ts` replays them on the plugin alone, which is what keeps proving parity after core's routes are gone.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-schedule && cd arra-schedule
just test       # bun test --isolate tests/  (ARRA_CORE=<arra checkout> for the comparison with core)
just check      # parse every file, validate plugin.json, no imports of arra's source
just gate       # arra's plugin-split gate (scripts/plugin-split-gate.ts) on this folder
just install    # copy this checkout to ~/.arra/plugins/schedule
```

`sc-date.ts` is a verbatim copy of core's `parseDate`; keep it that way (a test compares the two). To record the golden file again: `GOLDEN=1 ARRA_CORE=<arra> bun test tests/wire.test.ts`. Files stay at 250 lines or fewer.
