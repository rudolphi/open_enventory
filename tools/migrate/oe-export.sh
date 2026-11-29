#!/bin/sh
# open enventory - export from an existing (old) installation, for the import into a new one
#
#   sh oe-export.sh                 all open enventory databases on this server
#   sh oe-export.sh storage lab2    only these databases
#
# Options: --host HOST --port PORT --user USER (default: localhost, 3306, root), -o FILE
# Password: asked for (root on the server itself often needs none), or OE_DB_PASSWORD=... sh oe-export.sh
#
# Writes ONE file open-enventory-export-<server>-<date>.sql.gz with
#   - the open enventory databases (mysqldump/mariadb-dump, nothing else: no system database)
#   - the password hashes of the open enventory users as comment lines (-- OEUSER ...), so that
#     the users keep their passwords in the new installation
# The old installation is only read, nothing is changed.
# Then copy the file to the new installation and import it there:
#   Linux:   sudo sh install-linux.sh import <file>
#   Windows: in the browser as root, Einstellungen -> Datenmanagement -> Datensicherung einspielen
set -eu

host="localhost"
port=""
user="root"
out=""
dbs=""

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
	case "$1" in
		--host) host="$2"; shift ;;
		--port) port="$2"; shift ;;
		--user) user="$2"; shift ;;
		-o) out="$2"; shift ;;
		-h|--help) sed -n '2,18s/^# \{0,1\}//p' "$0"; exit 0 ;;
		-*) die "unknown option $1" ;;
		*) dbs="$dbs $1" ;;
	esac
	shift
done

client=$(command -v mariadb || command -v mysql || true)
dump=$(command -v mariadb-dump || command -v mysqldump || true)
[ -n "$client" ] && [ -n "$dump" ] || die "mysql/mysqldump (or mariadb/mariadb-dump) not found on this server"

# credentials in a temporary option file (not on the command line, where other users could read them)
cnf=$(mktemp)
chmod 600 "$cnf"
trap 'rm -f "$cnf"' EXIT INT TERM
write_cnf() {
	{
		echo "[client]"
		echo "user=$user"
		if [ -n "${1:-}" ]; then printf 'password="%s"\n' "$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g')"; fi
		echo "host=$host"
		if [ -n "$port" ]; then echo "port=$port"; fi
	} > "$cnf"
}
sql() { "$client" --defaults-extra-file="$cnf" -N -B -e "$1"; }

# root on the server itself often logs in without a password (unix_socket); otherwise ask
write_cnf "${OE_DB_PASSWORD:-}"
if ! sql "SELECT 1" >/dev/null 2>&1; then
	[ -r /dev/tty ] && [ -w /dev/tty ] || die "login as $user failed; give the password in OE_DB_PASSWORD or run the script in a terminal"
	printf 'Password of the database user %s: ' "$user" > /dev/tty
	stty -echo < /dev/tty 2>/dev/null || true
	read -r pw < /dev/tty
	stty echo < /dev/tty 2>/dev/null || true
	printf '\n' > /dev/tty
	write_cnf "$pw"
	sql "SELECT 1" >/dev/null || die "login as $user failed"
fi

# open enventory databases: those with the tables global_settings and person
found=$(sql "SELECT table_schema FROM information_schema.tables WHERE table_name='global_settings' AND table_schema IN (SELECT table_schema FROM information_schema.tables WHERE table_name='person') ORDER BY 1")
[ -n "$found" ] || die "no open enventory database found on this server"
if [ -z "$dbs" ]; then
	dbs=$(printf '%s' "$found" | tr '\n' ' ')
else
	for d in $dbs; do printf '%s\n' "$found" | grep -qx "$d" || die "$d is no open enventory database"; done
fi
echo "databases: $dbs"

# users of these databases and their password hashes
names=""
for d in $dbs; do
	names="$names
$(sql "SELECT DISTINCT username FROM \`$d\`.person WHERE username<>''" || true)"
done
inlist=$(printf '%s\n' "$names" | grep -v '^$' | sort -u | sed "s/'/''/g; s/.*/'&'/" | paste -sd, -)
hashexpr="Password"
if sql "SHOW COLUMNS FROM mysql.user LIKE 'authentication_string'" | grep -q .; then
	if sql "SHOW COLUMNS FROM mysql.user LIKE 'Password'" | grep -q .; then
		hashexpr="IF(authentication_string<>'',authentication_string,Password)"
	else
		hashexpr="authentication_string"
	fi
fi
plugin="''"
sql "SHOW COLUMNS FROM mysql.user LIKE 'plugin'" | grep -q . && plugin="plugin"

server=$(sql "SELECT @@hostname" 2>/dev/null || hostname)
[ -n "$out" ] || out="open-enventory-export-${server}-$(date +%Y-%m-%d_%H%M%S).sql.gz"

{
	echo "-- open enventory export 1"
	echo "-- created: $(date '+%Y-%m-%d %H:%M:%S') on $server, $(sql 'SELECT VERSION()')"
	echo "-- databases: $dbs"
	for d in $dbs; do
		echo "-- version: $d $(sql "SELECT value FROM \`$d\`.global_settings WHERE name='Version'" 2>/dev/null || true)"
	done
	if [ -n "$inlist" ]; then
		sql "SELECT User, Host, $hashexpr, $plugin FROM mysql.user WHERE User IN ($inlist) AND User<>'root'" | while IFS="$(printf '\t')" read -r u h p pl; do
			printf -- '-- OEUSER\t%s\t%s\t%s\t%s\n' "$u" "$h" "$p" "$pl"
		done
	fi
	echo "-- END OEUSERS"
	# shellcheck disable=SC2086
	"$dump" --defaults-extra-file="$cnf" --single-transaction --routines --events --hex-blob --default-character-set=utf8mb4 --databases $dbs
} | gzip > "$out"

gzip -dc "$out" | tail -n 1 | grep -q "Dump completed" || die "the export is incomplete: $out"
echo "export: $out ($(du -h "$out" | cut -f1))"
echo "users with password: $(gzip -dc "$out" | head -n 500 | grep -c '^-- OEUSER' || true)"
echo "next: copy the file to the new installation and import it there (Linux: sudo sh install-docker-linux.sh import <file>)"
