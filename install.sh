#!/bin/sh
# open enventory - installation on a Linux server with Docker
#
#   sudo sh install.sh                  install (or repair) in /srv/open-enventory
#   sudo sh install.sh update           backup, get the new version, restart
#   sudo sh install.sh status           is it running?
#   sudo sh install.sh backup           database backup into backups/
#   sudo sh install.sh import FILE      take over the database of an old installation (export of
#                                       tools/migrate/oe-export.sh, or a mysqldump / phpMyAdmin dump);
#                                       backup first, then import and repair (update, users, structures)
#
# Options (import): --replace (replace a database of the same name), --target NAME (dump without
#   database name), --db NAME (only this database from the file)
#
# Options (install):
#   --dir DIR        installation folder (default /srv/open-enventory, or the checkout this script is in)
#   --port PORT      where the web server listens (default 127.0.0.1:8080 = only this server;
#                    put nginx/Apache with HTTPS in front, see README)
#   --repo URL       git repository to install from
#   --backup-cron    nightly database backup at 02:15 (/etc/cron.d/open-enventory)
#   --yes            do not ask (installs Docker/git if missing)
#
# What it does: checks Docker and git (offers to install them), gets the code, writes .env with a random
# database root password (once, never overwritten), builds and starts the container, waits until the
# web page answers and prints how to log in. Running it again is harmless.
set -eu

REPO_DEFAULT="https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git"
DIR_DEFAULT="/srv/open-enventory"

cmd="install"
dir=""
port=""
repo="$REPO_DEFAULT"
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
		--port) [ $# -ge 2 ] || die "--port needs a value, e.g. 127.0.0.1:8080"; port="$2"; shift ;;
		--repo) [ $# -ge 2 ] || die "--repo needs a URL"; repo="$2"; shift ;;
		--backup-cron) backup_cron=1 ;;
		--yes|-y) assume_yes=1 ;;
		-h|--help) sed -n '2,26s/^# \{0,1\}//p' "$0" 2>/dev/null || say "see the comment at the top of install.sh"; exit 0 ;;
		*) die "unknown argument: $1 (see --help)" ;;
	esac
	shift
done

# --- where: explicit --dir, else the checkout this script is in, else the default ---
if [ -z "$dir" ]; then
	here=$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)
	if [ -n "$here" ] && [ -f "$here/compose.yaml" ] && [ -f "$here/docker/Dockerfile" ]; then
		dir="$here"
	else
		dir="$DIR_DEFAULT"
	fi
fi

pkg_install() { # best effort with the distribution's package manager
	if command -v apt-get >/dev/null 2>&1; then apt-get update -qq && apt-get install -y -qq "$@"
	elif command -v dnf >/dev/null 2>&1; then dnf install -y -q "$@"
	elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive install "$@"
	elif command -v apk >/dev/null 2>&1; then apk add --quiet "$@"
	else return 1
	fi
}

need_root() {
	[ "$(id -u)" = 0 ] || die "please run with sudo: sudo sh $0 $cmd"
}

check_docker() {
	if ! command -v docker >/dev/null 2>&1; then
		say "Docker is not installed."
		need_root
		if ask "Install Docker now (official script from get.docker.com)?"; then
			command -v curl >/dev/null 2>&1 || pkg_install curl || die "curl is missing"
			curl -fsSL https://get.docker.com | sh
			command -v systemctl >/dev/null 2>&1 && systemctl enable --now docker >/dev/null 2>&1 || true
		else
			die "install Docker Engine with the Compose plugin first: https://docs.docker.com/engine/install/"
		fi
	fi
	docker info >/dev/null 2>&1 || {
		[ "$(id -u)" = 0 ] && die "Docker is installed but not running (systemctl start docker)"
		die "no access to Docker: run with sudo"
	}
	docker compose version >/dev/null 2>&1 || {
		say "The Docker Compose plugin is missing."
		if ask "Install it (docker-compose-plugin)?"; then
			pkg_install docker-compose-plugin || die "please install the Docker Compose plugin"
		else
			die "please install the Docker Compose plugin"
		fi
	}
}

compose() { (cd "$dir" && docker compose "$@"); }

random_password() {
	if command -v openssl >/dev/null 2>&1; then
		openssl rand -hex 20
	else
		head -c 20 /dev/urandom | od -An -tx1 | tr -d ' \n'
	fi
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
# open enventory: nightly database backup into $dir/backups (install.sh --backup-cron)
15 2 * * * root cd "$dir" && tools/backup.sh >/dev/null
CRON
	chmod 644 /etc/cron.d/open-enventory
	say "nightly backup at 02:15 into $dir/backups (/etc/cron.d/open-enventory)"
}

