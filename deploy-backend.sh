#!/usr/bin/env bash
# Deploy the backend: rsync backend/ → /root/ps on the production VM, rebuild
# changed images, restart, and probe the public endpoints.
#
# The VM address is deliberately kept out of this public repo: PS_DEPLOY_SERVER
# (user@host) must be set — a gitignored ./.deploy-backend.env is sourced first
# so plain ./deploy-backend.sh works on the owner's machine, and the Deploy
# backend workflow passes it via a repo secret. Run remotely with
# `npm run deploy-backend` (see scripts/deploy-backend.mjs).
#
# Usage:
#   ./deploy-backend.sh                 # sync + rebuild + restart (data survives)
#   ./deploy-backend.sh --from-scratch  # additionally wipe the ps_pg_data volume
#                                       # so all init scripts re-run (data loss!
#                                       # interactive-only, refused under CI, and
#                                       # refused while the database is not backed up)
#   ./deploy-backend.sh --from-scratch --allow-no-backup   # wipe although it is not
#   ./deploy-backend.sh --no-cache      # pass --no-cache to docker compose build
#
# The remote dir can be overridden for testing:
#   PS_DEPLOY_DIR=/path ./deploy-backend.sh

set -euo pipefail

FROM_SCRATCH=0
ALLOW_NO_BACKUP=0
NO_CACHE=()
for arg in "$@"; do
  case "$arg" in
    --from-scratch) FROM_SCRATCH=1 ;;
    --allow-no-backup) ALLOW_NO_BACKUP=1 ;;
    --no-cache) NO_CACHE+=(--no-cache) ;;
    -h|--help) sed -n '2,/^$/{s/^# \{0,1\}//p}' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg (see --help)" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")"

# owner convenience: gitignored local defaults for PS_DEPLOY_SERVER etc.
if [ -f .deploy-backend.env ]; then
  . ./.deploy-backend.env
fi
SERVER="${PS_DEPLOY_SERVER:?PS_DEPLOY_SERVER (user@host) must be set — see .deploy-backend.env or .github/workflows/deploy-backend.yml}"
REMOTE_DIR="${PS_DEPLOY_DIR:-/root/ps}"

# the destructive mode stays a deliberate, interactive owner action (the read
# prompt below would abort under CI anyway) and, since the nightly backup of
# 22 December 2026, one that needs the database to be backed up — the guard
# with the prompt below
if [ "$FROM_SCRATCH" = 1 ] && [ "${CI:-}" = true ]; then
  echo "error: --from-scratch wipes the production database and is interactive-only — run it over SSH, never from CI" >&2
  exit 2
fi

# must comfortably exceed the db healthcheck's 180s start_period so a
# from-scratch init (initdb + ~20 seed scripts) fits inside the wait
WAIT_TIMEOUT=300

command -v rsync >/dev/null || { echo "error: rsync is required" >&2; exit 1; }

echo "==> syncing backend/ to $SERVER:$REMOTE_DIR"
# --delete keeps the server from accumulating stale files (a drifted
# 11b_seedApfloraExampleData.sql once broke a from-scratch rebuild). The
# excludes protect BOTH sides: local secrets/node_modules are never shipped,
# and rsync never deletes excluded files on the receiver, so the server's
# .env survives --delete. 11b is gitignored (local apf2 dump data) so CI
# deploys never carry it — without the exclude every CI deploy would delete
# it from the server and the next from-scratch rebuild would fail (chart
# subjects reference units seeded only by 11b).
rsync -az --delete \
  --exclude '.env*' \
  --exclude 'node_modules/' \
  --exclude '.DS_Store' \
  --exclude 'db/init/11b_seedApfloraExampleData.sql' \
  backend/ "$SERVER:$REMOTE_DIR/"

# -n keeps this pre-check from stealing stdin — without it a piped answer
# to the --from-scratch prompt below is consumed here and read aborts the
# script under set -e
ssh -n "$SERVER" "test -f $REMOTE_DIR/.env" \
  || { echo "error: $REMOTE_DIR/.env missing on the server — restore it first" >&2; exit 1; }

