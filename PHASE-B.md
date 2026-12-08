# PHASE-B: take schedule out of core (issue #3151)

Phase A is this repo: the plugin answers like core's four routes (`tests/wire.test.ts`: 132 cases on the real app, `tests/golden.test.ts`: the same 121 recorded answers replayed on the plugin alone) and wires the two MCP tools core only defined. Core is untouched: no commit in the arra worktree (nothing in core needed to change for phase B to be trivial). Line numbers are core at `9f19e0d1` (branch `delta`). Wave 0 has landed (#3132 tables, #3134 pages, #3135 recipe); #3133 (`ctx.host`) has not, so the plugin opens the database itself (`sc-db.ts`).

Gate in phase A (run on 2026-12-08): `ARRA_CORE=<arra worktree> bun test --isolate tests/` 239 pass, 0 fail (with no checkout: 58 pass, 189 skip); `just check` ok; `just gate` ok with 0 warnings (index entry checked); `bunx tsc` over `index.ts sc-*.ts tests/*.ts` with core's compiler: 0 errors; `bunx tsc --noEmit` in the arra worktree: green. 36 mutation runs on the plugin (a line changed, the tests run, the line restored): 35 caught at once; the one that survived (the 14-day window edge) was closed by two rows on either side of it in `tests/wire.test.ts`, and both variants of it are now caught.

## 0. Answers measured in phase A

- **`:id` through the real loader: works.** `PATCH /api/schedule/:id` is served by the plugin's `update` handler with `params.id`; `PATCH /api/schedule/md` is the path param `md` (400 `Invalid schedule id`) in core and in the plugin; `GET /api/schedule/md` is the static route and wins for GET (`src/plugins/runtime-routes.ts` answers static plugin paths first). Pinned in `tests/wire.test.ts` (patch cases) and `tests/routes.test.ts`.
- **A fixed core route wins over a plugin route.** While `src/extensions/schedule/` exists, the plugin's HTTP routes are shadowed; the tools are not. Tests and a trial run use `ORACLE_DISABLE_EXTENSION=schedule`. The same switch is what proves "off means 404".
- **The token check does not cover plugin routes** (the same finding as arra-federation, `tests/auth.test.ts` CANARY): with `ARRA_API_TOKEN` or `ARRA_API_KEY` set, core answers 401 and a plugin route with no check answers 200. `sc-guard.ts` is a copy of `arra-federation/fed-guard.ts`; it guards **all four routes, reads too** (the schedule is private data, and core guards `GET /api/schedule`). When #3152 lands the canary test turns red on purpose: delete `sc-guard.ts`, its `refusal()` call in `sc-handlers.ts` `gate()`, `tests/guard.test.ts` and the `auth.test.ts` plugin cases. Tell the wave 0 owners (already known from federation).
- **The server redirects `/api/x` to `/api/v1/x` (308, method kept)** in `wrapFetchChain` (`src/middleware/chain.ts`); the tests ask for `/api/v1/...`. A plugin route is reached after the rewrite like a core route; `tests/wire.test.ts` pins the 308 on both sides.
- **A malformed tenant header never reaches a route.** `createTenantFetch` answers 400 first (core and plugin alike), so the plugin's own tenant parse (`sc-tenant.ts`, copied from arra-forum) only matters for the MCP path and for a loader without the fetch layer. The plugin keeps core's order (tenant before schema) so it answers the same either way. Keys (`ORACLE_TENANT_API_KEYS`) and tokens (`ORACLE_TENANT_TOKENS`) are compared in `tests/tenant.test.ts`.
- **Adoption keeps the rows.** `migrations/0000_adopt.sql` is core's final DDL (0005 + 0027) as `IF NOT EXISTS`. `tests/adopt.test.ts` runs the real loader on a database built by core's whole journal with the two live rows: both rows byte for byte, indexes unchanged, `__plugin_schedule_migrations` 1 row, `plugin_tables` owner `schedule`, core's `__drizzle_migrations` untouched, a second boot is a no-op, a database that lost the table is refused. Checked read-only against the live database (`sqlite3 -readonly`, not copied: 5.5 GB): its `schedule` DDL and 3 indexes equal what core's migrations make; 2 rows, ids 1 and 2, `contract-test event`, 2099-01-01, `done`, tenant `default` (test leftovers, as the issue guessed).
- **Live menu row:** `menu_items` has `/schedule`, `Schedule`, group `main`, position 120, enabled, `touched_at` set, no studio. A touched row is never overwritten by the seeder (`unified-menu-seeder.ts`), so the Menu editor keeps it after the move. Confirm on a copy of the live `menu_items` before merging (step 6 below).
- **What a plugin route does not get** (same list as federation): `{ success, data }` (the plugin adds it for the list), no-store and security headers, ETag, `x-api-version`, the error envelope for a body that is not JSON (arra answers the bare text `Bad Request`, 400). Pinned as KNOWN GAP in `tests/wire.test.ts`. The 405 for a wrong method is arra's own and also lists `HEAD` (and `PATCH` for `/md`): status, error and echo are equal.