do_install() {
	step "Docker"
	check_docker
	say "$(docker --version)"

	step "open enventory in $dir"
	if [ -f "$dir/compose.yaml" ]; then
		say "already there, using it"
	else
		command -v git >/dev/null 2>&1 || {
			need_root
			if ask "git is missing, install it?"; then pkg_install git || die "please install git"; else die "please install git"; fi
		}
		[ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ] && die "$dir exists and is not empty"
		mkdir -p "$(dirname "$dir")"
		say "git clone $repo"
		git clone --quiet "$repo" "$dir" || die "could not get $repo (for a private project: log in with your GitLab account or a deploy token)"
	fi

	step "settings (.env)"
	umask 077
	touch "$dir/.env"
	chmod 600 "$dir/.env"
	if [ -z "$(env_value OE_ROOT_PASSWORD)" ]; then
		set_env OE_ROOT_PASSWORD "$(random_password)"
		say "new database root password written to $dir/.env"
	else
		say "keeping the existing root password"
	fi
	if [ -n "$port" ]; then
		set_env OE_PORT "$port"
	fi
	umask 022
	port_now=$(env_value OE_PORT)
	port_now=${port_now:-127.0.0.1:8080}

	step "building and starting the container (the first time takes a few minutes)"
	compose up -d --build
	wait_ready

	if [ "$backup_cron" = 1 ]; then
		step "backup"
		install_cron
	fi

	case "$port_now" in
		127.0.0.1:*|localhost:*) where="http://${port_now} (only on this server)" ;;
		*) where="port ${port_now}" ;;
	esac
	step "done"
	say "open enventory is running: $where"
	say "log in:   database storage, user root, password: $(env_value OE_ROOT_PASSWORD)"
	say "          (stored in $dir/.env, readable by root only)"
	say "then:     create users and lab journals in open enventory"
	case "$port_now" in
		127.0.0.1:*|localhost:*) say "from other computers: put nginx/Apache with HTTPS in front (README, \"Installation auf einem Linux-Server\")" ;;
		*) say "WARNING: reachable from the network without HTTPS; passwords travel unencrypted. Better: --port 127.0.0.1:8080 and HTTPS in front." ;;
	esac
	[ "$backup_cron" = 1 ] || say "backups:  sudo sh $dir/install.sh backup, or nightly with --backup-cron"
	say "update:   sudo sh $dir/install.sh update"
	say "import:   sudo sh $dir/install.sh import FILE   (database of an old installation)"

	# an old installation to take over? (only when someone is at the keyboard)
	if [ "$assume_yes" = 0 ] && [ -r /dev/tty ] && ask "Take over the database of an old open enventory installation now?"; then
		step "taking over an old installation"
		say "1. On the OLD server, export the data (only reads, changes nothing there). Copy the script over and run it:"
		say "     scp $dir/tools/migrate/oe-export.sh OLD-SERVER:"
		say "     ssh OLD-SERVER 'sudo sh oe-export.sh'      -> open-enventory-export-....sql.gz"
		say "   A dump made with mysqldump (-A or --databases) or a phpMyAdmin export works as well; users then"
		say "   only keep their passwords if the dump contains the system database mysql."
		say "2. Copy that file to this server, e.g.  scp OLD-SERVER:open-enventory-export-*.sql.gz /tmp/"
		say "   Tables (containers as CSV/tab-separated) are imported later in open enventory: as root, Settings > Import."
		printf 'Path of the file on this server (empty = later with "install.sh import FILE"): ' > /dev/tty
		read -r import_file < /dev/tty || import_file=""
		if [ -n "$import_file" ]; then do_import; fi
	fi
}

ask_text() { # ask_text QUESTION -> answer on stdout
	printf '%s ' "$1" > /dev/tty
	read -r reply < /dev/tty || reply=""
	printf '%s' "$reply"
}

do_import() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	[ -n "$import_file" ] || die "which file? sudo sh install.sh import FILE"
	[ -f "$import_file" ] || die "file not found: $import_file"
	check_docker
	wait_ready
	step "backup of this installation before the import"
	backup_now
	step "import of $import_file"
	tmp="/tmp/oe-import-$$.$(basename "$import_file" | sed 's/.*\.gz$/sql.gz/; s/.*\.sql$/sql/')"
	compose cp "$import_file" "open-enventory:$tmp" >/dev/null
	opts="$import_opts"
	while :; do
		set +e
		# shellcheck disable=SC2086
		compose exec -T open-enventory php /var/www/tools/migrate/oe-import.php "$tmp" --web http://localhost/ $opts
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
		git -C "$dir" pull --ff-only || die "git pull failed (local changes in $dir?)"
	else
		say "$dir is no git checkout, skipping git pull"
	fi
	step "restart"
	compose up -d --build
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
