#!/bin/sh
# open enventory - installation on a Linux server with Docker
#
#   sudo sh install-docker-linux.sh              install open enventory; where it is installed already, asks:
#                                               update (default), change the settings, status or cancel
#   sudo sh install-docker-linux.sh install      install (or repair, change the access) without asking that
#   sudo sh install-docker-linux.sh update       back up, get the new version, restart
#   sudo sh install-docker-linux.sh status       is open enventory running?
#   sudo sh install-docker-linux.sh backup       back up the database into backups/
#   sudo sh install-docker-linux.sh import FILE  back up, then import and repair an old database
#                                               (tools/migrate/oe-export.sh, mysqldump or phpMyAdmin dump)
#
# Options (install):
#   --lan IP CIDR    access from the local network, e.g. --lan 192.168.1.20 192.168.1.0/24
#                    (normally detected and offered)
#   --port PORT      where the web server listens, e.g. 127.0.0.1:8080 (only this server)
#   --backup-cron    nightly database backup at 02:15 (/etc/cron.d/open-enventory)
#   --yes            no questions (keeps the current access setting, default: only this server)
#   --dir DIR        project folder (default: the folder of this script)
# Options (import): --replace (replace a database of the same name), --target NAME (dump without database
#   name), --db NAME (only this database from the file)
#
# The installation asks one question (who uses open enventory), installs and starts Docker if needed (Ubuntu:
# APT), builds and starts the container. Details go to install.log. No password is generated or stored: the
# administrator chooses it on the first visit of the web page.
set -eu

# The repository: Felix Rudolphi's on GitHub; checkouts from the group's earlier GitLab at the RUB update too.
REPO_HTTPS="https://github.com/rudolphi/open_enventory.git"
REPO_SSH="git@github.com:rudolphi/open_enventory.git"
REPO_OLD_HTTPS="https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git"
REPO_OLD_SSH="git@gitlab.ruhr-uni-bochum.de:goossl6y/open-enventory.git"

cmd="install"
cmd_given=0
dir=""
port=""
lan_ip=""
lan_cidr=""
assume_yes=0
backup_cron=0
import_file=""
import_opts=""

# German for German systems, English otherwise
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in de*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }

say() { printf '%s\n' "$*"; }
# The command to tell users: install-linux.sh (which passes on to this script) when it is there.
me() { if [ -f "${dir:-.}/install-linux.sh" ]; then printf '%s' "${dir:-.}/install-linux.sh"; else printf '%s' "$0"; fi; }
die() { printf '\n%s %s\n' "$(t "Fehler:" "Error:")" "$*" >&2; exit 1; }

# questions also work with "curl ... | sh" (stdin is the script then)
interactive() { [ "$assume_yes" = 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]; }
ask() {
	[ "$assume_yes" = 1 ] && return 0
	interactive || return 1
	printf '%s [%s] ' "$1" "$(t "j/N" "y/N")" > /dev/tty
	read -r answer < /dev/tty || return 1
	case "$answer" in [yYjJ]*) return 0 ;; *) return 1 ;; esac
}
ask_text() { # ask_text QUESTION -> answer on stdout
	printf '%s ' "$1" > /dev/tty
	read -r reply < /dev/tty || reply=""
	printf '%s' "$reply"
}

