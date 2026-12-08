# PHASE-B: schedule has left core (issue #3151)

Phase A (`ff0e6bc`, `20827aa`) built this plugin beside core; phase B swapped its shims for the host API and took the feature out of
arra. This file records what was done and what is left for a person. The plan it replaces is in git history (`git show 20827aa:PHASE-B.md`).

## Done in this repo (`d8a7059` and the commit after it)

| shim of phase A | now |
|---|---|
| `sc-db.ts` (opened the database itself, `ORACLE_DB_PATH`) | `ctx.host.db`: `plugin.json` `host.needs ["db", "tenant"]`, `host.write ["db"]`; `sc-host.ts` is the one place that reads the host |
| `sc-tenant.ts` (copy of arra's tenant parse, `ORACLE_TENANT_ID` for tools) | `ctx.host.tenant`; over MCP it is the caller's tenant, so the "arra strips the `tenant` argument" blocker is gone (`tests/tools.test.ts` runs a tool inside `runWithTenant`) |
| `sc-guard.ts` (copy of the token check) | removed: arra guards plugin routes (#3152); `tests/auth.test.ts` has a canary that must answer 401 |
| `ORACLE_DATA_DIR` for `ψ/inbox/schedule.md` | two levels above `ctx.host.plugin.dataDir` (`<data folder>/plugins/schedule`) |
| parity tests against core's routes | recorded goldens (see README, Notes), replayed on the plugin alone and on arra's real app |

Also: `sdk: "^0.2.0"`, `LICENSE` (MIT), `plugin-sdk.d.ts` (copied from arra `docs/sdk/`).
`tests/guard.test.ts` and the "database not openable" difference are gone with `sc-db.ts` (the host owns the connection).

Measured before core's copy was removed (arra `delta` at `43983c53`, core's schedule extension on, this plugin loaded beside it):
the host-based plugin answered the same status, content-type and body as core on all 121 requests of `tests/golden/wire.json`
(re-recording gave a byte-identical file), 23 tool tests matched `handleScheduleAdd` and `handleScheduleList` text and the `schedule.md`
bytes, `parseDate` matched on 117 inputs, and the two tenant suites (key, token) matched.

## Deliberate differences from what core answered

| | core | plugin | why |
|---|---|---|---|
| PATCH body keys | the whole body goes into the UPDATE (`id`, `tenantId`, `createdAt` can be rewritten) | `date`, `event`, `time`, `notes`, `recurring`, `status` only; `date` also sets `date_raw` | a tenant-crossing write; same answer `{ success, id }` |
| unauthenticated request with a bad body, token set | 422 (validation ran before the token hook) | 401 (arra checks the token first for a plugin route) | no validation detail for a caller without the token |
| tools | not registered | `oracle_schedule_add/list` answer as HTTP does; list limit capped at 200; the caller's tenant scopes them; bad input is `Error: ...` with `isError` | wired on purpose |
| non-JSON body | the error envelope, 400 | the bare text `Bad Request`, 400 | KNOWN GAP, arra's plugin mount |
| 405 | `allowedMethods` exact | also lists `HEAD` (and `PATCH` for `/md`) | arra builds it for plugin routes |
| `/api/schedule/md` content-type | labelled `application/json` | the same, on purpose | a later fix is `text/markdown` in `sc-reply.ts` and one line in the golden file |

## Left for a person

- Create `Soul-Brews-Studio/arra-schedule`, push, tag. `v0.2.0` is the first tag that needs the host API (`plugin.json` still says `0.1.0`: bump it with the tag).
- `arra-plugins/index.json`, sorted: `{ "name": "schedule", "repo": "Soul-Brews-Studio/arra-schedule", "provides": ["api", "mcp", "menu", "page"], "description": "...", "minArra": "<the first arra with #3133 and #3152>" }`, then `bun check.ts`.
- CI: `just check`, `ARRA_CORE=<arra at that minArra> bun test --isolate tests/`, and fail on any skip.
- The two rows in the live database (`contract-test event`, `2099-01-01`, done) are leftovers of a contract test; a person may want to delete them.
- `schedule.buildwithoracle.com` is still in core's baked menu and header lists (a dead hosted app, a separate question). Core's static menu row for `/schedule` was removed in the core change because the page it pointed at is now a plugin page.
- `arra-cli schedule` only lists; an `add` subcommand now has a tool to call, but it is not part of this move.