# An image build checks the seed, but init scripts do not run on an existing
# volume. Refuse to bring a legacy, unrestricted demo back online.
if [ "$FROM_SCRATCH" = 0 ]; then
  preview_guards=$(ssh -n "$SERVER" "docker exec ps_db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d ps -c \"SELECT count(*) FROM pg_constraint WHERE convalidated AND (conrelid,conname) IN (('public.subprojects'::regclass,'public_apflora_abies_only'),('public.subprojects_history'::regclass,'public_apflora_history_abies_only'))\"")
  [[ "$preview_guards" = 2 ]] || { echo 'error: public demo scope not verified; see CLAUDE.md before deploying' >&2; exit 1; }
fi

# Same for the role policies (backend/db/init/31_rolePolicies.sql): without
# them any signed-in user reads every table through PostgREST.
if [ "$FROM_SCRATCH" = 0 ]; then
  role_guards=$(ssh -n "$SERVER" "docker exec ps_db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d ps -c \"SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('projects','subprojects','places','actions','checks','users','project_roles','subproject_roles','place_roles') AND c.relrowsecurity) = 9 AND NOT has_table_privilege('app_user','public.auth_sessions','SELECT') AND EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'role_policies_partition_created')\"")
  [[ "$role_guards" = t ]] || { echo 'error: role policies not applied to the database — apply backend/db/init/31_rolePolicies.sql, see CLAUDE.md' >&2; exit 1; }
fi

# The delete scope of the same file since 22 December 2026. users, accounts,
# messages and the child tables but goal_reports have no write-permission
# trigger: there a delete within the read scope took another member's user
# row, and the cascades removed the login and every project under the user's
# accounts. On these tables the delete policy has to equal the insert
# policy's check. An init file does not run on an existing volume.
if [ "$FROM_SCRATCH" = 0 ]; then
  delete_guards=$(ssh -n "$SERVER" "docker exec ps_db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d ps -c \"WITH scoped AS (SELECT d.polrelid, pg_get_expr(d.polqual, d.polrelid) AS deletes, pg_get_expr(i.polwithcheck, i.polrelid) AS inserts FROM pg_policy d JOIN pg_class c ON c.oid = d.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_policy i ON i.polrelid = d.polrelid AND i.polname = 'insert_in_scope' WHERE n.nspname = 'public' AND d.polname = 'delete_in_scope' AND c.relname IN ('users','accounts','messages','check_taxa','check_quantities','action_taxa','action_quantities','check_report_quantities','action_report_quantities','list_values','wms_service_layers','wfs_service_layers','chart_subjects')) SELECT (SELECT count(*) FROM scoped) = 13 AND NOT EXISTS (SELECT 1 FROM scoped WHERE deletes IS DISTINCT FROM inserts)\"")
  [[ "$delete_guards" = t ]] || { echo 'error: the delete policies of 31_rolePolicies.sql are not applied to the database — a member could delete another user; apply backend/db/init/31_rolePolicies.sql, see CLAUDE.md' >&2; exit 1; }
fi

# The private apflora_migrated project is the owner's alone until the owner
# opens it (step 3 of the apflora plan): whoever holds its account, and
# nobody else, may be in its directory. The shared preview login getting a
# row here would be a path to every private species.
if [ "$FROM_SCRATCH" = 0 ]; then
  private_guards=$(ssh -n "$SERVER" "docker exec ps_db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d ps -c \"SELECT NOT EXISTS (SELECT 1 FROM project_users pu JOIN projects p USING (project_id) LEFT JOIN accounts a ON a.account_id = p.account_id LEFT JOIN users u ON u.user_id = a.user_id WHERE p.project_id = '0195a101-0000-7000-8000-000000000101' AND lower(pu.email) IS DISTINCT FROM lower(coalesce(a.email, u.email)))\"")
  [[ "$private_guards" = t ]] || { echo 'error: apflora_migrated has a member other than its account owner — see CLAUDE.md, apflora plan step 3' >&2; exit 1; }
fi