## 1. Decisions for the owner (recommendation first)

| question | recommendation | where |
|---|---|---|
| Wire `oracle_schedule_add` and `oracle_schedule_list` as MCP tools? | **Yes, built.** In core they were definitions nobody registered ("HTTP-only", `src/tools/index.ts:103-105`). The names are already promised by `tools/maw-plugin/index.ts:173-174` (`tool:`), they cost nothing for anyone who does not install the plugin, and they answer what HTTP answers. To veto: delete the `mcpTools` array in `plugin.json`, the two exports in `index.ts`, `sc-tools.ts`, `tests/tools.test.ts`; the gate then needs no `--tool`. | `plugin.json`, `sc-tools.ts` |
| Does the plugin ship a page? | **Yes, a 61-line DOM page** (`schedule.mjs` + `sc-model.mjs`, 45 lines, tested) at `/schedule`: the next 60 days by day, add, done / cancel / reopen. It replaces the stub that points at `schedule.buildwithoracle.com` (does not resolve). Dropping the page instead means deleting `pages` and `ui` from `plugin.json` and `tests/page.test.ts`, and keeping the catalog entry only. | `plugin.json` pages |
| The tab | Same entry as core's built-in def (`workspace`, `Schedule`, `/schedule`, order 40, hidden): `tests/contract.test.ts` compares it to `BUILTIN_PLUGINS`. Hidden, so installing adds nothing to the bar; it waits unticked in the Menu editor as it does today. | `plugin.json` menu |
| PATCH mass assignment | **Closed on purpose** (see section 5): the plugin sets only the six schema fields. Core spreads the whole body, so `{"tenantId":"other"}` moves a row to another tenant. Worth fixing in core too if it stays a while. | `sc-handlers.ts` `update` |
| `/api/schedule/md` content-type | Kept as core's: the string is labelled `application/json` (measured). A later fix is `text/markdown` in `sc-reply.ts` `text()` and one line in the golden file. | `sc-reply.ts` |
| Plugin name | `schedule`: the catalog name and the extension name, so the saved on/off in `settings.plugin_state` and the Menu editor row carry over. The repo is `arra-schedule`. | |

## 2. Plugin side, before the core PR