while [ $# -gt 0 ]; do
	case "$1" in
		install|update|status|backup) cmd="$1"; cmd_given=1 ;;
		import) cmd="import"; cmd_given=1; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then import_file="$2"; shift; fi ;;
		--replace) import_opts="$import_opts --replace" ;;
		--target|--db) [ $# -ge 2 ] || die "$1 needs a database name"; import_opts="$import_opts $1 $2"; shift ;;
		--dir) [ $# -ge 2 ] || die "--dir needs a folder"; dir="$2"; shift ;;
		--lan) [ $# -ge 3 ] || die "--lan needs the server IPv4 address and the allowed subnet"; lan_ip="$2"; lan_cidr="$3"; shift 2 ;;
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
log="$dir/install.log"

need_root() {
	[ "$(id -u)" = 0 ] || die "$(t "bitte mit sudo starten:" "please run with sudo:") sudo sh $(me) $cmd"
}

# run a step quietly: one line with the label, dots while it runs, the details in install.log;
# on an error the last lines of the log are shown
run_step() {
	label=$1; shift
	printf '%s ' "$label"
	printf '\n===== %s: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$label" >> "$log"
	"$@" >> "$log" 2>&1 &
	pid=$!
	while kill -0 "$pid" 2>/dev/null; do
		printf '.'
		sleep 3
	done
	if wait "$pid"; then
		say " $(t "fertig" "done")"
	else
		say " $(t "FEHLER" "FAILED")"
		say ""
		tail -n 60 "$log" | tr -d '\r' | grep -v '^[[:space:]]*$' | tail -n 12 | sed 's/^/    /'
		say ""
		say "$(t "Was schiefgelaufen ist, steht im Log:" "What went wrong is in the log:") $(log_link)"
		say "    sudo less +G $log"
		exit 1
	fi
}
# the log as a link that a click opens (terminals with OSC 8 links; over SSH use the less command)
log_link() {
	if [ -t 1 ]; then
		printf '\033]8;;file://%s%s\033\\%s\033]8;;\033\\' "$(hostname 2>/dev/null)" "$log" "$log"
	else
		printf '%s' "$log"
	fi
}

pkg_install() {
	need_root
	( . /etc/os-release && [ "${ID:-}" = ubuntu ] ) ||
		die "$(t "automatische Installation nur unter Ubuntu; bitte installieren:" "automatic installation only on Ubuntu; please install:") $*"
	apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
}
start_docker() {
	if command -v systemctl >/dev/null 2>&1; then systemctl enable --now docker; else service docker start; fi
}

# this is the Docker installation: missing Docker parts are installed and Docker is started without asking
check_docker() {
	if ! command -v docker >/dev/null 2>&1; then
		run_step "$(t "Docker wird installiert" "Installing Docker")" pkg_install docker.io docker-compose-v2
	fi
	if ! docker info >/dev/null 2>&1; then
		need_root
		run_step "$(t "Docker wird gestartet" "Starting Docker")" start_docker
		docker info >/dev/null 2>&1 || die "$(t "Docker startet nicht (systemctl status docker)" "Docker does not start (systemctl status docker)")"
	fi
	if ! docker compose version >/dev/null 2>&1; then
		run_step "$(t "Docker Compose wird installiert" "Installing Docker Compose")" pkg_install docker-compose-v2
	fi
}

compose() { (cd "$dir" && docker compose "$@"); }

build_and_start() {
	run_step "$(t "open enventory wird gebaut (beim ersten Mal einige Minuten)" "Building open enventory (a few minutes the first time)")" compose build --pull --no-cache
	run_step "$(t "open enventory startet" "Starting open enventory")" compose up -d --no-build
	run_step "$(t "Warten auf die Webseite" "Waiting for the web page")" wait_web
}
wait_web() {
	i=0
	# asked from inside the container, so neither curl nor wget is needed on the server
	until compose exec -T open-enventory php -r 'exit(@file_get_contents("http://localhost/index.php")===false?1:0);' >/dev/null 2>&1; do
		i=$((i + 1))
		if [ "$i" -gt 90 ]; then
			compose logs --tail 30 open-enventory
			return 1
		fi
		sleep 2
	done
}
wait_ready() { wait_web || die "$(t "open enventory antwortet nicht (sudo docker compose logs open-enventory)" "open enventory does not answer (sudo docker compose logs open-enventory)")"; }

set_env() { # set_env KEY VALUE in .env, keep everything else
	if grep -q "^$1=" "$dir/.env" 2>/dev/null; then
		tmp="$dir/.env.tmp.$$"
		sed "s|^$1=.*|$1=$2|" "$dir/.env" > "$tmp" && cat "$tmp" > "$dir/.env" && rm -f "$tmp"
	else
		printf '%s=%s\n' "$1" "$2" >> "$dir/.env"
	fi
}
env_value() { sed -n "s/^$1=//p" "$dir/.env" 2>/dev/null | tail -n 1; }

backup_now() {
	[ -x "$dir/tools/backup.sh" ] || chmod +x "$dir/tools/backup.sh"
	"$dir/tools/backup.sh"
}

install_cron() {
	mkdir -p /etc/cron.d
	cat > /etc/cron.d/open-enventory <<CRON
# open enventory: nightly database backup into $dir/backups (install-docker-linux.sh --backup-cron)
15 2 * * * root cd "$dir" && tools/backup.sh >/dev/null
CRON
	chmod 644 /etc/cron.d/open-enventory
}

valid_lan() { # valid_lan IP CIDR
	awk -v ip="$1" -v cidr="$2" '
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
		}'
}

