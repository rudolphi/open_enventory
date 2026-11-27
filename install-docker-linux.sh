#!/bin/sh
# open enventory - installation on a Linux server with Docker
#
#   sudo sh install-docker-linux.sh              install or repair open enventory
#   sudo sh install-docker-linux.sh update       back up, pull the new version, restart
#   sudo sh install-docker-linux.sh status       check whether open enventory is running
#   sudo sh install-docker-linux.sh backup       back up the database into backups/
#   sudo sh install-docker-linux.sh import FILE  back up, then import and repair an old database
#                                               (oe-export.sh, mysqldump or phpMyAdmin dump)
#
# Options (import): --replace (replace a database of the same name), --target NAME (dump without
#   database name), --db NAME (only this database from the file)
#
# Options (install):
#   --dir DIR        existing project folder (defaults to the folder containing this script)
#   --lan IP CIDR    listen on IP:8080, allowing only the given IPv4 subnet
#   --port PORT      where the web server listens (default 127.0.0.1:8080 = only this server;
#                    put nginx/Apache with HTTPS in front, see README)
#   --backup-cron    nightly database backup at 02:15 (/etc/cron.d/open-enventory)
#   --yes            do not ask (installs missing Docker packages on Ubuntu)
#
# Uses the local open enventory source folder and offers to install missing packages through APT on Ubuntu.
# No password is generated or stored: on the first visit of the web page the administrator chooses the root
# password in the browser. Builds the container with fresh package metadata and starts it.
set -eu

REPO_HTTPS="https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git"
REPO_SSH="git@gitlab.ruhr-uni-bochum.de:goossl6y/open-enventory.git"

cmd="install"
dir=""
port=""
lan_ip=""
lan_cidr=""
assume_yes=0
backup_cron=0
import_file=""
import_opts=""

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# questions also work with "curl ... | sh" (stdin is the script then)
ask() {
	[ "$assume_yes" = 1 ] && return 0
	[ -r /dev/tty ] || return 1
	printf '%s [y/N] ' "$1" > /dev/tty
	read -r answer < /dev/tty || return 1
	case "$answer" in [yYjJ]*) return 0 ;; *) return 1 ;; esac
}

while [ $# -gt 0 ]; do
	case "$1" in
		install|update|status|backup) cmd="$1" ;;
		import) cmd="import"; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then import_file="$2"; shift; fi ;;
		--replace) import_opts="$import_opts --replace" ;;
		--target|--db) [ $# -ge 2 ] || die "$1 needs a database name"; import_opts="$import_opts $1 $2"; shift ;;
		--dir) [ $# -ge 2 ] || die "--dir needs a folder"; dir="$2"; shift ;;
		--lan) [ $# -ge 3 ] || die "--lan needs the server IPv4 address and allowed subnet"; lan_ip="$2"; lan_cidr="$3"; shift 2 ;;
		--port) [ $# -ge 2 ] || die "--port needs a value, e.g. 127.0.0.1:8080"; port="$2"; shift ;;
		--backup-cron) backup_cron=1 ;;
		--yes|-y) assume_yes=1 ;;
		-h|--help) sed -n '2,/^[^#]/{s/^# \{0,1\}//p;}' "$0"; exit 0 ;;
		*) die "unknown argument: $1 (see --help)" ;;
	esac
	shift
done

dir=${dir:-$(dirname "$0")}
dir=$(CDPATH= cd "$dir" 2>/dev/null && pwd) || die "project folder does not exist"

pkg_install() {
	need_root
	( . /etc/os-release && [ "${ID:-}" = ubuntu ] ) ||
		die "automatic package installation is supported on Ubuntu; install $* with your distribution's package manager"
	apt-get update && apt-get install -y "$@" || die "could not install packages through APT: $*"
}

need_root() {
	[ "$(id -u)" = 0 ] || die "please run with sudo: sudo sh $0 $cmd"
}

check_docker() {
	if ! command -v docker >/dev/null 2>&1; then
		say "Docker is not installed."
		if ask "Install Docker and Compose using Ubuntu's configured APT sources?"; then
			pkg_install docker.io docker-compose-v2
		else
			die "install Docker Engine and Docker Compose first"
		fi
	fi
	docker info >/dev/null 2>&1 || {
		[ "$(id -u)" = 0 ] && die "Docker is installed but not running (systemctl start docker)"
		die "no access to Docker: run with sudo"
	}
	docker compose version >/dev/null 2>&1 || {
		say "The Docker Compose plugin is missing."
		if ask "Install Docker Compose using Ubuntu's configured APT sources?"; then
			pkg_install docker-compose-v2
		else
			die "please install the Docker Compose plugin"
		fi
	}
}

compose() { (cd "$dir" && docker compose "$@"); }

build_and_start() {
	compose build --pull --no-cache
	compose up -d --no-build
}

