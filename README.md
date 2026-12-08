# arra-schedule

Appointments and events shared across your oracles, as an arra plugin: list, add and update entries over HTTP or MCP, a markdown view of the schedule, and a small Schedule page. It was the `schedule` extension of arra core until #3151 (the plugin keeps the name `schedule`, so a saved on/off switch carries over; `ORACLE_DISABLE_EXTENSION=schedule` does nothing any more: turn the plugin off in the Plugins page instead). The `schedule` table is core's own: the plugin adopts it in place and every row stays.

## Install

```
maw plugin install Soul-Brews-Studio/arra-schedule
```

Update: `maw plugin update schedule`

No restart: the routes answer and the tools appear as soon as the plugin is in `~/.arra/plugins/schedule`. Not installed means 404 with a hint that says where the feature went (`src/catalog/moved.ts` in arra). It asks arra for SDK `^0.2.0` (`ctx.host.db`, `ctx.host.tenant`, #3133), so it needs an arra that has plugin-owned tables (#3132) and the host API; an older arra lists it as `degraded` and does not run it.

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
| env `ARRA_API_TOKEN`, `ARRA_API_KEY` | unset | arra checks them before a plugin route runs (#3152): every route needs `Authorization: Bearer <value>` when one is set |
| header `X-Oracle-Tenant` (also `X-Tenant-ID`, `X-Org-Id`, a key from `ORACLE_TENANT_API_KEYS`) | none | which tenant's rows a call sees and writes; none: reads see all rows, writes use `default`. arra's fetch layer reads it (a malformed header is its 400), the plugin asks `ctx.host.tenant` |
| the tools' tenant | none | the caller's: arra's MCP server strips a `tenant` argument (or reads `ORACLE_TENANT_ID` / the `/mcp` header) and runs the tool inside it |

There is no setting for the database or the data folder: both come from arra (`ctx.host.db` is arra's own connection, limited to the tables this plugin owns; `ψ/inbox/schedule.md` lives in arra's data folder).

## Safety

- **arra checks the token, not the plugin.** Since #3152 the server runs the `ARRA_API_TOKEN` and `ARRA_API_KEY` checks for plugin routes before the handler, reads as well as writes, and adds its security and no-store headers. `tests/auth.test.ts` keeps a canary plugin (a route that checks nothing) that must answer 401: if that ever turns 200, the schedule is open again.
- **Closed when it cannot run.** A plugin that is not installed, whose `plugin.json` does not parse or whose `index.ts` does not load answers 404 or 500, never an empty list. When the table cannot be adopted the registry shows the plugin `degraded` and every route and tool answers 503 `plugin db not migrated`.
- **PATCH changes six fields.** Only `date`, `event`, `time`, `notes`, `recurring` and `status` (core copied the whole body into the UPDATE, so a body with `tenantId` or `id` could move a row to another tenant). The one deliberate difference from what core answered; same response `{ success, id }`.

## Notes

- **The table is adopted, not created.** `migrations/0000_adopt.sql` is core's DDL (migrations 0005 and 0027) as `IF NOT EXISTS`: on a database that has the table it changes nothing and records itself in `__plugin_schedule_migrations`; the owner row in `plugin_tables` is what changes. Nothing is ever dropped; uninstalling leaves the table and its rows. `tests/adopt.test.ts` runs it on a database built by core's whole journal with the two live rows.
- **What a plugin route still does not get from arra:** the `{ success, data }` wrapper (the plugin adds it for the list, and the 401/422 envelopes are arra's or reproduced here), the ETag and `x-api-version`, and the error envelope for a body that is not JSON: arra answers that with the bare text `Bad Request` (400). The last is pinned as a KNOWN GAP test in `tests/wire.test.ts`. The security and no-store headers it does get (#3152).
- **`/api/schedule` is redirected to `/api/v1/schedule`** by arra's fetch chain (308, method kept); every client follows it. The tests ask for `/api/v1/...`.
- **The page** lists the next 60 days grouped by day, adds an event, and marks one done, cancelled or pending. It replaces the stub that pointed at `schedule.buildwithoracle.com` (which does not resolve).
- **The proof that the move changed nothing** is recorded, not live: before core's routes were removed, 121 requests (`tests/golden/wire.json`), the answers of the two tool handlers and the `schedule.md` they wrote (`tests/golden/tools.json`) and `parseDate` over 117 inputs at three clocks (`tests/golden/parse-date.json`) were taken from core. `tests/golden.test.ts` replays all of it on the plugin alone (a fake `ctx.host`, no arra); `tests/wire.test.ts` and `tests/tools.test.ts` replay it on arra's real app and real loader. Those, `auth`, `tenant`, `adopt`, `contract` and `gate` need a checkout of arra with `node_modules` (`ARRA_CORE=<path>`, default `../arra-oracle-v3`) and skip without it, so a CI must check arra out and fail on a skip.
- **The recordings cannot be redone from this repo.** They are core's answers at `43983c53` of arra's `delta` (the last commit that had the routes). To change one, change it by hand and say why in the commit.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-schedule && cd arra-schedule
just test       # bun test --isolate tests/  (ARRA_CORE=<arra checkout> for the comparison with core)
just check      # parse every file, validate plugin.json, no imports of arra's source
just gate       # arra's plugin-split gate (scripts/plugin-split-gate.ts) on this folder
just install    # copy this checkout to ~/.arra/plugins/schedule
```

`sc-date.ts` is a verbatim copy of core's `parseDate`; keep it that way (`tests/parse-date.test.ts` replays core's answers). `plugin-sdk.d.ts` is copied from arra's `docs/sdk/plugin-sdk.d.ts` (generated there; copy it again when `sdk` moves). Files stay at 250 lines or fewer.

Versioning: CalVer `yy.m.d-alpha.HMM`, `just calver` to bump.
