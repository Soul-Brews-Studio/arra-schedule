# schedule: appointments and events shared across oracles, for arra. `just` lists the recipes. The same recipe names in every plugin repo.
# ARRA_CORE: a checkout of Soul-Brews-Studio/arra-oracle-v3 with node_modules, new enough to have plugin-owned tables (#3132) and the host API (#3133). Default: ../arra-oracle-v3.
#            The tests that run on arra's real app and loader (wire, auth, tenant, adopt, tools, contract, gate) skip when it is not found.
# ARRA_PLUGINS: where `install` copies; default ~/.arra/plugins.
export ARRA_CORE := env_var_or_default("ARRA_CORE", justfile_directory() + "/../arra-oracle-v3")
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse every server and page file, check plugin.json is JSON, and fail when a file imports arra's source
check:
    bun build --no-bundle index.ts sc-*.ts --outdir /tmp/arra-schedule-check >/dev/null
    for f in *.mjs; do node --check "$f" || exit 1; done
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))'
    ! rg -n "from ['\"](@/|@tools/)" --glob '!tests/**' --glob '*.{ts,mjs}' . || { echo "a plugin never imports arra's source"; exit 1; }
    @echo "ok: files parse, plugin.json is JSON, no core imports"

# every test; the ones that need arra's checkout say "skip" when it is not found (CI must check arra out and fail on a skip)
test:
    bun test --isolate tests/

# arra's plugin-split gate (docs/plugin-split/RECIPE.md section 6) on this folder, with the old URLs and tools
gate:
    cd "$ARRA_CORE" && bun scripts/plugin-split-gate.ts "{{justfile_directory()}}" --url "GET /api/schedule" --url "POST /api/schedule" --url "PATCH /api/schedule/:id" --url "GET /api/schedule/md" --tool oracle_schedule_add --tool oracle_schedule_list

# copy this checkout into arra's plugin folder (a no-op when it already is that folder); arra picks it up without a restart
install:
    #!/usr/bin/env bash
    set -euo pipefail
    dest="{{plugins}}/schedule"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude .github ./ "$dest/"
    echo "installed: $dest (a copy: the loader skips a symlink that leaves the plugins folder)"

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
