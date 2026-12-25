#!/bin/bash
# dumps the ps database
# encrypts the dump with age BEFORE it leaves this container
# bundles globals + .env as a second encrypted file next to the dump
# prepends the datetime to the filename
# uploads the backup to nextcloud
# prunes the nextcloud folder to the retention scheme (7/4/12/yearly)
# but only if the data fingerprint changed
#
# ported from vermehrung and apf2 on 22 December 2026, where it has run
# nightly since November. cron on the VM runs it through /root/backup/backup.sh
# (the in-repo copy is backend/db/host-backup.sh):
#   docker exec ps_db bash ./backup.sh
# `bash ./backup.sh fingerprint` prints the data fingerprint and does nothing
# else — the question deploy-backend.sh asks before a --from-scratch.
#
# BEWARE: rclone config is expected at /root/.config/rclone/rclone.conf
# it is mounted from the host file /root/backup/rclone.conf, see docker-compose.yml
# the VM's compose .env is mounted read-only at /backup-env/.env for the meta bundle
#
# encryption: only the PUBLIC key lives here — creating backups is all it
# can do, so it is safe to commit. the private key never touches the VM
# or nextcloud (ransomware model: a compromised VM must not decrypt the
# offsite copies): it lives on the notebook (~/.config/age/keys.txt, plus
# Vaultwarden + a printout) — the SAME key as apf2's and vermehrung's
# backups (one key to print, one to keep). decrypt on the notebook with
# `npm run fetchBackup` or `age -d -i ~/.config/age/keys.txt`. if the
# private key is lost, all encrypted backups are garbage — the offline
# copies are part of the system, not optional.
AGE_RECIPIENT="age13cmlq4g2ycefly443zpdlnfx8f6jcn0jlt6zvfm7vkvrm8y6f4aqq7tveg"

DB_NAME="ps"
REMOTE_DIR="nextcloud:Gabriel Software/projekte/promote species/sik"
SIK_DIR=/sik_data

# data fingerprint: deterministic checksum over every base table's
# rows in the public schema: per table the row count plus an
# order-independent sum of per-row md5 hashes (to_jsonb normalizes
# key order, so column order does not matter). the table list is generated
# from the catalog, so tables a later init file adds are covered automatically —
# the partitions of the history tables too, which are base tables of their own.
# error_report is excluded: client-error telemetry changes almost daily
# without real data changing (it stays in the dump itself).
# auth_desktop_devices is excluded for the same reason: a desktop companion
# touches its device row (last_used_at, the sign-in code) whenever it
# connects — across the backups of 22, 24 and 25 December 2026 it was the
# only table that differed while no project data had changed (it stays in
# the dump itself).
# spatial_ref_sys is excluded: postgis' static reference catalog,
# big and never changes.
fingerprint() {
  PGPASSWORD=$POSTGRES_PASSWORD psql -U postgres -h localhost -d "$DB_NAME" -At <<'EOSQL' | md5sum | cut -d' ' -f1
select format(
  'select %L, count(*), coalesce(sum(((''x'' || substr(md5((to_jsonb(t))::text), 1, 16))::bit(64)::bigint)), 0) from public.%I t;',
  c.relname, c.relname
)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname not in ('error_report', 'auth_desktop_devices', 'spatial_ref_sys')
order by c.relname
\gexec
EOSQL
}

if [ "${1:-}" = "fingerprint" ]; then
  fingerprint
  exit $?
fi

FINGERPRINT=$(fingerprint)
if [ -f $SIK_DIR/last.fingerprint ] && [ "$FINGERPRINT" = "$(cat $SIK_DIR/last.fingerprint)" ]; then
  echo "data fingerprint unchanged - not dumping"
  exit 0
fi

TS=$(date +"%Y-%m-%d_%H-%M-%S")
FILENAME="${TS}_ps.backup.age"
META_FILENAME="${TS}_ps.meta.age"