set_env() { # set_env KEY VALUE in .env, keep everything else
	if grep -q "^$1=" "$dir/.env" 2>/dev/null; then
		tmp="$dir/.env.tmp.$$"
		sed "s|^$1=.*|$1=$2|" "$dir/.env" > "$tmp" && cat "$tmp" > "$dir/.env" && rm -f "$tmp"
	else
		printf '%s=%s\n' "$1" "$2" >> "$dir/.env"
	fi
}

env_value() { sed -n "s/^$1=//p" "$dir/.env" 2>/dev/null | tail -n 1; }

wait_ready() {
	printf 'waiting for the web page'
	i=0
	# asked from inside the container, so neither curl nor wget is needed on the server
	until compose exec -T open-enventory php -r 'exit(@file_get_contents("http://localhost/index.php")===false?1:0);' >/dev/null 2>&1; do
		i=$((i + 1))
		if [ "$i" -gt 90 ]; then
			say ""
			compose logs --tail 30 open-enventory || true
			die "open enventory did not answer within 3 minutes (logs above)"
		fi
		printf '.'
		sleep 2
	done
	say " ok"
}

backup_now() {
	[ -x "$dir/tools/backup.sh" ] || chmod +x "$dir/tools/backup.sh"
	"$dir/tools/backup.sh"
}

install_cron() {
	need_root
	mkdir -p /etc/cron.d
	cat > /etc/cron.d/open-enventory <<CRON
# open enventory: nightly database backup into $dir/backups (install-docker-linux.sh --backup-cron)
15 2 * * * root cd "$dir" && tools/backup.sh >/dev/null
CRON
	chmod 644 /etc/cron.d/open-enventory
	say "nightly backup at 02:15 into $dir/backups (/etc/cron.d/open-enventory)"
}

do_install() {
	[ -f "$dir/compose.yaml" ] && [ -f "$dir/docker/Dockerfile" ] &&
		[ -f "$dir/open_enventory_2026-11-27/index.php" ] ||
		die "open enventory source files are missing in $dir; run from a complete project folder or pass --dir"

	if [ -z "$port$lan_ip$lan_cidr" ] && [ "$assume_yes" = 0 ] && [ -t 0 ]; then
		say "Access: [1] This computer only, [2] Local network (HTTP), [Enter] Keep current/default"
		printf 'Choose access mode: '
		read -r access_mode || access_mode=""
		case "$access_mode" in
			1) port="127.0.0.1:8080" ;;
			2)
				printf 'Server IPv4 address: '
				read -r lan_ip || die "server IPv4 address required"
				printf 'Allowed IPv4 subnet (example: 192.168.1.0/24): '
				read -r lan_cidr || die "allowed subnet required"
				[ -n "$lan_ip" ] && [ -n "$lan_cidr" ] || die "server IPv4 address and subnet required"
				;;
			"") ;;
			*) die "choose 1 or 2" ;;
		esac
	fi
	if [ -n "$lan_ip$lan_cidr" ]; then
		[ -z "$port" ] || die "use either --lan or --port"
		awk -v ip="$lan_ip" -v cidr="$lan_cidr" '
			function ipv4(address, parts, i) {
				if (split(address, parts, /[.]/) != 4) return 0
				for (i = 1; i <= 4; i++)
					if (parts[i] !~ /^[0-9]+$/ || parts[i] > 255) return 0
				return 1
			}
			BEGIN {
				exit !(ipv4(ip) && ip !~ /^0[.]/ &&
					split(cidr, subnet, "/") == 2 && ipv4(subnet[1]) &&
					subnet[2] ~ /^[0-9]+$/ && subnet[2] >= 1 && subnet[2] <= 32)
			}' || die "use a specific server IPv4 address and a valid IPv4 subnet (CIDR)"
		port="$lan_ip:8080"
	fi

	step "Docker"
	check_docker
	say "$(docker --version)"

	step "open enventory in $dir"

	step "settings (.env)"
	umask 077
	touch "$dir/.env"
	chmod 600 "$dir/.env"
	if [ -n "$port" ]; then
		if [ -n "$lan_cidr" ]; then
			set_env OE_LAN_CIDR "$lan_cidr"
		fi
		set_env OE_PORT "$port"
		if [ -z "$lan_cidr" ]; then
			set_env OE_LAN_CIDR ""
		fi
	fi
	umask 022
	port_now=$(env_value OE_PORT)
	port_now=${port_now:-127.0.0.1:8080}

	step "building and starting the container (the first time takes a few minutes)"
	build_and_start
	wait_ready

	if [ "$backup_cron" = 1 ]; then
		step "backup"
		install_cron
	fi

	lan_now=$(env_value OE_LAN_CIDR)
	case "$port_now" in
		127.0.0.1:*|localhost:*) where="http://${port_now} (only on this server)" ;;
		*) where="port ${port_now}" ;;
	esac
	[ -z "$lan_now" ] || where="http://$port_now (allowed subnet: $lan_now)"
	step "done"
	say "open enventory is running: $where"
	if compose exec -T open-enventory test -f /run/oe-setup/secret; then
		say "now:      open the address in a browser and choose the administrator (root) password"
		say "          (not stored anywhere); after the first login data management opens"
		say "          (take over an old installation, sample data, ...)"
	else
		say "log in:   database storage, user root, with the administrator password"
	fi
	case "$port_now" in
		127.0.0.1:*|localhost:*) say "from other computers: put nginx/Apache with HTTPS in front (README, \"Installation auf einem Linux-Server\")" ;;
		*) say "WARNING: reachable from the network without HTTPS; passwords travel unencrypted. Better: --port 127.0.0.1:8080 and HTTPS in front." ;;
	esac
	[ "$backup_cron" = 1 ] || say "backups:  sudo sh $dir/install-docker-linux.sh backup, or nightly with --backup-cron"
	say "update:   sudo sh $dir/install-docker-linux.sh update"
	say "import:   in the browser as root (Datenmanagement), or for large files:"
	say "          sudo sh $dir/install-docker-linux.sh import FILE   (export of an old installation: tools/migrate/oe-export.sh)"
}