# the server's address in its local network and that network (e.g. 192.168.1.20 and 192.168.1.0/24),
# from the interface of the default route
detect_lan() {
	command -v ip >/dev/null 2>&1 || return 1
	dev=$(ip -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
	[ -n "$dev" ] || return 1
	addr=$(ip -4 -o addr show dev "$dev" scope global 2>/dev/null | awk '{print $4; exit}')
	[ -n "$addr" ] || return 1
	detected_ip=${addr%/*}
	# network address: the address as a 32-bit number, host bits cut off
	detected_cidr=$(printf '%s' "$addr" | awk -F'[./]' '{
		p = $5; ip = (($1 * 256 + $2) * 256 + $3) * 256 + $4; s = 2 ^ (32 - p); net = int(ip / s) * s
		printf "%d.%d.%d.%d/%d", int(net / 16777216) % 256, int(net / 65536) % 256, int(net / 256) % 256, net % 256, p }')
	valid_lan "$detected_ip" "$detected_cidr"
}

# the one question of the installation: who uses open enventory
choose_access() {
	[ -z "$port$lan_ip$lan_cidr" ] || return 0
	interactive || return 0
	detected_ip=""; detected_cidr=""
	detect_lan || true
	current_lan=$(env_value OE_LAN_CIDR); current_port=$(env_value OE_PORT)
	default=1
	if [ -n "$current_lan" ]; then default=2
	elif [ -z "$current_port" ] && [ -n "$detected_ip" ]; then default=2
	fi
	say "$(t "Wer soll open enventory benutzen?" "Who will use open enventory?")"
	say "  1) $(t "Nur dieser Server (Zugriff von anderen Rechnern später über einen Webserver mit HTTPS)" "Only this server (access from other computers later through a web server with HTTPS)")"
	if [ -n "$detected_ip" ]; then
		say "  2) $(t "Rechner im lokalen Netz" "Computers in the local network") $detected_cidr"
	else
		say "  2) $(t "Rechner im lokalen Netz" "Computers in the local network")"
	fi
	printf '%s [%s]: ' "$(t "Auswahl" "Choice")" "$default" > /dev/tty
	read -r choice < /dev/tty || choice=""
	choice=${choice:-$default}
	case "$choice" in
		1) port="127.0.0.1:8080" ;;
		2)
			if [ -n "$detected_ip" ]; then
				lan_ip=$detected_ip; lan_cidr=$detected_cidr
			else
				lan_ip=$(ask_text "$(t "IPv4-Adresse dieses Servers:" "IPv4 address of this server:")")
				lan_cidr=$(ask_text "$(t "Erlaubtes Netz (z. B. 192.168.1.0/24):" "Allowed network (e.g. 192.168.1.0/24):")")
			fi ;;
		*) die "$(t "bitte 1 oder 2 wählen" "please choose 1 or 2")" ;;
	esac
	say ""
}

do_install() {
	[ -f "$dir/compose.yaml" ] && [ -f "$dir/docker/Dockerfile" ] &&
		[ -f "$dir/index.php" ] ||
		die "$(t "die Programmdateien fehlen in" "the program files are missing in") $dir"
	need_root
	say ""
	say "open enventory – $(t "Installation" "installation")"
	say "$(t "(alle Details im Log:" "(all details in the log:") $(log_link))"
	say ""
	choose_access
	if [ -n "$lan_ip$lan_cidr" ]; then
		[ -z "$port" ] || die "--lan / --port"
		valid_lan "$lan_ip" "$lan_cidr" || die "$(t "ungültige Adresse oder ungültiges Netz:" "invalid address or network:") $lan_ip $lan_cidr"
		port="$lan_ip:8080"
	fi

	check_docker

	# settings: only the access, no passwords
	umask 077
	touch "$dir/.env"
	chmod 600 "$dir/.env"
	if [ -n "$port" ]; then
		set_env OE_PORT "$port"
		set_env OE_LAN_CIDR "$lan_cidr"
	fi
	umask 022
	port_now=$(env_value OE_PORT); port_now=${port_now:-127.0.0.1:8080}
	lan_now=$(env_value OE_LAN_CIDR)

	build_and_start
	if [ "$backup_cron" = 1 ]; then install_cron; fi

	address="http://$port_now"
	say ""
	if compose exec -T open-enventory test -f /run/oe-setup/secret; then
		say "$(t "Fertig. Jetzt im Browser öffnen:" "Done. Now open in a browser:")"
		say ""
		say "    $address"
		say ""
		say "$(t "und das Administrator-Passwort festlegen." "and choose the administrator password.")"
	else
		say "$(t "Fertig. open enventory läuft unter" "Done. open enventory runs at") $address"
	fi
	say ""
	if [ -n "$lan_now" ]; then
		say "$(t "Hinweis: Im lokalen Netz werden Anmeldungen unverschlüsselt übertragen; für HTTPS siehe README." "Note: in the local network, logins travel unencrypted; for HTTPS see README.")"
	else
		say "$(t "Von anderen Rechnern: einen Webserver mit HTTPS davorsetzen (README) oder neu installieren und 2 wählen." "From other computers: put a web server with HTTPS in front (README) or install again and choose 2.")"
	fi
	if [ "$backup_cron" = 1 ]; then say "$(t "Backup jede Nacht um 02:15 nach" "Backup every night at 02:15 into") $dir/backups"; fi
	say "($(t "Backups, Updates und Import:" "Backups, updates and import:") sudo sh $(me) --help)"
}

do_import() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	[ -n "$import_file" ] || die "$(t "welche Datei?" "which file?") sudo sh $(me) import FILE"
	[ -f "$import_file" ] || die "$(t "Datei nicht gefunden:" "file not found:") $import_file"
	check_docker
	wait_ready
	if compose exec -T open-enventory test -f /run/oe-setup/secret; then
		die "$(t "zuerst open enventory im Browser öffnen und das Administrator-Passwort festlegen" "first open open enventory in the browser and choose the administrator password")"
	fi
	# the repair logs in as root: the administrator password is asked here and not stored
	# (older installations: OE_ROOT_PASSWORD from .env; scripts: OE_DB_PASSWORD in the environment)
	db_password="${OE_DB_PASSWORD:-$(env_value OE_ROOT_PASSWORD)}"
	if [ -z "$db_password" ]; then
		[ -r /dev/tty ] || die "OE_DB_PASSWORD=... sh $(me) import FILE"
		printf '%s ' "$(t "Administrator-Passwort (root) von open enventory:" "Administrator (root) password of open enventory:")" > /dev/tty
		stty -echo < /dev/tty 2>/dev/null || true
		read -r db_password < /dev/tty || db_password=""
		stty echo < /dev/tty 2>/dev/null || true
		printf '\n' > /dev/tty
		[ -n "$db_password" ] || die "$(t "kein Passwort angegeben" "no password given")"
	fi
	run_step "$(t "Sicherung dieser Installation" "Backup of this installation")" backup_now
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
				if ask "$(t "Die vorhandene Datenbank gleichen Namens ersetzen? (die Sicherung von eben hat den jetzigen Stand)" "Replace the existing database of that name? (the backup just made keeps the current state)")"; then
					opts="$opts --replace"; continue
				fi ;;
			5)
				if interactive; then
					name=$(ask_text "$(t "Die Datei enthält eine Datenbank ohne Namen. Name hier (Buchstaben, Ziffern, _):" "The file holds one database without name. Name here (letters, digits, _):")")
					[ -n "$name" ] && { opts="$opts --target $name"; continue; }
				fi ;;
		esac
		break
	done
	compose exec -T open-enventory rm -f "$tmp" || true
	[ "$code" = 0 ] || die "$(t "Import nicht abgeschlossen; diese Installation ist unverändert oder aus der Sicherung wiederherstellbar" "import not completed; this installation is unchanged or restorable from the backup") ($code)"
}

do_update() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	need_root
	check_docker
	run_step "$(t "Sicherung vor dem Update" "Backup before the update")" backup_now
	if [ -d "$dir/.git" ]; then
		origin=$(git -C "$dir" remote get-url origin) || die "no Git remote named origin in $dir"
		case "$origin" in
			"$REPO_HTTPS"|"$REPO_SSH"|"$REPO_OLD_HTTPS"|"$REPO_OLD_SSH") ;;
			*) die "origin does not point to the open enventory repository" ;;
		esac
		# the branch that is checked out (master, or a working branch such as rub)
		branch=$(git -C "$dir" rev-parse --abbrev-ref HEAD) || die "no branch checked out in $dir"
		run_step "$(t "Neue Version wird geholt" "Getting the new version")" git -C "$dir" pull --ff-only origin "$branch"
	fi
	build_and_start
	say "$(t "Update fertig." "Update done.")"
}

do_status() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	compose ps
	if compose exec -T open-enventory php -r 'exit(@file_get_contents("http://localhost/index.php")===false?1:0);' >/dev/null 2>&1; then
		say "$(t "Webseite: antwortet" "web page: answers")"
	else
		say "$(t "Webseite: antwortet NICHT" "web page: does NOT answer")"
		exit 1
	fi
}

# called without a command where open enventory already runs: asked what to do, updating is the default
# (with a command or --yes nothing is asked, as before)
installed() {
	command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && [ -n "$(compose ps -a -q 2>/dev/null)" ]
}
if [ "$cmd_given" = 0 ] && interactive && installed; then
	say ""
	say "$(t "open enventory ist hier schon installiert. Was soll geschehen?" "open enventory is already installed here. What should happen?")"
	say "  1  $(t "Aktualisieren: Sicherung, neue Version holen, neu starten (Daten und Einstellungen bleiben)" "Update: backup, get the new version, restart (data and settings stay)")"
	say "  2  $(t "Einstellungen ändern (Zugriff), ohne neue Version" "Change the settings (access), without a new version")"
	say "  3  $(t "Status anzeigen" "Show the status")"
	say "  4  $(t "Abbrechen" "Cancel")"
	choice=$(ask_text "$(t "Auswahl [1]:" "Choice [1]:")")
	case "${choice:-1}" in
		1) cmd="update" ;;
		2) cmd="install" ;;
		3) cmd="status" ;;
		*) say "$(t "Abgebrochen, nichts geändert." "Cancelled, nothing changed.")"; exit 0 ;;
	esac
fi

case "$cmd" in
	install) do_install ;;
	update) do_update ;;
	status) do_status ;;
	backup) [ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"; backup_now ;;
	import) do_import ;;
esac