# --- meta bundle: globals + .env, encrypted alongside every dump -------
# roles (with their passwords) plus the VM's compose .env — everything a
# lost-VM restore needs besides the dump itself. Same timestamp prefix as
# the dump, so retention pruning treats them as a pair. Built and uploaded
# FIRST: it is small, so a dead nextcloud fails the run before the
# expensive dump is built.
echo "bundling globals + env..."
STAGE=$SIK_DIR/meta-stage
rm -rf "$STAGE" && mkdir -p "$STAGE"
if ! PGPASSWORD=$POSTGRES_PASSWORD pg_dumpall -U postgres -h localhost --globals-only > "$STAGE/globals.sql"; then
  echo "ERROR: pg_dumpall failed"
  rm -rf "$STAGE"
  exit 1
fi
if [ -f /backup-env/.env ]; then
  cp /backup-env/.env "$STAGE/env"
else
  # degraded, not fatal: the dump is the critical artifact and the env
  # exists elsewhere too (the notebook's copy). but this should not happen —
  # the compose mount is part of the backup.
  echo "WARNING: /backup-env/.env not mounted - env not bundled (see docker-compose.yml)"
fi
if ! tar -C "$STAGE" -cf $SIK_DIR/meta.tmp .; then
  echo "ERROR: tar of meta bundle failed"
  rm -rf "$STAGE" $SIK_DIR/meta.tmp
  exit 1
fi
rm -rf "$STAGE"
if ! age -r "$AGE_RECIPIENT" -o "$SIK_DIR/$META_FILENAME" $SIK_DIR/meta.tmp; then
  echo "ERROR: age encryption of meta bundle failed"
  rm -f $SIK_DIR/meta.tmp "$SIK_DIR/$META_FILENAME"
  exit 1
fi
rm -f $SIK_DIR/meta.tmp
echo "uploading meta bundle..."
if ! rclone copyto "$SIK_DIR/$META_FILENAME" "$REMOTE_DIR/$META_FILENAME" --retries 3; then
  echo "ERROR: meta bundle upload to nextcloud failed"
  rm -f "$SIK_DIR/$META_FILENAME"
  exit 1
fi

# --- the dump itself -----------------------------------------------------
echo "creating dump file..."
PGPASSWORD=$POSTGRES_PASSWORD pg_dump -U postgres -h localhost --file=$SIK_DIR/dump.tmp -Fc -Z9 "$DB_NAME" || {
  echo "ERROR: pg_dump failed"
  rm -f $SIK_DIR/dump.tmp "$SIK_DIR/$META_FILENAME"
  exit 1
}

echo "encrypting dump file..."
if ! age -r "$AGE_RECIPIENT" -o "$SIK_DIR/$FILENAME" $SIK_DIR/dump.tmp; then
  echo "ERROR: age encryption failed"
  rm -f $SIK_DIR/dump.tmp "$SIK_DIR/$META_FILENAME"
  exit 1
fi
rm -f $SIK_DIR/dump.tmp

echo "uploading backup file..."
# BEWARE: the remote name needs to match the one defined in rclone.conf, i.e. nextcloud
# on failure: keep nothing as done — the fingerprint is not replaced, so the next run tries again
if ! rclone copyto "$SIK_DIR/$FILENAME" "$REMOTE_DIR/$FILENAME" --retries 3; then
  echo "ERROR: upload to nextcloud failed"
  rm -f "$SIK_DIR/$FILENAME" "$SIK_DIR/$META_FILENAME"
  exit 1
fi

# only replace the lasts and the fingerprint after a successful upload
rm -f $SIK_DIR/last.backup.age $SIK_DIR/last.meta.age
mv -f "$SIK_DIR/$FILENAME" $SIK_DIR/last.backup.age
mv -f "$SIK_DIR/$META_FILENAME" $SIK_DIR/last.meta.age
echo "$FINGERPRINT" > $SIK_DIR/last.fingerprint
echo "backed up $FILENAME (+ $META_FILENAME)"

# prune the nextcloud folder to the retention scheme (7/4/12/yearly).
# best-effort: the dumps are already safe at this point, so a prune
# failure warns but does not fail the backup (the dead-man's switch
# stays green — check the log for the warning line)
echo "pruning nextcloud folder to retention scheme..."
if ! "$(dirname "$0")/prune-backups.sh"; then
  echo "WARNING: retention pruning failed - run ./prune-backups.sh manually"
fi