ask_text() { # ask_text QUESTION -> answer on stdout
	printf '%s ' "$1" > /dev/tty
	read -r reply < /dev/tty || reply=""
	printf '%s' "$reply"
}

do_import() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	[ -n "$import_file" ] || die "which file? sudo sh install-docker-linux.sh import FILE"
	[ -f "$import_file" ] || die "file not found: $import_file"
	check_docker
	wait_ready
	if compose exec -T open-enventory test -f /run/oe-setup/secret; then
		die "open open enventory in the browser and set the administrator password first"
	fi
	# the repair logs in as root: the administrator password is asked here and not stored
	# (older installations: OE_ROOT_PASSWORD from .env; scripts: OE_DB_PASSWORD in the environment)
	db_password="${OE_DB_PASSWORD:-$(env_value OE_ROOT_PASSWORD)}"
	if [ -z "$db_password" ]; then
		[ -r /dev/tty ] || die "the administrator password is needed: OE_DB_PASSWORD=... sh install-docker-linux.sh import FILE"
		printf 'Administrator (root) password of open enventory: ' > /dev/tty
		stty -echo < /dev/tty 2>/dev/null || true
		read -r db_password < /dev/tty || db_password=""
		stty echo < /dev/tty 2>/dev/null || true
		printf '\n' > /dev/tty
		[ -n "$db_password" ] || die "no password given"
	fi
	step "backup of this installation before the import"
	backup_now
	step "import of $import_file"
	tmp="/tmp/oe-import-$$.$(basename "$import_file" | sed 's/.*\.gz$/sql.gz/; s/.*\.sql$/sql/')"
	compose cp "$import_file" "open-enventory:$tmp" >/dev/null
	opts="$import_opts"
	while :; do
		set +e
		# shellcheck disable=SC2086
		compose exec -T -e OE_DB_PASSWORD="$db_password" open-enventory php /var/www/tools/migrate/oe-import.php "$tmp" --web http://localhost/ $opts
		code=$?
		set -e
		case "$code" in
			3)
				if ask "Replace the existing database of that name? (the backup above keeps the current state)"; then
					opts="$opts --replace"; continue
				fi ;;
			5)
				if [ "$assume_yes" = 0 ] && [ -r /dev/tty ]; then
					name=$(ask_text "The file holds one database without name. Name for it here (letters, digits, _):")
					[ -n "$name" ] && { opts="$opts --target $name"; continue; }
				fi ;;
		esac
		break
	done
	compose exec -T open-enventory rm -f "$tmp" || true
	[ "$code" = 0 ] || die "import not completed (exit code $code); this installation is unchanged or restorable from the backup above"
	say ""
	say "Done. Users log in with their old passwords (new ones are listed above, if any)."
}

do_update() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	check_docker
	step "backup before the update"
	backup_now
	step "new version"
	if [ -d "$dir/.git" ]; then
		origin=$(git -C "$dir" remote get-url origin) || die "no Git remote named origin in $dir"
		case "$origin" in
			"$REPO_HTTPS"|"$REPO_SSH") ;;
			*) die "origin does not point to the open enventory GitLab repository" ;;
		esac
		git -C "$dir" pull --ff-only origin main || die "git pull failed (local changes in $dir?)"
	else
		say "$dir is no git checkout, skipping git pull"
	fi
	step "restart"
	build_and_start
	wait_ready
	say "update done"
}

do_status() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	compose ps
	if compose exec -T open-enventory php -r 'exit(@file_get_contents("http://localhost/index.php")===false?1:0);' >/dev/null 2>&1; then
		say "web page: answers"
	else
		say "web page: does NOT answer"
		exit 1
	fi
}

case "$cmd" in
	install) do_install ;;
	update) do_update ;;
	status) do_status ;;
	backup) [ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"; backup_now ;;
	import) do_import ;;
esac