# The function privileges of 99_closePublicFunctions.sql since 22 December
# 2026. On PostgreSQL 18 the sweep of 18_hardenFunctionPrivileges.sql matched
# nothing: 914 functions in public answered the anonymous role at /rpc without
# a JWT, among them 809 of PostGIS and a SECURITY DEFINER oracle of the app's
# own. A routine made later starts open on that server as well — the default
# privileges change nothing — so the file runs last of the init files, and is
# applied again whenever one was added by hand. Two functions of pg_partman are
# among what the partition role keeps: the worker's own call reaches them, and
# a database that was updated to 5.5.1 leaves them ungranted.
if [ "$FROM_SCRATCH" = 0 ]; then
  function_guards=$(ssh -n "$SERVER" "docker exec ps_db psql -XAt -v ON_ERROR_STOP=1 -U postgres -d ps -c \"SELECT NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema' AND has_function_privilege('web_anon', p.oid, 'EXECUTE')) AND has_function_privilege('app_user', 'public.immutabledate(date)', 'EXECUTE') AND has_function_privilege('oapif_reader', 'public.st_isempty(geometry)', 'EXECUTE') AND has_function_privilege('partman_user', 'partman.run_maintenance(text,boolean,boolean)', 'EXECUTE') AND has_function_privilege('partman_user', 'partman.inherit_parent_properties(text,text,text,text)', 'EXECUTE') AND has_function_privilege('partman_user', 'partman.partman_safe_obj_name(text)', 'EXECUTE')\"")
  [[ "$function_guards" = t ]] || { echo 'error: a routine is executable by the anonymous role, or a role lost what the closure grants it — 99_closePublicFunctions.sql has not been applied to the database; apply backend/db/init/99_closePublicFunctions.sql, see CLAUDE.md' >&2; exit 1; }
fi

echo "==> deploying $(git rev-parse --short HEAD)$(git diff --quiet -- backend/ || echo ' + UNCOMMITTED backend/ changes')"

if [ "$FROM_SCRATCH" = 1 ]; then
  # The nightly backup (backend/db/backup.sh, run by cron through
  # /root/backup/backup.sh) uploads every changed state of the database to
  # nextcloud and keeps the data fingerprint of the last upload in the ps_db
  # container. Wiping the volume is refused while the database's fingerprint
  # differs from it — while something in it is not in nextcloud. Run the backup
  # by hand first (/root/backup/backup.sh on the VM), or pass --allow-no-backup.
  if [ "$ALLOW_NO_BACKUP" = 0 ]; then
    backed_up=$(ssh -n "$SERVER" "docker exec ps_db bash -c '[ -f /sik_data/last.fingerprint ] && [ \"\$(bash /backup.sh fingerprint)\" = \"\$(cat /sik_data/last.fingerprint)\" ] && echo t || echo f'")
    [[ "$backed_up" = t ]] || { echo 'error: the database is not backed up — its data fingerprint differs from the last backup uploaded to nextcloud, or none was ever uploaded; run /root/backup/backup.sh on the VM first, or pass --allow-no-backup' >&2; exit 1; }
  fi
  read -r -p "--from-scratch wipes the production database volume. Continue? [y/N] " answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) echo "aborted" >&2; exit 1 ;;
  esac
  # caddy_data is kept on purpose: wiping it forces re-issuing all TLS certs
  ssh "$SERVER" "cd $REMOTE_DIR && docker compose down --remove-orphans && docker volume rm -f ps_pg_data"
fi

echo "==> building and starting"
ssh "$SERVER" "cd $REMOTE_DIR && docker compose build ${NO_CACHE[@]+"${NO_CACHE[@]}"} && docker compose up -d --force-recreate --wait --wait-timeout $WAIT_TIMEOUT"

echo "==> probing public endpoints"
probe() { # $1 url  $2 expected status  $3 label
  local status
  status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$1") || status=000
  if [ "$status" = "$2" ]; then
    echo "    ok    $3 ($status)"
  else
    echo "    FAIL  $3 (got $status, want $2)" >&2
    FAILED=1
  fi
}
probe https://api.promote-species.app/ 200 "postgrest openapi root"
probe https://auth.promote-species.app/health 200 "auth health"
probe 'https://sync.promote-species.app/v1/shape?table=users' 401 "electric, unauthenticated"
# the OGC API – Features service on its own host: its landing page is public,
# its collections need a credential — a 200 here would make them public
probe https://features.promote-species.app/ 200 "ogc api features, landing page"
probe https://features.promote-species.app/collections 401 "ogc api features, unauthenticated"
[ "${FAILED:-0}" -eq 0 ] || { echo "error: endpoint probes failed" >&2; exit 1; }

echo "==> deploy complete"
