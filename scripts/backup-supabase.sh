#!/usr/bin/env bash
set -euo pipefail

: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL to a direct or session-pooler PostgreSQL connection URI}"
: "${AGE_RECIPIENT:?Set AGE_RECIPIENT to the age public recipient (age1...)}"

command -v pg_dump >/dev/null 2>&1 || { echo "pg_dump is required" >&2; exit 1; }
command -v age >/dev/null 2>&1 || { echo "age is required" >&2; exit 1; }

umask 077
backup_dir="${BACKUP_DIR:-./backups}"
mkdir -p "$backup_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="${backup_dir%/}/supabase-${stamp}.dump.age"

# Stream pg_dump directly into age. No plaintext dump is written to disk.
pg_dump --format=custom --no-owner --no-acl --dbname="$SUPABASE_DB_URL" \
  | age -r "$AGE_RECIPIENT" -o "$output" -
test -s "$output"
echo "Encrypted backup saved: $output"
