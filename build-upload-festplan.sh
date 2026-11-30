#!/usr/bin/env bash
# Builds the app and uploads it to the Uberspace host: 
# ./build-upload-festplan.sh [--db] [--dry-run] [--skip-checks] [--delete]
#
#   --db           also run the database migrations on the server
#                  (`pnpm db:setup`, asks for confirmation there)
#   --dry-run      build, then only list what rsync would transfer;
#                  nothing is changed on the server
#   --skip-checks  skip lint and typecheck before the build (the build and
#                  the external-URL guard always run)
#   --delete       let rsync delete files in the app directory that are no
#                  longer in the build output (not the .env)
#
# Server settings come from `.deploy.env` (not committed, see `.deploy.env.example`).
# The mail worker (.output/worker.mjs) and config/ (mail.json) go up with the app; if DEPLOY_WORKER_SERVICE is set
# in .deploy.env, that service is stopped and started with the app.
# Order on the server: stop service(s) -> upload -> (migrate) -> start service(s). After a
# failure the service stays stopped on purpose, so the old code never runs against a
# half-migrated database.
set -euo pipefail

cd "$(dirname "$0")"

with_db=false
dry_run=false
run_checks=true
rsync_delete=()

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }

for arg in "$@"; do
  case "$arg" in
    --db) with_db=true ;;
    --dry-run) dry_run=true ;;
    --skip-checks) run_checks=false ;;
    --delete) rsync_delete=(--delete) ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ ! -f .deploy.env ]]; then
  echo "Missing .deploy.env, copy .deploy.env.example and fill it in." >&2
  exit 1
fi
# shellcheck disable=SC1091
source .deploy.env
: "${DEPLOY_HOST:?DEPLOY_HOST is not set in .deploy.env}"
: "${DEPLOY_APP_DIR:?DEPLOY_APP_DIR is not set in .deploy.env}"
: "${DEPLOY_SETUP_DIR:?DEPLOY_SETUP_DIR is not set in .deploy.env}"
: "${DEPLOY_SERVICE:?DEPLOY_SERVICE is not set in .deploy.env}"
DEPLOY_URL="${DEPLOY_URL:-}"
DEPLOY_WORKER_SERVICE="${DEPLOY_WORKER_SERVICE:-}"

for tool in pnpm rsync ssh node; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done
node_major="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "$node_major" != "$(tr -d '[:space:]' < .nvmrc)" ]]; then
  echo "Node $(node -v) does not match .nvmrc ($(cat .nvmrc)); run 'nvm use' first." >&2
  exit 1
fi

step() { printf '\n==> %s\n' "$*"; }
remote() { ssh "$DEPLOY_HOST" "$@"; }

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Warning: the working tree has uncommitted changes; the build uses them as they are." >&2
fi

if $run_checks; then
  step "lint and typecheck"
  pnpm lint
  pnpm typecheck
fi

step "build"
pnpm build
pnpm check:build

# .env lives in the app directory on the server (hard-linked with the one in the setup directory): never touch it,
# not even with --delete. --force lets rsync replace a non-empty directory by a symlink (Nitro's node_modules
# layout changes between builds, e.g. server/node_modules/nostics); it never deletes anything else.
rsync_app=(rsync -a --force --exclude=/.env ${rsync_delete[@]+"${rsync_delete[@]}"} .output/ "$DEPLOY_HOST:$DEPLOY_APP_DIR/")

# The mail config (providers and budgets, no secrets) lives in config/ next to .output/ on the server, not inside it.
rsync_config=(rsync -a ${rsync_delete[@]+"${rsync_delete[@]}"} config/ "$DEPLOY_HOST:$DEPLOY_APP_DIR/config/")

if $dry_run; then
  step "dry run: files rsync would transfer to $DEPLOY_APP_DIR"
  "${rsync_app[@]}" --dry-run --itemize-changes
  "${rsync_config[@]}" --dry-run --itemize-changes
  if $with_db; then
    echo "(--db: the migration files and 'pnpm db:setup' would run on the server too)"
  fi
  exit 0
fi

services=("$DEPLOY_SERVICE")
if [[ -n "$DEPLOY_WORKER_SERVICE" ]]; then
  services+=("$DEPLOY_WORKER_SERVICE")
fi

step "stop ${services[*]}"
remote "systemctl --user stop ${services[*]}"
trap 'echo; echo "FAILED. The service(s) ${services[*]} are still STOPPED. Fix the problem, then run the script again or start them with: ssh $DEPLOY_HOST systemctl --user start ${services[*]}" >&2' ERR

step "upload the build to $DEPLOY_APP_DIR"
"${rsync_app[@]}"
step "upload config/ to $DEPLOY_APP_DIR/config"
"${rsync_config[@]}"

if $with_db; then
  step "upload the migration files to $DEPLOY_SETUP_DIR"
  rsync -a --relative \
    package.json pnpm-lock.yaml \
    scripts/db-setup.mjs scripts/lib/db-setup.mjs \
    server/database/migrations/ \
    "$DEPLOY_HOST:$DEPLOY_SETUP_DIR/"

  step "install production dependencies and migrate the database"
  # -t: db:setup asks for confirmation; bash -lc loads the login profile (node, pnpm on the PATH)
  ssh -t "$DEPLOY_HOST" "bash -lc 'cd $DEPLOY_SETUP_DIR && pnpm install --prod --frozen-lockfile --ignore-scripts && pnpm db:setup'"
fi

step "start ${services[*]}"
remote "systemctl --user start ${services[*]}"
trap - ERR
sleep 3
for service in "${services[@]}"; do
  remote "systemctl --user is-active $service"
done

if [[ -n "$DEPLOY_URL" ]]; then
  step "check $DEPLOY_URL"
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 "$DEPLOY_URL" || true)"
  echo "HTTP $code"
  # 2xx and 3xx (redirects are fine, curl does not follow them) mean the app answers; anything else is a warning
  if [[ ! "$code" =~ ^[23] ]]; then
    echo "Warning: $DEPLOY_URL did not answer with 2xx/3xx; check the logs (festErr)." >&2
    exit 1
  fi
fi

step "done"