- [ ] Create `Soul-Brews-Studio/arra-schedule` (template `arra-plugin-template`, or push this repo's `main` as it is: its history has the phase A commit), tag `v0.1.0`.
- [ ] `arra-plugins/index.json`, sorted by name: `{ "name": "schedule", "repo": "Soul-Brews-Studio/arra-schedule", "provides": ["api", "mcp", "menu", "page"], "description": "Appointments and events shared across oracles: /api/schedule (list, add, update, markdown), the oracle_schedule_add and oracle_schedule_list tools and a Schedule page. Adopts core's schedule table; rows stay.", "minArra": "26.12.8" }`. The gate accepted exactly this entry (`--index`); raise `minArra` to the first tag that has #3132 and #3134 (the current version is `26.12.8-alpha.1041`). `bun check.ts` in arra-plugins: run it after adding.
- [ ] CI: `just check`, `bun test --isolate tests/` with arra checked out at the commit under test and `ARRA_CORE` set; fail on any skip (the core-dependent tests skip quietly by design).
- [ ] When #3133 lands: delete `sc-db.ts` (`openDb`) and read the handle from `ctx.host` in `index.ts` (one line: `createHandlers(openDb)` takes a function); delete `sc-tenant.ts` for `ctx.host.tenant`; the MCP tool tenant then comes from the host too (today only `ORACLE_TENANT_ID`, because arra strips a `tenant` argument before a plugin sees it, as arra-forum found). `sc-markdown.ts` takes the data dir from the host instead of `ORACLE_DATA_DIR`.
- [ ] When #3152 lands: see section 0 (delete `sc-guard.ts`).
- [ ] `timeoutMs`: nothing here comes near the 5 s default (every handler is one small query).
- [ ] Install on a throwaway arra (a free port, not :47790; a temp `ORACLE_DATA_DIR` holding a copy of the 2 rows): 404 on the four paths with the plugin absent and `ORACLE_DISABLE_EXTENSION=schedule`; `just install`; the paths answer with no restart; `GET /api/plugins` lists `schedule` with `provides` `api mcp menu page`; `/schedule` opens and lists; `oracle_schedule_list` is in `tools/list`.
- [ ] Snapshot before the first run with the plugin: `sqlite3 -readonly $DB ".dump schedule" > $DATA/backups/schedule-<date>.sql`, then after: `select count(*), sum(id) from schedule` is `2, 3`.

## 3. Core removals (one PR, after the plugin is tagged and indexed)

Delete (657 lines; `git rm`):
- [ ] `src/routes/schedule/` (6 files, 278 lines)
- [ ] `src/extensions/schedule/` (`extension.ts` 4, `routes.ts` 4)
- [ ] `src/tools/schedule.ts` (345; `tests/build/file-size.test.ts:35` entry goes with it)
- [ ] `frontend/src/pages/Schedule.tsx` (26)
- [ ] `tests/http/schedule/tenant-isolation.test.ts` (124) and `tests/unit/tools/schedule.test.ts` (156): both are ported (`tests/routes.test.ts`, `tests/parse-date.test.ts`)

Edit:
- [ ] `src/extensions/index.ts:7` drop `import schedule`; `:32` drop `schedule` from `BUILTIN_EXTENSIONS` (`memoryConsolidation, entityBackfill, thaiNlp, feed, forum, schedule, ...`)
- [ ] `src/extensions/routes.ts:20` drop `import scheduleRoutes`; `:44` drop `'schedule': scheduleRoutes,`
- [ ] `src/tools/index.ts:103-105` delete the NOTE comment ("schedule_add / schedule_list are NOT wired ...")
- [ ] `src/tools/types.ts:97-111` delete `OracleScheduleAddInput` and `OracleScheduleListInput` (no other user: `rg OracleSchedule src tests cli tools`)
- [ ] `src/db/logistics-schema.ts:49-69` delete the `schedule` block (header comment included); check `index`/`integer` are still used by the other four tables (they are)
- [ ] `src/db/schema.ts:233` and `src/db/drizzle-schema.ts:21`: drop `schedule` from the re-export `{ activityLog, menuItems, schedule, settings, supersedeLog }`
- [ ] `drizzle.config.ts:37` drop `'schedule'` from the table filter, or `db:push` would try to drop the plugin's table. **Migrations 0005, 0011, 0012, 0014, 0027 stay untouched** (the plugin adopts the table they create; a fresh database still gets it)
- [ ] `src/config.ts:77` `SCHEDULE_PATH` and `src/const.ts:11` `SCHEDULE_FILE`: no user left after the deletions (`rg SCHEDULE_PATH SCHEDULE_FILE src`); delete both. `src/vault/path-mapping.ts:20,41` (`ψ/inbox/schedule.md` is a vault rule) **stays**
- [ ] `src/catalog/builtin.ts:93-95` delete the `schedule` def (the plugin supplies the same menu entry); `:89` reword the comment to "Feed left the bar ..."
- [ ] `src/routes/menu/menu-items.ts:17` drop `['/api/schedule', '/schedule']`; `src/openapi/index.ts:26` drop the `schedule` tag text
- [ ] `frontend/src/plugins/pages.tsx:4` drop `import { Schedule }`; `:29` drop the `PLUGIN_PAGES` row `{ plugin: 'schedule', path: 'schedule', element: <Schedule /> }`
- [ ] `frontend/src/components/SidebarLayout.tsx:37` drop `{ path: '/schedule', label: 'Schedule' }` (the History sidebar links a page that is now an install away; the Menu editor is where it is turned on)
- [ ] `scripts/nav-map.ts:21` `OFF_BAR` drops `/schedule` if `tests/build/nav-map.test.ts` says it is stale; `frontend/scripts/check-spacing.mjs:20` drops `'/schedule'` from its page list if the check cannot find the page
- [ ] `AGENTS.md:126` the route cluster list drops `schedule`
- [ ] Leave: `src/menu/frontend.ts:6`, `frontend/shared-ui/src/baked-menu.ts:96-100`, `AppHeader.tsx:54` (the `Schedule` rows with studio `schedule.buildwithoracle.com`: the dead hosted app, a separate question, not this move), `src/db/migrations/*`, `src/plugins/plugin-db.ts:24-27` (`schedule` stays adoptable), `cli/src/plugins/schedule/` and `tools/maw-plugin/index.ts:173-174` (HTTP clients; they keep working because the URLs are the same)
- [ ] Regenerate: `bun scripts/gen-routes.ts` (the folder disappears); `bun scripts/export-openapi.ts` (`docs/openapi.json:1196-1316` loses `/api/schedule*`: plugin routes are not in the spec until the loader documents them, recipe risk R2)

## 4. Tests that pin the old shape

- [ ] `tests/build/route-clusters-mounted.test.ts:60` `REQUIRED_SEGMENTS` drops `'schedule'` (and say why in the PR: removal is a deliberate act)
- [ ] `tests/server/extension-routes.test.ts:1,21,24-29`: the comment, the `'GET /api/schedule'` expectation in the "all on" list, and the `off.has('GET /api/schedule')` line of "forum off" (keep the feed assertions); optional replacement: `paths({}).has('GET /api/schedule')` is false
- [ ] `tests/integration/http-contract/clusters.test.ts:45` delete the `schedule` cluster row
- [ ] `tests/http/input-validation-hardening.test.ts:6,17,51-53`: delete the import, the `.use(scheduleApi)` and the test `rejects malformed schedule create and update bodies` (covered by `tests/wire.test.ts` 422 cases)
- [ ] `tests/http/errors/route-cluster-error-paths.test.ts:14,72`: delete the import and the `schedule` row
- [ ] `tests/build/file-size.test.ts:35` delete the `src/tools/schedule.ts` entry (`GRANDFATHERED` may only shrink)
- [ ] check, do not assume: `tests/build/studio-nav-default.test.ts`, `tests/build/nav-map.test.ts`, `tests/docs/readme-claims.test.ts`, `tests/unit/drizzle-migration.test.ts` (schema against migrations: the table is in migrations only now), `tests/mcp/` (tool counts do not change: the tools were never registered)

## 5. Docs and the RETIRED row

- [ ] `docs/http-api-reference.md:145,161-164`: the four rows say "served by the plugin `schedule`"; the Request column adds "Bearer token when `ARRA_API_TOKEN` or `ARRA_API_KEY` is set"
- [ ] `docs/architecture.md:63`, `docs/API.md:44`, `docs/API-REFERENCE-INDEX.md:48`: drop `routes/schedule` and `/api/schedule*` from the Collaboration row, or say "plugin"
- [ ] History only, leave: `docs/design/*`, `docs/INSTALL-VERIFIED.md:158-160`, `docs/TIMELINE.md`
- [ ] `docs/RETIRED.md`, one row (columns `when | what | stopped | record (restore with) | succeeded by | why`):
  `| <date> | src/routes/schedule/ (4 routes, 278 lines), src/tools/schedule.ts (345), src/extensions/schedule/, built-in def schedule, page Schedule.tsx | removed from core at <commit>; ORACLE_DISABLE_EXTENSION=schedule no longer does anything | git checkout <last-commit-with-it> -- src/routes/schedule src/tools/schedule.ts src/extensions/schedule; the table is untouched, rows stay (snapshot $DATA/backups/schedule-<date>.sql) | Soul-Brews-Studio/arra-schedule <tag> | smallest cluster, nothing else in core reads the table; the page was a stub for an app that does not resolve |`
- [ ] Release notes: `ORACLE_DISABLE_EXTENSION=schedule` is ignored from now on; install the plugin (`maw plugin install Soul-Brews-Studio/arra-schedule`) to get `/api/schedule` back; until then the four paths are 404 and the rows wait in the table (recipe R1).

## 6. Gate for the core PR (from the issue's "Done when")

- [ ] `bunx tsc --noEmit` green in core; `bun run build` (checks `cli`)
- [ ] `bun test --isolate tests/build/ tests/server/ tests/http/plugins/ tests/http/errors/ tests/integration/ tests/unit/server/` and the two folders `tests/http/schedule/`, `tests/unit/tools/` shrink; the plugin: `ARRA_CORE=<core at the removal commit> bun test --isolate tests/` with **0 skip**. At that commit `tests/wire.test.ts`, `tests/auth.test.ts`, `tests/tenant.test.ts` and `tests/contract.test.ts` still pass (they switch core's extension off and never need core's routes); `tests/tools.test.ts` and the parse-date comparison import `src/tools/schedule.ts` and **fail by design**, so first freeze them: the golden file already holds every HTTP answer; for the tools record `handleScheduleAdd` / `handleScheduleList` outputs and the `schedule.md` bytes into `tests/golden/tools.json` from the last core commit that has them, and drop the `core.` comparison. Do this recording before merging the core PR (recipe: `just golden`, not built yet).
- [ ] With the plugin not installed: `GET /api/schedule` 404, `/api/health` no longer lists a `schedule` extension; installed: the four paths answer, `GET /api/plugins` lists `schedule`, `/schedule` opens, turning the plugin off 404s the API
- [ ] Menu: on a copy of the live `menu_items`, `/schedule` is still there, `touched_at` unchanged, still unticked in the Menu editor (migrations 0011 and 0012 touched it)
- [ ] Row count and checksum of `schedule` equal before and after (section 2)
- [ ] Core `src/` drops 278 + 345 + 8 + 26 = 657 lines, plus the schema block (21), the catalog def (3) and the types (15): re-measure with `git ls-files src frontend/src | xargs wc -l` before quoting

## 7. Deliberate differences from core, and known gaps

| | core | plugin | why |
|---|---|---|---|
| unauthenticated request with a bad body, token set | 422 (validation runs before the token hook) | 401 | no validation detail for a caller without the token (same call as federation); `tests/auth.test.ts` pins both |
| PATCH body keys | the whole body goes into the UPDATE (`id`, `tenantId`, `createdAt` can be rewritten) | `date`, `event`, `time`, `notes`, `recurring`, `status` only; `date` also sets `date_raw` | a tenant-crossing write; same answer `{ success, id }`; `tests/routes.test.ts` |
| tools | not registered | `oracle_schedule_add/list`, answering as HTTP does; the list limit is capped at 200; `ORACLE_TENANT_ID` scopes them; bad input is `Error: ...` with `isError` | wired on purpose (section 1); the output text equals the old handlers' for the same input (`tests/tools.test.ts`) |
| database not openable | n/a | the handler throws (loader: 500 `{ ok:false }`), no file is created | a wrong path must not leave an empty `oracle.db` |
| non-JSON body | the error envelope, 400 | the bare text `Bad Request`, 400 | KNOWN GAP, host |
| headers | no-store, security headers, ETag, `x-api-version` | none of them | KNOWN GAP, host (federation lists the same) |
| 405 | `allowedMethods` exact, `application/json` | also `HEAD`, `application/json;charset=utf-8` | host builds it |
| `DATABASE_URL` | honoured by core's config | not read (`ORACLE_DB_PATH`, `ORACLE_DATA_DIR` only) | goes away with `ctx.host` (#3133) |

## 8. Open questions

- Hosted app: `schedule.buildwithoracle.com` is still in three menu lists (section 3, "Leave"). Does the real UI live in ui-oracle? If it does and is meant to come back, the plugin page is a placeholder for it; if not, those rows are dead and can go in their own change.
- Should `arra-cli schedule` get an `add` subcommand now that the tool exists (it only lists)? Not part of this move.
- The two live rows are `contract-test event` leftovers from a contract test that wrote to the live database. Left alone here (read-only rule); a person may want to delete them.
