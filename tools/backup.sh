#!/bin/sh
# Database backup of the Docker setup: all databases, one dated, compressed file.
#   tools/backup.sh                 -> backups/open-enventory-YYYY-MM-DD_HHMMSS.sql.gz
#   tools/backup.sh /srv/backups    -> into another folder
# Restore (overwrites the databases in the file):
#   gunzip -c backups/open-enventory-....sql.gz | docker compose exec -T open-enventory mariadb -u root
# For a nightly backup, e.g. in crontab:  15 2 * * *  cd /srv/open-enventory && tools/backup.sh
set -e
cd "$(dirname "$0")/.."
dir="${1:-backups}"
mkdir -p "$dir"
file="$dir/open-enventory-$(date +%Y-%m-%d_%H%M%S).sql.gz"
# root logs in through the socket inside the container, no password on the command line
docker compose exec -T open-enventory mariadb-dump -u root --all-databases --single-transaction --routines --events \
	| gzip > "$file"
# a dump that ends without the completion line is not complete
if ! gunzip -c "$file" | tail -n 1 | grep -q "Dump completed"; then
	echo "backup incomplete: $file" >&2
	exit 1
fi
echo "$file ($(du -h "$file" | cut -f1))"
