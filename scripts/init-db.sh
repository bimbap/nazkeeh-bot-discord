#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$BOT_DIR/../.." && pwd)"
DB_ENV="$REPO_ROOT/database/.env"
SCHEMA_FILE="$BOT_DIR/schema.sql"

if [ ! -f "$DB_ENV" ]; then
  echo "ERROR: Missing $DB_ENV" >&2
  exit 1
fi

if [ ! -f "$SCHEMA_FILE" ]; then
  echo "ERROR: Missing $SCHEMA_FILE" >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: psql not found. Run /root/altare/scripts/bootstrap.sh first." >&2
  exit 1
fi

sed -i 's/\r$//' "$DB_ENV"
chmod 600 "$DB_ENV"

set -a
# shellcheck source=/dev/null
source "$DB_ENV"
set +a

if [ -z "${DB_POSTGRESDB_PASSWORD:-}" ] || [[ "$DB_POSTGRESDB_PASSWORD" == \<* ]]; then
  echo "ERROR: DB_POSTGRESDB_PASSWORD is not configured in $DB_ENV" >&2
  exit 1
fi

export PGPASSWORD="$DB_POSTGRESDB_PASSWORD"
export PGSSLMODE="require"

echo "Applying discord_bot schema to $DB_POSTGRESDB_DATABASE at $DB_POSTGRESDB_HOST:$DB_POSTGRESDB_PORT..."
psql \
  -h "$DB_POSTGRESDB_HOST" \
  -p "${DB_POSTGRESDB_PORT:-5432}" \
  -U "$DB_POSTGRESDB_USER" \
  -d "$DB_POSTGRESDB_DATABASE" \
  -v ON_ERROR_STOP=1 \
  -f "$SCHEMA_FILE"

psql \
  -h "$DB_POSTGRESDB_HOST" \
  -p "${DB_POSTGRESDB_PORT:-5432}" \
  -U "$DB_POSTGRESDB_USER" \
  -d "$DB_POSTGRESDB_DATABASE" \
  -t -A \
  -c "SELECT 'warnings=' || (SELECT COUNT(*) FROM discord_bot.warnings) || ' guild_settings=' || (SELECT COUNT(*) FROM discord_bot.guild_settings) || ' user_levels=' || (SELECT COUNT(*) FROM discord_bot.user_levels) || ' level_roles=' || (SELECT COUNT(*) FROM discord_bot.level_roles) || ' xp_ignored_channels=' || (SELECT COUNT(*) FROM discord_bot.xp_ignored_channels) || ' custom_replies=' || (SELECT COUNT(*) FROM discord_bot.custom_replies) || ' afk_users=' || (SELECT COUNT(*) FROM discord_bot.afk_users) || ' temp_vc=' || (SELECT COUNT(*) FROM discord_bot.temp_voice_channels) || ' polls=' || (SELECT COUNT(*) FROM discord_bot.polls) || ' giveaways=' || (SELECT COUNT(*) FROM discord_bot.giveaways);"

echo "discord_bot schema ready."
