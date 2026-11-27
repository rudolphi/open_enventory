#!/bin/sh
# Database backup: all databases (with the user accounts), one dated, compressed file.
# Works for both installations: in the Docker container (install-docker-linux.sh, compose.yaml) or directly
# on the server (install-native-linux.sh); root logs in through the socket, no password needed.
#   tools/backup.sh                 -> backups/open-enventory-YYYY-MM-DD_HHMMSS.sql.gz
#   tools/backup.sh /srv/backups    -> into another folder
# Restore (overwrites the databases in the file):
#   Docker:  gunzip -c backups/open-enventory-....sql.gz | docker compose exec -T open-enventory mariadb -u root
#   direct:  gunzip -c backups/open-enventory-....sql.gz | sudo mariadb -u root
# For a nightly backup, e.g. in crontab:  15 2 * * *  cd /srv/open-enventory && tools/backup.sh
set -e
cd "$(dirname "$0")/.."
dir="${1:-backups}"
mkdir -p "$dir"
file="$dir/open-enventory-$(date +%Y-%m-%d_%H%M%S).sql.gz"
dump_options="--all-databases --single-transaction --routines --events"
# shellcheck disable=SC2086
if [ -f compose.yaml ] && command -v docker >/dev/null 2>&1 && [ -n "$(docker compose ps -q open-enventory 2>/dev/null)" ]; then
	docker compose exec -T open-enventory mariadb-dump -u root $dump_options | gzip > "$file"
else
	mariadb-dump --protocol=socket -u root $dump_options | gzip > "$file"
fi
# a dump that ends without the completion line is not complete
if ! gunzip -c "$file" | tail -n 1 | grep -q "Dump completed"; then
	echo "backup incomplete: $file" >&2
	exit 1
fi
echo "$file ($(du -h "$file" | cut -f1))"
