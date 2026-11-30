#!/bin/sh
# open enventory on a Linux server: the one installer, for both ways of running it.
#
# Started on its own, it fetches the program first (into /opt/open-enventory, or --dir):
#   wget -qO- https://raw.githubusercontent.com/rudolphi/open_enventory/rub/install-linux.sh | sudo sh
# An empty folder gets a fresh copy; a program folder without a running installation there (an older copy, an
# installation that stopped half-way) is brought to the new version; a running installation is left as it is (the
# menu offers to update it, with a backup first).
#
#   sudo sh install-linux.sh                  install; where open enventory is installed already (here or in
#                                             another folder), asks what to do: update (default), repair, change
#                                             the port or the access, status, or cancel
#   sudo sh install-linux.sh update           back up, get the new version, apply it
#   sudo sh install-linux.sh repair           set up and start again with the version that is there
#   sudo sh install-linux.sh port [PORT]      Docker: listen on another port
#   sudo sh install-linux.sh install          install, or change the settings, without asking what to do
#   sudo sh install-linux.sh status           is open enventory running?
#   sudo sh install-linux.sh backup           back up the database into backups/
#   sudo sh install-linux.sh import FILE      back up, then import and repair an old database
#                                             (tools/migrate/oe-export.sh, mysqldump or phpMyAdmin dump)
#   sudo sh install-linux.sh takeover [DIR]   Docker: take the data of the installation in DIR (another folder)
#                                             into this one; that one stays unchanged
#   sudo sh install-linux.sh remove [DIR]     Docker: back up and remove the installation in DIR (its database
#                                             on request; its folder stays), then offer its port to this one
#   sudo sh install-linux.sh uninstall        list the installations on this computer, remove the chosen ones
#                                             (each asked again; backups into /var/backups/open-enventory; the
#                                             database and the program folder only on request)
#
# Two ways; a new installation shows what the server has and asks (Enter takes the suggestion):
#   1  with Docker: open enventory in its own container, nothing else on the server is touched (on Ubuntu Docker
#      is installed when it is missing); the web server listens on a port of its own, 8080 by default
#   2  directly on the server: Apache, PHP and MariaDB from the distribution (Ubuntu 24.04+ or Debian 12+), next to
#      other web sites, under a path such as http://server/open-enventory
# An existing installation decides the way, also one in another folder: the installer says what it found.
# An installation that stopped half-way (an error, a port in use, Ctrl+C) is continued where it stopped, with the
# answers given before (kept in .install-state and .env or /etc/open-enventory/install.conf).
#
# Options:
#   --docker, --direct   the way, without asking
#   --dir DIR            project folder (default: the folder of this script; started on its own: /opt/open-enventory)
#   --branch NAME        started on its own: the branch to fetch (default: rub)
#   --yes                no questions (earlier answers or the defaults)
#   Docker:  --lan IP CIDR (access from the local network, e.g. --lan 192.168.1.20 192.168.1.0/24, normally
#            detected and offered), --port PORT (e.g. 127.0.0.1:8080), --backup-cron (nightly backup at 02:15)
#   import:  --replace (replace a database of the same name), --target NAME (dump without database name),
#            --db NAME (only this database from the file)
#
# No password is generated or stored: the administrator chooses it on the first visit of the web page.
# Details of every step go to install.log in the project folder.
set -eu

# The repository: Felix Rudolphi's on GitHub; checkouts from the group's GitLab at the RUB update too.
REPO_HTTPS="https://github.com/rudolphi/open_enventory.git"
REPO_SSH="git@github.com:rudolphi/open_enventory.git"
REPO_RUB_HTTPS="https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git"
REPO_RUB_SSH="git@gitlab.ruhr-uni-bochum.de:goossl6y/open-enventory.git"
CONF_DIR=/etc/open-enventory
CONF=$CONF_DIR/install.conf
APACHE_CONF=/etc/apache2/conf-available/open-enventory.conf
APACHE_SITE=/etc/apache2/sites-available/open-enventory.conf
DEFAULT_PORT=8080
BOOT_DIR=/opt/open-enventory
BOOT_BRANCH=rub
STATE_FILE=.install-state # how far the installation got: way, step (build, start, web, done / packages, ...)

self=$(cd "$(dirname "$0")" && pwd)/$(basename "$0")
resume_from="" # continuing an installation that stopped: the step it stopped at
code_updated=0 # the program folder got a new version in this run: the image is built again in any case
cmd="install"
cmd_given=0
way=""
dir=""
port=""
new_port=""
lan_ip=""
lan_cidr=""
assume_yes=0
backup_cron=0
import_file=""
import_opts=""
other_arg="" # takeover / remove: the folder of the other installation

# ================================================================ common helpers
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in de*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '%s\n' "$*"; }
me() { printf '%s' "$self"; }
die() { printf '\n%s %s\n' "$(t "Fehler:" "Error:")" "$*" >&2; exit 1; }

# questions also work with "curl ... | sh" (stdin is the script then)
interactive() { [ "$assume_yes" = 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]; }
ask_value() { # ask_value QUESTION DEFAULT -> answer (or the default) on stdout
	if ! interactive; then printf '%s' "$2"; return; fi
	if [ -n "$2" ]; then printf '%s [%s]: ' "$1" "$2" > /dev/tty; else printf '%s ' "$1" > /dev/tty; fi
	read -r reply < /dev/tty || reply=""
	printf '%s' "${reply:-$2}"
}
ask_yes() { # ask_yes QUESTION DEFAULT(y/n) -> 0 for yes
	[ "$assume_yes" = 1 ] && return 0
	interactive || [ "$2" = y ] || return 1
	answer=$(ask_value "$1" "$(if [ "$2" = y ]; then t "J/n" "Y/n"; else t "j/N" "y/N"; fi)")
	case "$answer" in [yYjJ]*) return 0 ;; [nN]*) return 1 ;; *) [ "$2" = y ] ;; esac
}
cancelled() { say "$(t "Abgebrochen, nichts geändert." "Cancelled, nothing changed.")"; exit 0; }

while [ $# -gt 0 ]; do
	case "$1" in
		install|update|repair|status|backup) cmd="$1"; cmd_given=1 ;;
		uninstall) cmd="uninstall"; cmd_given=1 ;;
		takeover|remove) cmd="$1"; cmd_given=1; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then other_arg="$2"; shift; fi ;;
		port) cmd="port"; cmd_given=1; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then new_port="$2"; shift; fi ;;
		import) cmd="import"; cmd_given=1; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then import_file="$2"; shift; fi ;;
		--docker) way=docker ;;
		--direct|--native) way=native ;;
		--replace) import_opts="$import_opts --replace" ;;
		--target|--db) [ $# -ge 2 ] || die "$1 needs a database name"; import_opts="$import_opts $1 $2"; shift ;;
		--dir) [ $# -ge 2 ] || die "--dir needs a folder"; dir="$2"; shift ;;
		--branch) [ $# -ge 2 ] || die "--branch needs a name"; BOOT_BRANCH="$2"; shift ;;
		--lan) [ $# -ge 3 ] || die "--lan needs the server IPv4 address and the allowed subnet"; lan_ip="$2"; lan_cidr="$3"; shift 2 ;;
		--port) [ $# -ge 2 ] || die "--port needs a value, e.g. 127.0.0.1:8080"; port="$2"; shift ;;
		--backup-cron) backup_cron=1 ;;
		--yes|-y) assume_yes=1 ;;
		-h|--help) sed -n '2,/^[^#]/{s/^# \{0,1\}//p;}' "$0"; exit 0 ;;
		*) die "unknown argument: $1 (see --help)" ;;
	esac
	shift
done
if [ -n "$import_file" ]; then import_file=$(cd "$(dirname "$import_file")" 2>/dev/null && pwd)/$(basename "$import_file") || true; fi

here=$(cd "$(dirname "$0")" && pwd)
in_project() { [ -f "$1/install-linux.sh" ] && [ -f "$1/compose.yaml" ] && { [ -f "$1/app/index.php" ] || [ -f "$1/index.php" ]; }; }
use_dir() { dir=$1; log="$dir/install.log"; }
# started on its own (downloaded, or piped into sh): the program folder is fetched or brought up to date first
bootstrap=0
if ! in_project "${dir:-$here}"; then
	bootstrap=1
	case "${dir:=$BOOT_DIR}" in /*) ;; *) dir="$(pwd)/$dir" ;; esac
	log=/tmp/open-enventory-install.log
else
	dir=$(CDPATH= cd "${dir:-$here}" 2>/dev/null && pwd) || die "project folder does not exist"
	use_dir "$dir"
fi

need_root() {
	[ "$(id -u)" = 0 ] || die "$(t "bitte mit sudo starten:" "please run with sudo:") sudo sh $(me) $cmd"
}

# the log as a link that a click opens (terminals with OSC 8 links; over SSH use the less command)
log_link() {
	if [ -t 1 ]; then printf '\033]8;;file://%s%s\033\\%s\033]8;;\033\\' "$(hostname 2>/dev/null)" "$log" "$log"; else printf '%s' "$log"; fi
}
# a step: one line with dots while it runs, details in install.log; on an error the last lines and the log
run_step() {
	label=$1; shift
	printf '%s ' "$label"
	printf '\n===== %s: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$label" >> "$log"
	"$@" >> "$log" 2>&1 &
	pid=$!
	while kill -0 "$pid" 2>/dev/null; do printf '.'; sleep 3; done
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

# the server's address in its local network and that network (e.g. 192.168.1.20 and 192.168.1.0/24), from the
# interface of the default route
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
valid_cidr() { printf '%s' "$1" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}/([1-9]|[12][0-9]|3[0-2])$'; }
valid_port() { printf '%s' "$1" | grep -Eq '^[0-9]{1,5}$' && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }

backup_now() { sh "$dir/tools/backup.sh"; }

# On a computer with a desktop: the address opens in the browser of the person who started sudo (on a server
# without one nothing happens). Fails when no browser could be started.
open_browser() {
	interactive || return 1
	u=${SUDO_USER:-}
	[ -n "$u" ] && [ "$u" != root ] && command -v xdg-open >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1 || return 1
	uid=$(id -u "$u" 2>/dev/null) || return 1
	rt=/run/user/$uid
	[ -S "$rt/bus" ] || return 1
	wl=""; for s in "$rt"/wayland-*; do if [ -S "$s" ]; then wl=$(basename "$s"); break; fi; done
	disp=${DISPLAY:-}; if [ -z "$disp" ] && [ -S /tmp/.X11-unix/X0 ]; then disp=:0; fi
	[ -n "$wl$disp" ] || return 1
	home=$(getent passwd "$u" | cut -d: -f6)
	# shellcheck disable=SC2086
	runuser -u "$u" -- env HOME="${home:-/tmp}" XDG_RUNTIME_DIR="$rt" DBUS_SESSION_BUS_ADDRESS="unix:path=$rt/bus" \
		${wl:+WAYLAND_DISPLAY=$wl} ${disp:+DISPLAY=$disp} xdg-open "$1" >/dev/null 2>&1 &
	return 0
}
# tell_done ADDRESS PENDING(1: the administrator password is not set yet) [open]: what to do now, for people who
# install it for the first time; with "open" the browser opens the page
tell_done() {
	say ""
	opened=0
	if [ "${3:-}" = open ] && open_browser "$1"; then opened=1; fi
	if [ "$2" = 1 ]; then
		say "$(t "Fertig. open enventory ist installiert." "Done. open enventory is installed.")"
		if [ "$opened" = 1 ]; then
			say "$(t "Der Browser öffnet sich jetzt. Falls nicht, diese Adresse im Browser öffnen:" "The browser opens now. If it does not, open this address in a browser:")"
		else
			say "$(t "Jetzt diese Adresse im Browser öffnen (auch von anderen Rechnern, je nach Zugriff):" "Now open this address in a browser (also from other computers, depending on the access):")"
		fi
		say ""
		say "    $1"
		say ""
		say "$(t "Dort:" "There:")"
		say "  1. $(t "ein Passwort für den Verwalter festlegen; er heißt root (fester Name)" "choose a password for the administrator; it is called root (a fixed name)")"
		say "  2. $(t "„Weiter“: Sie sind als root angemeldet" "\"Next\": you are logged in as root")"
		say "  3. $(t "Ihr eigenes Benutzerkonto anlegen (für die tägliche Arbeit) – oder die Daten einer alten" "create your own user account (for everyday work) – or take over the data of an old")"
		say "     $(t "Installation übernehmen; deren Benutzer kommen dann mit" "installation; its users come along then")"
		say "$(t "Das root-Passwort gut aufbewahren: nur root legt Benutzer an." "Keep the root password safe: only root creates users.")"
	else
		say "$(t "Fertig. open enventory läuft unter" "Done. open enventory runs at") $1"
		[ "$opened" = 0 ] || say "$(t "(im Browser geöffnet)" "(opened in the browser)")"
	fi
	say ""
}

# ---------------------------------------------------------------- getting the new version (both ways)
# Git in the program folder, as root (the installer always runs with sudo; GitHub needs no key): allowed in a folder
# of another user, never asking for passwords.
g() { GIT_TERMINAL_PROMPT=0 git -c safe.directory="$dir" -C "$dir" "$@"; }
update_code() {
	if [ ! -d "$dir/.git" ]; then
		say "$(t "Kein Git-Ordner in $dir: keine neue Version zu holen, die vorhandene wird neu eingerichtet." "No Git folder in $dir: no new version to get, the one there is set up again.")"
		return 0
	fi
	command -v git >/dev/null 2>&1 || die "git is missing (apt-get install git)"
	origin=$(g config --get remote.origin.url) || die "no Git remote named origin in $dir"
	case "$origin" in
		"$REPO_HTTPS"|"$REPO_SSH"|"$REPO_RUB_HTTPS"|"$REPO_RUB_SSH") ;;
		*) die "origin does not point to the open enventory repository ($origin)" ;;
	esac
	# The new version always comes from GitHub (rudolphi/open_enventory, branch rub), whatever the folder was cloned
	# from (the group's GitLab is only a copy). The folder's own settings (origin) stay as they are; the folder is put
	# on the branch rub (another branch there, with commits of its own, stays).
	branch=$BOOT_BRANCH
	g ls-remote --exit-code --heads "$REPO_HTTPS" "$branch" >/dev/null 2>&1 || die "$(t "GitHub ist von hier nicht erreichbar:" "GitHub cannot be reached from here:") $REPO_HTTPS ($branch)"
	run_step "$(t "Neue Version wird von GitHub geholt" "Getting the new version from GitHub")" g fetch "$REPO_HTTPS" "$branch"
	if g merge-base --is-ancestor HEAD FETCH_HEAD 2>/dev/null; then
		run_step "$(t "Neue Version wird übernommen" "Taking the new version")" g checkout -B "$branch" FETCH_HEAD
		move_local_app_files; code_updated=1
		return 0
	fi
	# the folder has another history than GitHub's rub (cloned from the GitLab copy, or rub was renewed): it is set to
	# GitHub's state, as long as nobody changed the program files here
	if [ -n "$(g status --porcelain --untracked-files=no)" ]; then
		g status --short --untracked-files=no | head -n 10 | sed 's/^/    /'
		die "$(t "in $dir wurden Programmdateien geändert (oben); bitte sichern oder zurücksetzen (git -C $dir stash), dann noch einmal" "program files were changed in $dir (above); please keep or reset them (git -C $dir stash), then again")"
	fi
	say "$(t "Der Programmstand in $dir hat eine andere Versionsgeschichte als GitHub ($branch). Der Ordner wird auf den Stand von GitHub gesetzt;" "The program in $dir has another version history than GitHub ($branch). The folder is set to GitHub's state;")"
	say "$(t "Datenbank, Einstellungen (.env) und Sicherungen bleiben." "database, settings (.env) and backups stay.")"
	ask_yes "$(t "Weiter?" "Continue?")" y || cancelled
	run_step "$(t "Neue Version wird übernommen" "Taking the new version")" g checkout -f -B "$branch" FETCH_HEAD
	move_local_app_files; code_updated=1
}
# The program moved into app/ (earlier it was the folder itself): files of the application that were kept only here,
# not in Git (lib_customization.php, say), move along into app/.
move_local_app_files() {
	[ -d "$dir/app" ] || return 0
	for f in "$dir"/*.php "$dir"/*.ini; do
		[ -f "$f" ] || continue
		name=$(basename "$f")
		g ls-files --error-unmatch "$name" >/dev/null 2>&1 && continue # a file of the repository itself
		[ -e "$dir/app/$name" ] && continue
		mv "$f" "$dir/app/$name"
		say "$(t "In den Programmordner app/ verschoben:" "Moved into the program folder app/:") $name"
	done
}

# ================================================================ way 1: Docker
docker_ok=0; docker_there=0
if command -v docker >/dev/null 2>&1; then docker_there=1; docker info >/dev/null 2>&1 && docker_ok=1; fi

pkg_install() {
	need_root
	( . /etc/os-release && [ "${ID:-}" = ubuntu ] ) ||
		die "$(t "automatische Installation nur unter Ubuntu; bitte installieren:" "automatic installation only on Ubuntu; please install:") $*"
	apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y "$@"
}
start_docker() {
	if command -v systemctl >/dev/null 2>&1; then systemctl enable --now docker; else service docker start; fi
}
# missing Docker parts are installed and Docker is started without asking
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
	docker_ok=1
}

# docker compose in the program folder; never reading the terminal (exec would swallow answers typed ahead)
compose() { (cd "$dir" && docker compose "$@" </dev/null); }

set_kv() { # set_kv FILE KEY VALUE: KEY=VALUE in FILE, everything else kept
	if grep -q "^$2=" "$1" 2>/dev/null; then
		tmp="$1.tmp.$$"
		sed "s|^$2=.*|$2=$3|" "$1" > "$tmp" && cat "$tmp" > "$1" && rm -f "$tmp"
	else
		printf '%s=%s\n' "$2" "$3" >> "$1"
	fi
}
set_env() { set_kv "$dir/.env" "$1" "$2"; }
env_value() { sed -n "s/^$1=//p" "$dir/.env" 2>/dev/null | tail -n 1; }
# how far the installation got, so that a new call continues there
state_set() { set_kv "$dir/$STATE_FILE" "$1" "$2"; }
state_get() { sed -n "s/^$1=//p" "$dir/$STATE_FILE" 2>/dev/null | tail -n 1; }
step_name() {
	case "$1" in
		build) t "beim Bauen" "while building" ;;
		start) t "beim Starten" "while starting" ;;
		web) t "beim Warten auf die Webseite" "while waiting for the web page" ;;
		packages) t "bei den Paketen" "at the packages" ;;
		configure|firstuse|check) t "beim Einrichten" "while setting up" ;;
		*) t "vor dem Ende" "before the end" ;;
	esac
}
current_port() { p=$(env_value OE_PORT); printf '%s' "${p:-127.0.0.1:$DEFAULT_PORT}"; }
# the same for people: 0.0.0.0 (every address) shown as the server's address
server_ip() {
	{ hostname -I 2>/dev/null || ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}'; } | awk '{print $1; exit}'
}
shown_port() { p=$(current_port); case "$p" in 0.0.0.0:*) ip1=$(server_ip); [ -z "$ip1" ] || p="$ip1:${p##*:}" ;; esac; printf '%s' "$p"; }

# Docker installations of open enventory on this server, one line each: folder|container|ports|state
# (containers of compose projects with the service open-enventory; also containers with "enventory" in the name
# that no compose project started, folder empty then)
docker_installs() {
	[ "$docker_ok" = 1 ] || return 0
	docker ps -a --format '{{.Label "com.docker.compose.service"}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Names}}|{{.Ports}}|{{.State}}' 2>/dev/null |
		awk -F'|' '$1 == "open-enventory" || ($1 == "" && tolower($3) ~ /enventory/) { print $2 "|" $3 "|" $4 "|" $5 }'
}
# where it listens, e.g. 134.147.110.101:8080, from the ports Docker shows
published() { printf '%s' "$1" | tr ',' '\n' | sed -n 's/^[[:space:]]*\([^ ]*\)->80\/tcp.*/\1/p' | grep -v '^\[' | head -n 1; }

# Who listens on HOST:PORT (prints a description), apart from this installation's own container; nothing when free.
port_owner() {
	host=${1%:*}; pnum=${1##*:}
	if [ "$docker_ok" = 1 ]; then
		found=$(docker ps --format '{{.Label "com.docker.compose.project.working_dir"}}|{{.Names}}|{{.Ports}}' 2>/dev/null |
			while IFS='|' read -r wd name ports; do
				case ",$ports" in *":$pnum->"*) ;; *) continue ;; esac
				if [ "$wd" = "$dir" ]; then echo "-"; else echo "$(t "Docker-Container" "Docker container") $name${wd:+ ($wd)}"; fi
				break
			done)
		[ "$found" = "-" ] && return 0 # our own container: free for us
		[ -n "$found" ] && { printf '%s' "$found"; return 0; }
	fi
	command -v ss >/dev/null 2>&1 || return 0
	ss -Hltnp 2>/dev/null | awk -v host="$host" -v p="$pnum" '{
		a = $4; n = split(a, x, ":"); if (x[n] != p) next
		h = substr(a, 1, length(a) - length(p) - 1)
		if (h == host || h == "0.0.0.0" || h == "*" || h == "[::]" || host == "0.0.0.0") {
			proc = $0; sub(/.*users:\(\("/, "", proc); sub(/".*/, "", proc)
			print (proc != $0 && proc != "" ? proc : "?") " (" a ")"; exit }
	}'
}
next_free_port() { # next_free_port HOST FROM -> the first free port from FROM on
	q=$2
	while [ "$q" -lt 65535 ] && [ -n "$(port_owner "$1:$q")" ]; do q=$((q + 1)); done
	printf '%s' "$q"
}
# the port in $port_now must be free before Docker tries it: otherwise another port, or cancel
ensure_port_free() {
	while :; do
		owner=$(port_owner "$port_now")
		[ -n "$owner" ] || return 0
		say ""
		say "$(t "Port $port_now ist schon belegt:" "Port $port_now is in use already:") $owner"
		interactive || die "$(t "bitte einen freien Port angeben: sudo sh $(me) --port ${port_now%:*}:PORT" "please give a free port: sudo sh $(me) --port ${port_now%:*}:PORT")"
		suggestion=$(next_free_port "${port_now%:*}" $((${port_now##*:} + 1)))
		say "  1  $(t "einen anderen Port nehmen" "take another port") ($suggestion)"
		say "  2  $(t "abbrechen" "cancel")"
		case "$(ask_value "$(t "Auswahl" "Choice")" 1)" in
			1) p=$(ask_value "$(t "Port" "Port")" "$suggestion")
				valid_port "$p" || die "$(t "ungültiger Port:" "invalid port:") $p"
				port_now="${port_now%:*}:$p" ;;
			*) cancelled ;;
		esac
	done
}

# build (unless the image is there and only the start is left: from=start), start, wait; each step noted
build_and_start() {
	if [ "${1:-build}" = build ] || [ "$code_updated" = 1 ] || ! docker image inspect "$(basename "$dir" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9_-')-open-enventory" >/dev/null 2>&1; then
		state_set step build
		run_step "$(t "open enventory wird gebaut (beim ersten Mal einige Minuten)" "Building open enventory (a few minutes the first time)")" compose build --pull --no-cache
	fi
	state_set step start
	run_step "$(t "open enventory startet" "Starting open enventory")" compose up -d --no-build --remove-orphans
	state_set step web
	run_step "$(t "Warten auf die Webseite" "Waiting for the web page")" wait_web
	state_set step "done"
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

docker_cron() {
	mkdir -p /etc/cron.d
	cat > /etc/cron.d/open-enventory <<CRON
# open enventory: nightly database backup into $dir/backups (install-linux.sh --backup-cron)
15 2 * * * root cd "$dir" && sh tools/backup.sh >/dev/null
CRON
	chmod 644 /etc/cron.d/open-enventory
}

# the question of the installation: who uses open enventory (the port number stays as it is)
choose_access() {
	[ -z "$port$lan_ip$lan_cidr" ] || return 0
	interactive || return 0
	detected_ip=""; detected_cidr=""
	detect_lan || true
	current_lan=$(env_value OE_LAN_CIDR); current=$(env_value OE_PORT)
	default=1
	if [ -n "$current_lan" ]; then default=2
	elif [ -z "$current" ] && [ -n "$detected_ip" ]; then default=2
	fi
	say "$(t "Wer soll open enventory benutzen?" "Who will use open enventory?")"
	say "  1  $(t "Nur dieser Server (Zugriff von anderen Rechnern später über einen Webserver mit HTTPS)" "Only this server (access from other computers later through a web server with HTTPS)")"
	say "  2  $(t "Rechner im lokalen Netz" "Computers in the local network")${detected_cidr:+ $detected_cidr}"
	choice=$(ask_value "$(t "Auswahl" "Choice")" "$default")
	pnum=$(current_port); pnum=${pnum##*:}
	case "$choice" in
		1) port="127.0.0.1:$pnum"; lan_cidr="" ;;
		2)
			if [ -n "$detected_ip" ]; then
				lan_ip=$detected_ip; lan_cidr=$detected_cidr
			else
				lan_ip=$(ask_value "$(t "IPv4-Adresse dieses Servers:" "IPv4 address of this server:")" "")
				lan_cidr=$(ask_value "$(t "Erlaubtes Netz (z. B. 192.168.1.0/24):" "Allowed network (e.g. 192.168.1.0/24):")" "")
			fi ;;
		*) die "$(t "bitte 1 oder 2 wählen" "please choose 1 or 2")" ;;
	esac
	say ""
}

docker_done() {
	if compose exec -T open-enventory test -f /run/oe-setup/secret 2>/dev/null; then pending=1; else pending=0; fi
	tell_done "http://$(shown_port)/" "$pending" "${1:-}"
}

docker_install() {
	[ -f "$dir/compose.yaml" ] && [ -f "$dir/docker/Dockerfile" ] && [ -f "$dir/app/index.php" ] ||
		die "$(t "die Programmdateien fehlen in" "the program files are missing in") $dir"
	need_root
	say ""
	if [ -n "$resume_from" ]; then
		say "open enventory – $(t "die Installation mit Docker wird fortgesetzt" "continuing the installation with Docker")"
	else
		say "open enventory – $(t "Installation mit Docker" "installation with Docker")"
	fi
	say "$(t "(alle Details im Log:" "(all details in the log:") $(log_link))"
	say ""
	[ -n "$resume_from" ] || choose_access # continued: the access chosen before (.env)
	if [ -n "$lan_ip$lan_cidr" ]; then
		[ -z "$port" ] || die "--lan / --port"
		valid_lan "$lan_ip" "$lan_cidr" || die "$(t "ungültige Adresse oder ungültiges Netz:" "invalid address or network:") $lan_ip $lan_cidr"
		pnum=$(current_port); port="$lan_ip:${pnum##*:}"
	fi
	check_docker
	port_now=${port:-$(current_port)}
	ensure_port_free

	# settings: only the access, no passwords
	umask 077
	touch "$dir/.env"
	chmod 600 "$dir/.env"
	if [ -n "$port" ] || [ "$port_now" != "$(current_port)" ]; then
		set_env OE_PORT "$port_now"
		[ -z "$port" ] || set_env OE_LAN_CIDR "$lan_cidr"
	fi
	umask 022
	state_set way docker

	build_and_start "${resume_from:-build}"
	if [ "$backup_cron" = 1 ]; then docker_cron; fi
	docker_done open
	if [ -n "$(env_value OE_LAN_CIDR)" ]; then
		say "$(t "Hinweis: Im lokalen Netz werden Anmeldungen unverschlüsselt übertragen; für HTTPS siehe README." "Note: in the local network, logins travel unencrypted; for HTTPS see README.")"
	else
		say "$(t "Von anderen Rechnern: einen Webserver mit HTTPS davorsetzen (README) oder \"Zugriff ändern\" wählen." "From other computers: put a web server with HTTPS in front (README) or choose \"change the access\".")"
	fi
	if [ "$backup_cron" = 1 ]; then say "$(t "Backup jede Nacht um 02:15 nach" "Backup every night at 02:15 into") $dir/backups"; fi
	say "($(t "Wartung, Backups und Import:" "Maintenance, backups and import:") sudo sh $(me) --help)"
}

docker_update() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	need_root
	check_docker
	run_step "$(t "Sicherung vor dem Update" "Backup before the update")" backup_now
	update_code
	port_now=$(current_port); ensure_port_free; [ "$port_now" = "$(current_port)" ] || set_env OE_PORT "$port_now"
	build_and_start
	say "$(t "Update fertig." "Update done.")"
	docker_done
}

docker_repair() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	need_root
	check_docker
	port_now=$(current_port); ensure_port_free; [ "$port_now" = "$(current_port)" ] || set_env OE_PORT "$port_now"
	build_and_start
	say "$(t "Reparatur fertig: neu gebaut und gestartet, Daten und Einstellungen sind geblieben." "Repair done: built and started again, data and settings stayed.")"
	docker_done
}

docker_port() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	need_root
	check_docker
	old=$(current_port)
	say "$(t "open enventory hört jetzt auf" "open enventory listens on") $old"
	if [ -z "$new_port" ]; then
		suggestion=$(next_free_port "${old%:*}" $((${old##*:} + 1)))
		new_port=$(ask_value "$(t "Neuer Port" "New port")" "$suggestion")
	fi
	new_port=${new_port##*:}
	valid_port "$new_port" || die "$(t "ungültiger Port:" "invalid port:") $new_port"
	port_now="${old%:*}:$new_port"
	ensure_port_free
	[ "$port_now" != "$old" ] || { say "$(t "Unverändert." "Unchanged.")"; exit 0; }
	set_env OE_PORT "$port_now"
	run_step "$(t "open enventory startet auf dem neuen Port" "Starting open enventory on the new port")" compose up -d --no-build
	run_step "$(t "Warten auf die Webseite" "Waiting for the web page")" wait_web
	docker_done
	say "$(t "Lesezeichen und einen vorgeschalteten Webserver (HTTPS) auf den neuen Port umstellen." "Change bookmarks and a web server in front (HTTPS) to the new port.")"
}

docker_status() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	say "$(t "Ordner:" "Folder:") $dir    $(t "Adresse:" "Address:") http://$(shown_port)"
	compose ps
	if compose exec -T open-enventory php -r 'exit(@file_get_contents("http://localhost/index.php")===false?1:0);' >/dev/null 2>&1; then
		say "$(t "Webseite: antwortet" "web page: answers")"
	else
		say "$(t "Webseite: antwortet NICHT" "web page: does NOT answer")"
		exit 1
	fi
}

ask_db_password() {
	db_password="${OE_DB_PASSWORD:-}"
	[ -n "$db_password" ] && return 0
	[ -r /dev/tty ] || die "OE_DB_PASSWORD=... sh $(me) import FILE"
	printf '%s ' "$(t "Administrator-Passwort (root) von open enventory:" "Administrator (root) password of open enventory:")" > /dev/tty
	stty -echo < /dev/tty 2>/dev/null || true
	read -r db_password < /dev/tty || db_password=""
	stty echo < /dev/tty 2>/dev/null || true
	printf '\n' > /dev/tty
	[ -n "$db_password" ] || die "$(t "kein Passwort angegeben" "no password given")"
}
# runs the import (import_run ...: the command without the options) until it is done or nothing more can be asked
import_loop() {
	opts="$import_opts"
	while :; do
		set +e
		# shellcheck disable=SC2086
		"$@" $opts
		code=$?
		set -e
		case "$code" in
			3) if ask_yes "$(t "Die vorhandene Datenbank gleichen Namens ersetzen? (die Sicherung von eben hat den jetzigen Stand)" "Replace the existing database of that name? (the backup just made keeps the current state)")" n; then opts="$opts --replace"; continue; fi ;;
			5) if interactive; then
					name=$(ask_value "$(t "Die Datei enthält eine Datenbank ohne Namen. Name hier (Buchstaben, Ziffern, _)" "The file holds one database without name. Name here (letters, digits, _)")" "storage")
					[ -n "$name" ] && { opts="$opts --target $name"; continue; }
				fi ;;
		esac
		break
	done
}
check_import_file() {
	[ -n "$import_file" ] || die "$(t "welche Datei?" "which file?") sudo sh $(me) import FILE"
	[ -f "$import_file" ] || die "$(t "Datei nicht gefunden:" "file not found:") $import_file"
}

docker_import() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	check_import_file
	check_docker
	wait_ready
	if compose exec -T open-enventory test -f /run/oe-setup/secret; then
		die "$(t "zuerst open enventory im Browser öffnen und das Administrator-Passwort festlegen" "first open open enventory in the browser and choose the administrator password")"
	fi
	# the repair logs in as root: the administrator password is asked here and not stored (older installations:
	# OE_ROOT_PASSWORD from .env)
	OE_DB_PASSWORD="${OE_DB_PASSWORD:-$(env_value OE_ROOT_PASSWORD)}"
	ask_db_password
	run_step "$(t "Sicherung dieser Installation" "Backup of this installation")" backup_now
	tmp="/tmp/oe-import-$$.$(basename "$import_file" | sed 's/.*\.gz$/sql.gz/; s/.*\.sql$/sql/')"
	compose cp "$import_file" "open-enventory:$tmp" >/dev/null 2>&1 || die "$(t "die Datei kann nicht in den Container kopiert werden" "the file cannot be copied into the container")"
	import_loop compose exec -T -e OE_DB_PASSWORD="$db_password" open-enventory php /var/www/tools/migrate/oe-import.php "$tmp" --web http://localhost/
	compose exec -T open-enventory rm -f "$tmp" || true
	[ "$code" = 0 ] || die "$(t "Import nicht abgeschlossen; diese Installation ist unverändert oder aus der Sicherung wiederherstellbar" "import not completed; this installation is unchanged or restorable from the backup") ($code)"
}

# ---------------------------------------------------------------- another Docker installation: its data, removing it
# its port, e.g. 134.147.110.101:8080 (from its .env, or the default)
port_of() { p=$(sed -n 's/^OE_PORT=//p' "$1/.env" 2>/dev/null | tail -n 1); printf '%s' "${p:-127.0.0.1:$DEFAULT_PORT}"; }
other_state() { docker ps -a --filter "label=com.docker.compose.project.working_dir=$1" --filter "label=com.docker.compose.service=open-enventory" --format '{{.State}}' 2>/dev/null | head -n 1; }
# dump_from FOLDER FILE: all databases (with the user accounts) of the Docker installation in FOLDER into FILE
# (gzip), straight from its container; root logs in through the socket there
dump_from() {
	(cd "$1" && docker compose exec -T open-enventory sh -c 'if command -v mariadb-dump >/dev/null; then d=mariadb-dump; else d=mysqldump; fi; $d -u root --all-databases --single-transaction --routines --events' </dev/null) | gzip > "$2"
	gunzip -c "$2" | tail -n 1 | grep -q "Dump completed" || { echo "the dump is incomplete: $2"; return 1; }
}
# save_other FOLDER WHAT -> the file: a backup of the other installation, kept in this installation's backups/
save_other() {
	src=$1
	if [ "$(other_state "$src")" != running ]; then
		run_step "$(t "Die Installation in $src wird gestartet (für die Sicherung)" "Starting the installation in $src (for the backup)")" sh -c "cd '$src' && docker compose start"
	fi
	i=0; until (cd "$src" && docker compose exec -T open-enventory sh -c 'mariadb-admin ping -u root >/dev/null 2>&1 || mysqladmin ping -u root >/dev/null 2>&1' </dev/null); do
		i=$((i + 1)); [ "$i" -le 45 ] || die "$(t "die Datenbank in $src antwortet nicht" "the database in $src does not answer")"; sleep 2
	done
	mkdir -p "$dir/backups"
	saved="$dir/backups/$2-$(basename "$src")-$(date +%Y-%m-%d_%H%M%S).sql.gz"
	run_step "$(t "Sicherung der Datenbanken in $src" "Backing up the databases in $src")" dump_from "$src" "$saved"
	say "    $saved ($(du -h "$saved" | cut -f1))"
}
# pick_other [FOLDER]: the other installation to work with (given, the only one, or chosen from the list)
pick_other() {
	if [ -n "${1:-}" ]; then
		other=$(CDPATH= cd "$1" 2>/dev/null && pwd) || die "$(t "Ordner nicht gefunden:" "folder not found:") $1"
		[ -f "$other/compose.yaml" ] || die "$(t "in $other ist keine Installation mit Docker" "no installation with Docker in $other")"
		[ "$other" != "$dir" ] || die "$(t "das ist diese Installation selbst" "that is this installation itself")"
		return 0
	fi
	list=$(printf '%s' "$other_docker" | cut -d'|' -f1 | grep . || true)
	[ -n "$list" ] || die "$(t "keine andere Installation mit Docker gefunden; den Ordner angeben:" "no other installation with Docker found; give its folder:") sudo sh $(me) $cmd ORDNER"
	if [ "$(printf '%s\n' "$list" | wc -l)" -eq 1 ]; then other=$list; return 0; fi
	i=0; printf '%s\n' "$list" | while read -r f; do i=$((i + 1)); say "  $i  $f ($(describe_docker "$f"))"; done
	n=$(ask_value "$(t "Welche?" "Which one?")" 1)
	other=$(printf '%s\n' "$list" | sed -n "${n}p")
	[ -n "$other" ] || cancelled
}

# takeover [FOLDER]: the data of the other installation into this one (the other one stays as it is)
docker_takeover() {
	[ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"
	need_root
	check_docker
	pick_other "$other_arg"
	say ""
	say "$(t "Die Daten der Installation in $other werden in diese ($dir) übernommen; $other selbst bleibt unverändert." "The data of the installation in $other is taken into this one ($dir); $other itself stays unchanged.")"
	save_other "$other" takeover
	import_file=$saved
	docker_import
	say ""
	say "$(t "Übernommen. Die Daten aus $other sind jetzt auch hier: http://$(shown_port)" "Taken over. The data from $other is here now as well: http://$(shown_port)")"
	say "$(t "Anmelden wie in der alten Installation. Ist alles gut, kann die alte entfernt werden (Menü: entfernen)." "Log in as in the old installation. When all is well, the old one can be removed (menu: remove).")"
}

# remove [FOLDER]: the other installation stopped and taken away (a backup first; its database on request)
docker_remove() {
	need_root
	check_docker
	pick_other "$other_arg"
	old_port=$(port_of "$other")
	say ""
	say "$(t "Entfernen: open enventory in $other" "Removing: open enventory in $other") ($(describe_docker "$other"))"
	say "$(t "Vorher werden ihre Datenbanken gesichert (nach $dir/backups); ihr Programmordner bleibt liegen." "Its databases are backed up first (into $dir/backups); its program folder stays.")"
	ask_yes "$(t "Wirklich entfernen?" "Really remove it?")" n || cancelled
	save_other "$other" removed
	if ask_yes "$(t "Auch ihre Datenbank (Docker-Volume) löschen? Die Sicherung von eben bleibt." "Delete its database (Docker volume) too? The backup just made stays.")" n; then
		run_step "$(t "Die Installation in $other wird entfernt, mit Datenbank" "Removing the installation in $other, with its database")" sh -c "cd '$other' && docker compose down -v --remove-orphans"
	else
		run_step "$(t "Die Installation in $other wird entfernt (die Datenbank bleibt im Docker-Volume)" "Removing the installation in $other (its database stays in the Docker volume)")" sh -c "cd '$other' && docker compose down --remove-orphans"
	fi
	if grep -qs "$other" /etc/cron.d/open-enventory; then rm -f /etc/cron.d/open-enventory; say "$(t "Ihre nächtliche Sicherung ist abgeschaltet." "Its nightly backup is switched off.")"; fi
	say "$(t "Entfernt. Ihr Programmordner $other kann gelöscht werden: sudo rm -rf $other" "Removed. Its program folder $other can be deleted: sudo rm -rf $other")"
	# its port, here
	if [ -f "$dir/compose.yaml" ] && [ "$other" != "$dir" ] && [ "${old_port##*:}" != "$(current_port | sed 's/.*://')" ]; then
		say ""
		if ask_yes "$(t "Ihren Port ${old_port##*:} für diese Installation übernehmen (jetzt $(current_port))?" "Take its port ${old_port##*:} for this installation (now $(current_port))?")" y; then
			new_port=${old_port##*:}
			docker_port
		fi
	fi
}

# ---------------------------------------------------------------- uninstall: one or more installations on this server
UNINSTALL_BACKUPS=/var/backups/open-enventory # outside the program folders, so a backup outlives removing them
# all installations, one per line: way|folder
all_installs() {
	if [ "$docker_ok" = 1 ]; then
		docker ps -a --filter "label=com.docker.compose.service=open-enventory" --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null |
			grep . | sort -u | sed 's/^/docker|/'
	fi
	if [ -r "$CONF" ]; then printf 'native|%s\n' "$(sed -n 's/^OE_DIR=//p' "$CONF" | tail -n 1)"; fi
}
# a backup of the Docker installation in FOLDER into UNINSTALL_BACKUPS (started for it if needed); prints the file
backup_docker_for_uninstall() {
	mkdir -p "$UNINSTALL_BACKUPS"; chmod 700 "$UNINSTALL_BACKUPS"
	f="$UNINSTALL_BACKUPS/uninstall-$(basename "$1")-$(date +%Y-%m-%d_%H%M%S).sql.gz"
	if [ "$(other_state "$1")" != running ]; then (cd "$1" && docker compose start) >> "$log" 2>&1 || return 1; fi
	# its database must answer (a container just started may still be getting it ready)
	i=0; until (cd "$1" && docker compose exec -T open-enventory sh -c 'mariadb-admin ping -u root >/dev/null 2>&1 || mysqladmin ping -u root >/dev/null 2>&1' </dev/null); do
		i=$((i + 1)); [ "$i" -le 45 ] || return 1; sleep 2
	done
	dump_from "$1" "$f" >> "$log" 2>&1 || { rm -f "$f"; return 1; }
	printf '%s' "$f"
}
# a folder that may be deleted: an open enventory program folder, not / or a home folder itself
deletable_folder() {
	case "$1" in ""|/|/home|/root|/opt|/srv|/usr|/var|/etc|/tmp) return 1 ;; esac
	[ "$1" != "$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)" ] || return 1
	[ -f "$1/compose.yaml" ] && { [ -f "$1/install-linux.sh" ] || [ -d "$1/docker" ]; }
}
uninstall_one() { # uninstall_one WAY FOLDER
	w=$1; f=$2
	say ""
	if [ "$w" = docker ]; then
		say "$(t "Entfernen: open enventory mit Docker in" "Removing: open enventory with Docker in") $f ($(describe_docker "$f"))"
	else
		say "$(t "Entfernen: open enventory direkt auf dem Server, Ordner" "Removing: open enventory directly on the server, folder") $f"
	fi
	if ! ask_yes "$(t "Wirklich entfernen?" "Really remove it?")" n; then say "$(t "Übersprungen." "Skipped.")"; return 0; fi
	# a backup first
	printf '%s ' "$(t "Sicherung der Datenbanken" "Backing up the databases")"
	if [ "$w" = docker ]; then saved=$(backup_docker_for_uninstall "$f") || saved=""
	else
		mkdir -p "$UNINSTALL_BACKUPS"; chmod 700 "$UNINSTALL_BACKUPS"
		saved=$(cd "$f" && sh tools/backup.sh "$UNINSTALL_BACKUPS" 2>>"$log" | tail -n 1 | sed 's/ (.*//') || saved=""
	fi
	if [ -n "$saved" ] && [ -f "$saved" ]; then
		say "$(t "fertig" "done"): $saved"
	else
		say "$(t "nicht möglich" "not possible")"
		ask_yes "$(t "Ohne Sicherung weiter entfernen?" "Remove it without a backup?")" n || { say "$(t "Übersprungen." "Skipped.")"; return 0; }
	fi
	if [ "$w" = docker ]; then
		if ask_yes "$(t "Auch ihre Datenbank (Docker-Volume) löschen?" "Delete its database (Docker volume) too?")" n; then
			run_step "$(t "Container, Image und Datenbank werden entfernt" "Removing container, image and database")" sh -c "cd '$f' && docker compose down -v --rmi local --remove-orphans"
		else
			run_step "$(t "Container und Image werden entfernt (die Datenbank bleibt im Docker-Volume)" "Removing container and image (the database stays in the Docker volume)")" sh -c "cd '$f' && docker compose down --rmi local --remove-orphans"
		fi
	else
		# directly on the server: open enventory's part of Apache, the first-use service, the configuration; Apache,
		# PHP and MariaDB stay (other sites may use them), and so do the databases in MariaDB
		a2disconf -q open-enventory >/dev/null 2>&1 || true; rm -f "$APACHE_CONF"
		if [ -f "$APACHE_SITE" ]; then a2dissite -q open-enventory >/dev/null 2>&1 || true; rm -f "$APACHE_SITE"; a2ensite -q 000-default >/dev/null 2>&1 || true; fi
		svc reload apache2 >> "$log" 2>&1 || true
		if [ -d /run/systemd/system ]; then systemctl disable --now open-enventory-setup.service >> "$log" 2>&1 || true; rm -f /etc/systemd/system/open-enventory-setup.service; systemctl daemon-reload || true; fi
		rm -f "$CONF"
		say "$(t "Apache, PHP und MariaDB bleiben installiert, die Datenbanken von open enventory in MariaDB auch (löschen: sudo mariadb, dann DROP DATABASE storage;)." "Apache, PHP and MariaDB stay installed, and so do open enventory's databases in MariaDB (to delete them: sudo mariadb, then DROP DATABASE storage;).")"
	fi
	if grep -qs "$f" /etc/cron.d/open-enventory; then rm -f /etc/cron.d/open-enventory; fi
	if deletable_folder "$f"; then
		if ask_yes "$(t "Auch den Programmordner $f löschen?" "Delete the program folder $f too?")" n; then
			rm -rf "$f" && say "$(t "Gelöscht:" "Deleted:") $f"
		else
			say "$(t "Der Programmordner bleibt:" "The program folder stays:") $f"
		fi
	fi
	say "$(t "Entfernt." "Removed.")"
}
do_uninstall() {
	need_root
	mkdir -p "$UNINSTALL_BACKUPS"; chmod 700 "$UNINSTALL_BACKUPS"
	log="$UNINSTALL_BACKUPS/uninstall.log" # the program folders may go
	list=$(all_installs)
	if [ -z "$list" ]; then say "$(t "Keine Installation von open enventory gefunden." "No installation of open enventory found.")"; exit 0; fi
	say ""
	say "$(t "Installationen von open enventory auf diesem Rechner:" "Installations of open enventory on this computer:")"
	n=0
	while IFS='|' read -r w f; do
		n=$((n + 1))
		if [ "$w" = docker ]; then say "  $n  $f ($(t "mit Docker" "with Docker"), $(describe_docker "$f"))"; else say "  $n  $f ($(t "direkt auf dem Server" "directly on the server"))"; fi
	done <<LIST
$list
LIST
	interactive || die "$(t "Deinstallieren nur mit Rückfragen (im Terminal)" "uninstalling only with questions (in a terminal)")"
	sel=$(ask_value "$(t "Welche entfernen? Nummern, z. B. 1 oder 1 2 (Enter: keine)" "Which ones to remove? Numbers, e.g. 1 or 1 2 (Enter: none)")" "")
	[ -n "$sel" ] || cancelled
	for k in $(printf '%s' "$sel" | tr ',;' '  '); do
		case "$k" in *[!0-9]*|"") say "$(t "Unbekannte Nummer:" "Unknown number:") $k"; continue ;; esac
		line=$(printf '%s\n' "$list" | sed -n "${k}p")
		[ -n "$line" ] || { say "$(t "Unbekannte Nummer:" "Unknown number:") $k"; continue; }
		uninstall_one "${line%%|*}" "${line#*|}"
	done
	say ""
	say "$(t "Fertig. Sicherungen (falls gemacht) in" "Done. Backups (if made) in") $UNINSTALL_BACKUPS"
}

# ================================================================ way 2: directly on the server
# services with or without systemd (containers)
svc() { # svc ACTION NAME
	if [ -d /run/systemd/system ]; then systemctl "$1" "$2"
	else service "$2" "$1" || { sleep 2; service "$2" "$1"; }; fi # init scripts: the old process may still be stopping
}

check_system() {
	[ -r /etc/os-release ] || die "$(t "unbekanntes System" "unknown system")"
	# shellcheck disable=SC1091
	. /etc/os-release
	major=${VERSION_ID%%.*}
	case "${ID:-}" in
		ubuntu) [ "${major:-0}" -ge 24 ] 2>/dev/null || die "$(t "Ubuntu 24.04 oder neuer nötig (hier:" "Ubuntu 24.04 or newer needed (here:") ${PRETTY_NAME:-?})" ;;
		debian) [ "${major:-0}" -ge 12 ] 2>/dev/null || die "$(t "Debian 12 oder neuer nötig (hier:" "Debian 12 or newer needed (here:") ${PRETTY_NAME:-?})" ;;
		*) die "$(t "nur Ubuntu und Debian; sonst bitte mit Docker installieren (--docker)" "only Ubuntu and Debian; otherwise please install with Docker (--docker)") (${PRETTY_NAME:-?})" ;;
	esac
	os_name=${PRETTY_NAME:-$ID $VERSION_ID}
	# another web server on port 80, or Oracle MySQL instead of MariaDB: better the Docker installation
	if command -v nginx >/dev/null 2>&1 && ! command -v apache2 >/dev/null 2>&1; then
		die "$(t "auf diesem Server läuft nginx; bitte mit Docker installieren (--docker) (eigener Port, nginx davor)" "nginx runs on this server; please install with Docker (--docker) (own port, nginx in front)")"
	fi
	if dpkg -s mysql-server >/dev/null 2>&1 || dpkg -s mysql-community-server >/dev/null 2>&1; then
		die "$(t "auf diesem Server ist MySQL installiert, open enventory braucht MariaDB; bitte mit Docker installieren (--docker)" "MySQL is installed on this server, open enventory needs MariaDB; please install with Docker (--docker)")"
	fi
	have_apache=0; command -v apache2 >/dev/null 2>&1 && have_apache=1
	have_mariadb=0; command -v mariadbd >/dev/null 2>&1 && have_mariadb=1
	# the application: app/ in the project folder; older checkouts held it in the folder itself or in a
	# subfolder open_enventory_<date>
	if [ -f "$dir/app/index.php" ]; then app=$dir/app; elif [ -f "$dir/index.php" ]; then app=$dir; else app=$(ls -d "$dir"/open_enventory_*/ 2>/dev/null | sort | tail -n 1); app=${app%/}; fi
	[ -n "$app" ] && [ -f "$app/index.php" ] || die "$(t "die Programmdateien fehlen in" "the program files are missing in") $dir"
}

load_conf() {
	OE_PATH=/open-enventory; OE_ACCESS=""; OE_LAN_CIDR=""; OE_PREVIEWS=yes; OE_BACKUP=yes
	# shellcheck disable=SC1090
	if [ -r "$CONF" ]; then . "$CONF"; fi
}
save_conf() {
	mkdir -p "$CONF_DIR"
	cat > "$CONF" <<EOF
# open enventory, installation directly on the server (install-linux.sh); no passwords in here
OE_DIR=$dir
OE_PATH=$OE_PATH
OE_ACCESS=$OE_ACCESS
OE_LAN_CIDR=$OE_LAN_CIDR
OE_PREVIEWS=$OE_PREVIEWS
OE_BACKUP=$OE_BACKUP
EOF
}

ask_questions() {
	detected_ip=""; detected_cidr=""
	detect_lan || true
	server=${detected_ip:-$(hostname -I 2>/dev/null | awk '{print $1}')}
	server=${server:-localhost}

	say "1) $(t "Adresse: unter welchem Pfad soll open enventory erreichbar sein?" "Address: under which path should open enventory be reachable?")"
	say "   $(t "Vorschlag: http://$server/open-enventory, neben anderen Webseiten dieses Servers." "Suggested: http://$server/open-enventory, next to other web sites of this server.")"
	say "   $(t "Nur / eingeben, wenn der Server allein für open enventory da ist." "Enter just / if the server is only for open enventory.")"
	while :; do
		OE_PATH=$(ask_value "   $(t "Pfad" "Path")" "$OE_PATH")
		case "$OE_PATH" in /*) ;; *) OE_PATH="/$OE_PATH" ;; esac
		[ "$OE_PATH" = "/" ] || OE_PATH=${OE_PATH%/}
		if printf '%s' "$OE_PATH" | grep -Eq '^/([A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*)?$'; then break; fi
		say "   $(t "nur Buchstaben, Ziffern, . _ - und /" "only letters, digits, . _ - and /")"
		interactive || die "invalid path: $OE_PATH"
	done
	say ""

	say "2) $(t "Wer soll open enventory benutzen?" "Who will use open enventory?")"
	say "   1  $(t "nur dieser Server (Zugriff von außen später über HTTPS-Proxy)" "only this server (access from outside later through an HTTPS proxy)")"
	say "   2  $(t "Rechner im lokalen Netz" "computers in the local network")${detected_cidr:+ $detected_cidr}"
	say "   3  $(t "alle (der Server ist durch eine Firewall geschützt)" "everyone (the server is protected by a firewall)")"
	case "$OE_ACCESS" in local) def=1 ;; lan) def=2 ;; all) def=3 ;; *) if [ -n "$detected_cidr" ]; then def=2; else def=1; fi ;; esac
	choice=$(ask_value "   $(t "Auswahl" "Choice")" "$def")
	case "$choice" in
		1) OE_ACCESS=local; OE_LAN_CIDR="" ;;
		2) OE_ACCESS=lan
			if [ -n "$detected_cidr" ] && [ -z "$OE_LAN_CIDR" ]; then OE_LAN_CIDR=$detected_cidr; fi
			OE_LAN_CIDR=$(ask_value "   $(t "Erlaubtes Netz" "Allowed network")" "${OE_LAN_CIDR:-192.168.1.0/24}")
			valid_cidr "$OE_LAN_CIDR" || die "$(t "ungültiges Netz:" "invalid network:") $OE_LAN_CIDR" ;;
		3) OE_ACCESS=all; OE_LAN_CIDR="" ;;
		*) die "$(t "bitte 1, 2 oder 3 wählen" "please choose 1, 2 or 3")" ;;
	esac
	say ""

	say "3) $(t "Vorschaubilder für PDF- und TIFF-Anhänge (Ghostscript, Poppler, ImageMagick, etwa 100 MB)?" "Previews of PDF and TIFF attachments (Ghostscript, Poppler, ImageMagick, about 100 MB)?")"
	if ask_yes "  " "$(if [ "$OE_PREVIEWS" = yes ]; then echo y; else echo n; fi)"; then OE_PREVIEWS=yes; else OE_PREVIEWS=no; fi
	say ""
	say "4) $(t "Jede Nacht um 02:15 eine Datensicherung nach" "A database backup every night at 02:15 into") $dir/backups?"
	if ask_yes "  " "$(if [ "$OE_BACKUP" = yes ]; then echo y; else echo n; fi)"; then OE_BACKUP=yes; else OE_BACKUP=no; fi
	say ""
}

native_address() {
	server=${server:-$(hostname -I 2>/dev/null | awk '{print $1}')}
	address="http://${server:-localhost}$( [ "$OE_PATH" = "/" ] && printf '/' || printf '%s' "$OE_PATH")"
}
summary() {
	native_address
	say "$(t "Zusammenfassung" "Summary") ($os_name):"
	say "  $(t "Adresse:" "Address:")      $address"
	case "$OE_ACCESS" in
		local) say "  $(t "Zugriff:      nur dieser Server" "Access:       only this server")" ;;
		lan) say "  $(t "Zugriff:      lokales Netz" "Access:       local network") $OE_LAN_CIDR" ;;
		all) say "  $(t "Zugriff:      alle" "Access:       everyone")" ;;
	esac
	say "  $(t "Komponenten:  " "Components:   ")Apache$( [ "$have_apache" = 1 ] && t " (vorhanden)" " (present)"), PHP, MariaDB$( [ "$have_mariadb" = 1 ] && t " (vorhanden, wird mitbenutzt)" " (present, shared)")$( [ "$OE_PREVIEWS" = yes ] && t ", Vorschaubilder" ", previews")"
	say "  $(t "Programm:     " "Program:      ")$app"
	say "  $(t "Sicherung:    " "Backups:      ")$( [ "$OE_BACKUP" = yes ] && t "jede Nacht nach $dir/backups" "every night into $dir/backups" || t "nur von Hand" "manual only")"
	if [ "$OE_PATH" = "/" ] && [ -n "$(ls /etc/apache2/sites-enabled 2>/dev/null | grep -v '^000-default' || true)" ]; then
		say "  $(t "Achtung: open enventory wird die Hauptseite; andere Seiten dieses Apache bleiben, die Standardseite wird ersetzt." "Note: open enventory becomes the main site; other sites of this Apache stay, the default site is replaced.")"
	fi
	say ""
}

install_packages() {
	apt-get update
	pkgs="apache2 libapache2-mod-php php-cli php-mysql php-gd php-mbstring php-intl php-xml php-zip php-curl php-pear mariadb-server mariadb-client ca-certificates git iproute2 cron"
	if [ "$OE_PREVIEWS" = yes ]; then pkgs="$pkgs ghostscript poppler-utils imagemagick"; fi
	# shellcheck disable=SC2086
	DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends $pkgs
}

php_version() { php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;'; }

configure() {
	v=$(php_version)
	php -r 'exit(PHP_VERSION_ID >= 80200 ? 0 : 1);' || { echo "PHP $v is too old (8.2 or newer needed)"; return 1; }
	# the same PHP and MariaDB settings as the Docker container
	for d in /etc/php/"$v"/apache2/conf.d /etc/php/"$v"/cli/conf.d; do
		[ -d "$d" ] && cp "$dir/docker/php.ini" "$d/99-open-enventory.ini"
	done
	mkdir -p /etc/mysql/mariadb.conf.d
	cp "$dir/docker/mariadb.cnf" /etc/mysql/mariadb.conf.d/99-open-enventory.cnf
	svc restart mariadb

	# who may connect
	case "$OE_ACCESS" in
		local) require="Require local" ;;
		lan) require="Require local
		Require ip $OE_LAN_CIDR" ;;
		*) require="Require all granted" ;;
	esac
	directory="<Directory \"$app\">
	Options FollowSymLinks
	AllowOverride None
	DirectoryIndex index.php
	<RequireAny>
		$require
	</RequireAny>
	# the repository's own files next to the application are not served
	<FilesMatch \"^(compose\.yaml|install-.*\.sh|.*\.md|.*\.log|\.dockerignore|\.gitignore|\.gitattributes|\.env|\.install-state)$\">
		Require all denied
	</FilesMatch>
</Directory>"
	for d in .git docker tools vectormol2 backups dist; do
		directory="$directory
<Directory \"$app/$d\">
	Require all denied
</Directory>"
	done
	a2enmod -q "php$v" >/dev/null 2>&1 || true
	if [ "$OE_PATH" = "/" ]; then
		# open enventory is the main site
		rm -f "$APACHE_CONF"; a2disconf -q open-enventory >/dev/null 2>&1 || true
		cat > "$APACHE_SITE" <<EOF
# open enventory as the main site (install-linux.sh; written again on each update)
<VirtualHost *:80>
	DocumentRoot "$app"
	$directory
	ErrorLog \${APACHE_LOG_DIR}/open-enventory-error.log
	CustomLog \${APACHE_LOG_DIR}/open-enventory-access.log combined
</VirtualHost>
EOF
		a2dissite -q 000-default >/dev/null 2>&1 || true
		a2ensite -q open-enventory
	else
		# open enventory under a path, next to other sites
		if [ -f "$APACHE_SITE" ]; then a2dissite -q open-enventory >/dev/null 2>&1 || true; rm -f "$APACHE_SITE"; a2ensite -q 000-default >/dev/null 2>&1 || true; fi
		cat > "$APACHE_CONF" <<EOF
# open enventory under $OE_PATH (install-linux.sh; written again on each update)
Alias $OE_PATH "$app"
$directory
EOF
		a2enconf -q open-enventory
	fi
	apache2ctl configtest
	svc restart apache2
}

# first use: single-use account for the browser page; at every boot as long as the password is not set
setup_first_use() {
	if [ -d /run/systemd/system ]; then
		cat > /etc/systemd/system/open-enventory-setup.service <<EOF
[Unit]
Description=open enventory: first use (administrator password chosen in the browser)
After=mariadb.service
Requires=mariadb.service

[Service]
Type=oneshot
ExecStart=/bin/sh $dir/tools/oe-setup-init.sh www-data
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
		systemctl daemon-reload
		systemctl enable open-enventory-setup.service
		systemctl restart open-enventory-setup.service
	else
		sh "$dir/tools/oe-setup-init.sh" www-data
	fi
}

native_cron() {
	if [ "$OE_BACKUP" = yes ]; then
		mkdir -p /etc/cron.d
		cat > /etc/cron.d/open-enventory <<CRON
# open enventory: nightly database backup into $dir/backups (install-linux.sh)
15 2 * * * root cd "$dir" && sh tools/backup.sh >/dev/null
CRON
		chmod 644 /etc/cron.d/open-enventory
	else
		rm -f /etc/cron.d/open-enventory
	fi
}

local_url() { printf 'http://127.0.0.1%s' "$( [ "$OE_PATH" = "/" ] && printf '/' || printf '%s/' "$OE_PATH")"; }
check_web() {
	php -r '$b=@file_get_contents($argv[1]."index.php"); exit($b!==false && stripos($b,"enventory")!==false ? 0 : 1);' "$(local_url)"
}
setup_pending() { [ -f /run/oe-setup/secret ]; }

readable_for_web() {
	if command -v runuser >/dev/null 2>&1; then runuser -u www-data -- test -r "$app/index.php"; else su -s /bin/sh -c "test -r '$app/index.php'" www-data; fi
}

native_done() {
	native_address
	if setup_pending; then pending=1; else pending=0; fi
	tell_done "$address" "$pending" "${1:-}"
}

# set up from the settings in install.conf: packages, Apache and PHP, first login, backups, check
native_apply() {
	save_conf # first: an installation that stops half-way continues with these answers
	state_set way native
	state_set step packages
	run_step "$(t "Pakete werden installiert (Apache, PHP, MariaDB)" "Installing packages (Apache, PHP, MariaDB)")" install_packages
	readable_for_web || die "$(t "der Webserver (www-data) kann $app nicht lesen; den Projektordner z. B. nach /opt/open-enventory legen" "the web server (www-data) cannot read $app; put the project folder e.g. into /opt/open-enventory")"
	svc start mariadb >> "$log" 2>&1 || true
	state_set step configure
	run_step "$(t "open enventory wird eingerichtet" "Setting up open enventory")" configure
	state_set step firstuse
	run_step "$(t "Erste Anmeldung / Konten" "First login / accounts")" setup_first_use
	native_cron
	state_set step check
	run_step "$(t "Prüfen der Webseite" "Checking the web page")" check_web
	state_set step "done"
}

native_install() {
	need_root
	check_system
	load_conf
	say ""
	if [ -n "$resume_from" ]; then
		say "open enventory – $(t "die Installation direkt auf dem Server wird fortgesetzt" "continuing the installation directly on the server")"
		say "$(t "(alle Details im Log:" "(all details in the log:") $(log_link))"
		say ""
		summary # the answers given before
	else
		say "open enventory – $(t "Installation direkt auf dem Server" "installation directly on the server")"
		say "$(t "(alle Details im Log:" "(all details in the log:") $(log_link))"
		say ""
		ask_questions
		summary
		ask_yes "$(t "Installieren?" "Install?")" y || cancelled
	fi
	say ""
	native_apply
	native_done open
	[ "$OE_ACCESS" = local ] || say "$(t "Hinweis: Ohne HTTPS werden Anmeldungen unverschlüsselt übertragen; HTTPS einrichten: siehe README." "Note: without HTTPS, logins travel unencrypted; setting up HTTPS: see README.")"
	say "($(t "Wartung, Backups und Import:" "Maintenance, backups and import:") sudo sh $(me) --help)"
}

native_update() {
	need_root
	[ -r "$CONF" ] || die "$(t "keine Installation gefunden; zuerst installieren" "no installation found; install first")"
	check_system
	load_conf
	run_step "$(t "Sicherung vor dem Update" "Backup before the update")" backup_now
	update_code
	check_system # the program folder may have moved (older checkouts: a subfolder)
	native_apply
	say "$(t "Update fertig." "Update done.")"
	native_done
}

native_repair() {
	need_root
	[ -r "$CONF" ] || die "$(t "keine Installation gefunden; zuerst installieren" "no installation found; install first")"
	check_system
	load_conf
	native_apply
	say "$(t "Reparatur fertig: neu eingerichtet, Daten und Einstellungen sind geblieben." "Repair done: set up again, data and settings stayed.")"
	native_done
}

native_status() {
	load_conf
	for s in apache2 mariadb; do
		if svc status "$s" >/dev/null 2>&1; then say "$s: $(t "läuft" "running")"; else say "$s: $(t "läuft NICHT" "NOT running")"; fi
	done
	if check_web; then say "$(t "Webseite: antwortet" "web page: answers") ($(local_url))"; else say "$(t "Webseite: antwortet NICHT" "web page: does NOT answer") ($(local_url))"; exit 1; fi
	if setup_pending; then say "$(t "Das Administrator-Passwort ist noch nicht festgelegt: Webseite öffnen." "The administrator password is not set yet: open the web page.")"; fi
}

native_import() {
	need_root
	load_conf
	check_import_file
	setup_pending && die "$(t "zuerst die Webseite öffnen und das Administrator-Passwort festlegen" "first open the web page and choose the administrator password")"
	ask_db_password
	run_step "$(t "Sicherung dieser Installation" "Backup of this installation")" backup_now
	import_loop env OE_DB_PASSWORD="$db_password" php "$dir/tools/migrate/oe-import.php" "$import_file" --web "$(local_url)"
	[ "$code" = 0 ] || die "$(t "Import nicht abgeschlossen; aus der Sicherung wiederherstellbar" "import not completed; restorable from the backup") ($code)"
}

# ================================================================ started on its own: get the program folder
# a finished installation in FOLDER that runs or ran: its program files are not touched here
installation_running_in() {
	if [ "$docker_ok" = 1 ] && docker ps -a --filter "label=com.docker.compose.project.working_dir=$1" --filter "label=com.docker.compose.service=open-enventory" --format '{{.State}}' 2>/dev/null | grep -qv '^created$'; then
		step=$(sed -n 's/^step=//p' "$1/$STATE_FILE" 2>/dev/null | tail -n 1)
		[ -z "$step" ] || [ "$step" = "done" ]
		return
	fi
	[ -r "$CONF" ] && [ "$(sed -n 's/^OE_DIR=//p' "$CONF" | tail -n 1)" = "$1" ] || return 1
	step=$(sed -n 's/^step=//p' "$1/$STATE_FILE" 2>/dev/null | tail -n 1)
	[ -z "$step" ] || [ "$step" = "done" ]
}
get_program() {
	need_root
	say ""
	if ! command -v git >/dev/null 2>&1; then
		command -v apt-get >/dev/null 2>&1 || die "$(t "bitte zuerst git installieren" "please install git first")"
		run_step "$(t "Git wird installiert" "Installing Git")" sh -c 'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y git ca-certificates'
	fi
	if [ ! -e "$dir" ] || [ -z "$(ls -A "$dir" 2>/dev/null)" ]; then
		mkdir -p "$(dirname "$dir")"
		run_step "$(t "open enventory wird nach $dir geholt" "Fetching open enventory into $dir")" git clone -b "$BOOT_BRANCH" "$REPO_HTTPS" "$dir"
	elif [ -d "$dir/.git" ]; then
		if installation_running_in "$dir"; then
			say "$(t "In $dir ist open enventory installiert; das Programm dort bleibt vorerst, wie es ist." "open enventory is installed in $dir; the program there stays as it is for now.")"
		else
			say "$(t "In $dir liegt schon ein Programmordner ohne laufende Installation (eine ältere Fassung oder eine abgebrochene Installation); er wird auf den neuen Stand gebracht." "$dir holds a program folder without a running installation (an older copy or an installation that stopped); it is brought to the new version.")"
			update_code
		fi
	else
		die "$(t "$dir gibt es schon, ist aber kein Programmordner von open enventory; einen anderen Ordner angeben: --dir ORDNER" "$dir exists but is no program folder of open enventory; give another folder: --dir FOLDER")"
	fi
	[ -f "$dir/compose.yaml" ] || die "$(t "die Programmdateien fehlen in" "the program files are missing in") $dir"
	[ -f "$dir/install-linux.sh" ] && self="$dir/install-linux.sh"
	cat "$log" >> "$dir/install.log" 2>/dev/null || true
	use_dir "$dir"
}
if [ "$bootstrap" = 1 ] && [ "$cmd" != uninstall ]; then get_program; fi # uninstalling fetches nothing

# ================================================================ what is installed, and where
native_dir=""
if [ -r "$CONF" ]; then native_dir=$(sed -n 's/^OE_DIR=//p' "$CONF" | tail -n 1); native_dir=${native_dir:-$dir}; fi
# A Docker installation here: its container has run, or its database volume is there; without a running Docker: its
# .env. A container that was only created belongs to an installation that stopped before the start.
own_docker=0; own_state=""
if [ "$docker_ok" = 1 ]; then
	own_state=$(docker ps -a --filter "label=com.docker.compose.project.working_dir=$dir" --filter "label=com.docker.compose.service=open-enventory" --format '{{.State}}' 2>/dev/null | head -n 1)
	case "$own_state" in ""|created) ;; *) own_docker=1 ;; esac
	project=$(basename "$dir" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9_-')
	docker volume inspect "${project}_oe-db" >/dev/null 2>&1 && own_docker=1
elif [ -f "$dir/.env" ]; then own_docker=1
fi
# An installation here that stopped half-way: continued at the step it stopped at.
resume_step=""; unfinished_way=""
s=$(state_get step)
if [ -n "$s" ] && [ "$s" != "done" ]; then resume_step=$s; unfinished_way=$(state_get way); unfinished_way=${unfinished_way:-docker}
elif [ "$own_state" = created ]; then resume_step=start; unfinished_way=docker # by an earlier installer, without notes
fi
[ -z "$resume_step" ] || own_docker=0
# Docker installations in other folders, and containers no compose project started
other_docker=""; loose_docker=""
docker_list=$(docker_installs)
while IFS='|' read -r wd name ports state; do
	[ -n "$name" ] || continue
	if [ -z "$wd" ]; then loose_docker="$loose_docker$wd|$name|$ports|$state
"
	elif [ "$wd" != "$dir" ] && [ -f "$wd/compose.yaml" ]; then
		case "$other_docker" in *"$wd|"*) ;; *) other_docker="$other_docker$wd|$name|$ports|$state
" ;; esac
	fi
done <<LIST
$docker_list
LIST

describe_docker() { # describe_docker FOLDER -> where it listens and whether it runs
	info=$(docker ps -a --filter "label=com.docker.compose.project.working_dir=$1" --filter "label=com.docker.compose.service=open-enventory" --format '{{.Ports}}|{{.State}}' 2>/dev/null | head -n 1)
	at=$(published "${info%|*}")
	case "$at" in 0.0.0.0:*) ip1=$(server_ip); [ -z "$ip1" ] || at="$ip1:${at##*:}" ;; esac
	state=${info##*|}
	printf '%s' "${at:+http://$at, }$(if [ "$state" = running ]; then t "läuft" "running"; else t "läuft nicht" "not running"; fi)"
}
# the date of the program in FOLDER (its last commit), empty without Git
version_of() { git -c safe.directory="$1" -C "$1" log -1 --format=%cd --date=short 2>/dev/null || true; }
way_name() { if [ "$1" = native ]; then t "direkt auf dem Server" "directly on the server"; else t "mit Docker" "with Docker"; fi; }

# the installation to look after: a finished one here first, else one found in another folder
target=""; target_way=""
if [ "$own_docker" = 1 ] && [ "$way" != native ]; then target=$dir; target_way=docker
elif [ -n "$native_dir" ] && [ "$native_dir" = "$dir" ] && [ "$unfinished_way" != native ] && [ "$way" != docker ]; then target=$dir; target_way=native
elif [ -n "$other_docker" ] && [ "$way" != native ]; then target=$(printf '%s' "$other_docker" | head -n 1); target=${target%%|*}; target_way=docker
elif [ -n "$native_dir" ] && [ "$native_dir" != "$dir" ] && [ "$way" != docker ]; then target=$native_dir; target_way=native
fi

if [ -n "$loose_docker" ] && [ "$cmd" = install ]; then
	say ""
	printf '%s' "$loose_docker" | while IFS='|' read -r wd name ports state; do
		if [ -n "$name" ]; then say "$(t "Gefunden: Docker-Container $name (nicht von diesem Installer angelegt)" "Found: Docker container $name (not set up by this installer)")${ports:+, $ports}"; fi
	done
fi
say_unfinished() {
	say "$(t "Gefunden: eine nicht fertige Installation" "Found: an installation that did not finish") $(way_name "$unfinished_way") $(t "in" "in") $dir ($(t "abgebrochen" "stopped") $(step_name "$resume_step"))"
}
continue_here() { resume_from=$resume_step; way=$unfinished_way; cmd=install; }

if [ "$cmd" = uninstall ]; then do_uninstall; exit 0; fi

# ---------------------------------------------------------------- an installation is there: what to do
if [ -n "$target" ]; then
	elsewhere=0; [ "$target" = "$dir" ] || elsewhere=1
	say ""
	if [ "$target_way" = docker ]; then
		say "$(t "Gefunden: open enventory mit Docker in" "Found: open enventory with Docker in") $target ($(describe_docker "$target"))"
	else
		say "$(t "Gefunden: open enventory direkt auf dem Server, Ordner" "Found: open enventory directly on the server, folder") $target"
	fi
	# a second installation in another folder, and one here that stopped half-way, are named too
	printf '%s' "$other_docker" | while IFS='|' read -r wd name ports state; do
		if [ -n "$wd" ] && [ "$wd" != "$target" ]; then say "$(t "Außerdem: open enventory mit Docker in" "Also: open enventory with Docker in") $wd ($(describe_docker "$wd"))"; fi
	done
	if [ "$elsewhere" = 1 ] && [ -n "$resume_step" ]; then say_unfinished; fi
	if [ "$cmd" = install ] && [ "$elsewhere" = 1 ] && { [ "$cmd_given" = 1 ] || ! interactive; }; then
		# "install" given, or no questions: the installation here (continued, or new); the other one stays as it is
		target=""
		if [ -n "$resume_step" ]; then continue_here; fi
	fi
	if [ -n "$target" ] && [ -z "$way" ] && [ "$cmd" = install ] && { [ "$cmd_given" = 1 ] || ! interactive; }; then
		say "$(t "Darum geht es auf diesem Weg weiter (eine neue Installation auf dem anderen Weg: --docker oder --direct)." "So it goes on this way (a new installation the other way: --docker or --direct).")"
	fi
	if [ -n "$target" ] && [ "$cmd_given" = 0 ] && interactive; then
		say ""
		v_there=$(version_of "$target"); v_new=$(version_of "$dir")
		say "$(t "Mit der Installation in $target" "With the installation in $target")${v_there:+ ($(t "Programmstand" "program of") $v_there)}:"
		say "  1  $(t "auf die neue Version bringen: zuerst ihre Datenbank sichern (nach $target/backups), dann die neue Version dorthin holen und neu bauen; Daten und Einstellungen bleiben" "bring it to the new version: first back up its database (into $target/backups), then get the new version there and build again; data and settings stay")"
		say "  2  $(t "reparieren: ihre vorhandene Version unverändert neu bauen und starten (nichts Neues, wenn sie nicht mehr richtig läuft)" "repair: build and start the version it has again, unchanged (nothing new; for when it does not run properly)")"
		if [ "$target_way" = docker ]; then
			say "  3  $(t "ihren Port ändern" "change its port") ($(cd "$target" && sed -n 's/^OE_PORT=//p' .env 2>/dev/null | tail -n 1 | grep . || echo "127.0.0.1:$DEFAULT_PORT"))"
			say "  4  $(t "ihren Zugriff ändern (nur dieser Server / lokales Netz)" "change its access (only this server / local network)")"
		else
			say "  3  $(t "ihre Einstellungen ändern (Pfad, Zugriff, Vorschaubilder, Sicherung)" "change its settings (path, access, previews, backups)")"
		fi
		say "  5  $(t "ihren Status anzeigen" "show its status")"
		if [ "$elsewhere" = 1 ] && [ -n "$resume_step" ]; then
			say "$(t "Oder hier in $dir" "Or here in $dir")${v_new:+ ($(t "Programmstand" "program of") $v_new)}:"
			say "  6  $(t "die abgebrochene Installation dieser Version fortsetzen, neben der anderen (eigener Port); die andere bleibt unberührt" "continue the installation of this version that stopped, next to the other one (a port of its own); the other one stays untouched")"
		elif [ "$elsewhere" = 1 ] && [ "$target_way" = docker ]; then
			say "$(t "Oder hier in $dir" "Or here in $dir")${v_new:+ ($(t "Programmstand" "program of") $v_new)}:"
			say "  6  $(t "diese Version zusätzlich installieren, neben der anderen (eigener Port); die andere bleibt unberührt" "install this version as well, next to the other one (a port of its own); the other one stays untouched")"
		fi
		# this one is here: the other installations, their data and removing them
		others=$(printf '%s' "$other_docker" | cut -d'|' -f1 | grep . || true)
		if [ "$elsewhere" = 0 ] && [ "$target_way" = docker ] && [ -n "$others" ]; then
			if [ "$(printf '%s\n' "$others" | wc -l)" -eq 1 ]; then
				v_other=$(version_of "$others")
				say "$(t "Mit der anderen Installation in $others" "With the other installation in $others")${v_other:+ ($(t "Programmstand" "program of") $v_other)}:"
			else
				say "$(t "Mit einer der anderen Installationen (Auswahl folgt):" "With one of the other installations (chosen next):")"
			fi
			say "  7  $(t "ihre Daten hierher übernehmen (sie bleibt dabei unverändert; diese hier wird vorher gesichert)" "take its data into this one (it stays unchanged; this one is backed up first)")"
			say "  8  $(t "sie entfernen (vorher Sicherung; ihre Datenbank auf Wunsch behalten; danach ihren Port hier übernehmen)" "remove it (a backup first; its database kept on request; then take its port for this one)")"
		fi
		say "$(t "Oder:" "Or:")"
		say "  9  $(t "deinstallieren: eine oder mehrere Installationen auf diesem Rechner entfernen (Auswahl folgt)" "uninstall: remove one or more installations on this computer (chosen next)")"
		say "  0  $(t "Abbrechen" "Cancel")"
		choice=$(ask_value "$(t "Auswahl" "Choice")" 1)
		case "$choice" in
			1) cmd=update ;;
			2) cmd=repair ;;
			3) if [ "$target_way" = docker ]; then cmd=port; else cmd=install; fi ;;
			4) [ "$target_way" = docker ] || cancelled; cmd=install ;;
			5) cmd=status ;;
			6) [ "$elsewhere" = 1 ] || cancelled
				target=""
				if [ -n "$resume_step" ]; then continue_here
				else [ "$target_way" = docker ] || cancelled; way=docker; cmd=install; fi ;;
			7) [ "$elsewhere" = 0 ] && [ -n "$others" ] || cancelled; cmd=takeover ;;
			8) [ "$elsewhere" = 0 ] && [ -n "$others" ] || cancelled; cmd=remove ;;
			9) do_uninstall; exit 0 ;;
			*) cancelled ;;
		esac
	fi
	if [ -n "$target" ]; then
		use_dir "$target"; way=$target_way
		if [ "$elsewhere" = 1 ] && [ "$cmd" != status ]; then
			say "$(t "Die Installation in $dir wird bearbeitet (mit diesem Installer)." "Working on the installation in $dir (with this installer).")"
		fi
	fi
# ---------------------------------------------------------------- only an installation here that stopped half-way
elif [ -n "$resume_step" ] && [ "$cmd" = install ]; then
	say ""
	say_unfinished
	if [ "$cmd_given" = 0 ] && interactive; then
		say "  1  $(t "Fortsetzen: dort weitermachen, wo sie abgebrochen ist (mit den Antworten von vorhin)" "Continue where it stopped (with the answers given before)")"
		say "  2  $(t "Neu beginnen: alle Fragen noch einmal" "Start again: all questions once more")"
		say "  9  $(t "deinstallieren: eine oder mehrere Installationen auf diesem Rechner entfernen (Auswahl folgt)" "uninstall: remove one or more installations on this computer (chosen next)")"
		say "  0  $(t "Abbrechen" "Cancel")"
		case "$(ask_value "$(t "Auswahl" "Choice")" 1)" in
			1) continue_here ;;
			2) way=$unfinished_way ;;
			9) do_uninstall; exit 0 ;;
			*) cancelled ;;
		esac
	else
		continue_here
	fi
fi

# ---------------------------------------------------------------- nothing installed yet: which way
if [ -z "$way" ]; then
	[ "$cmd" = install ] || die "$(t "keine Installation gefunden; zuerst installieren:" "no installation found; install first:") sudo sh $(me)"
	running() { command -v "$1" >/dev/null 2>&1; }
	apache=0; running apache2 && apache=1
	mariadb=0; { running mariadbd || running mariadb; } && mariadb=1
	nginx=0; running nginx && nginx=1
	mysql=0; { dpkg -s mysql-server >/dev/null 2>&1 || dpkg -s mysql-community-server >/dev/null 2>&1; } && mysql=1
	yn() { if [ "$1" = 1 ]; then t "ja" "yes"; else t "nein" "no"; fi; }
	say ""
	say "open enventory – $(t "Installation auf diesem Server" "installation on this server")"
	say ""
	say "$(t "Gefunden:" "Found:")"
	say "  Docker:   $(if [ "$docker_ok" = 1 ]; then t "läuft" "running"; elif [ "$docker_there" = 1 ]; then t "installiert, läuft nicht" "installed, not running"; else t "nein" "no"; fi)"
	say "  Apache:   $(yn $apache)     MariaDB: $(yn $mariadb)"
	[ "$nginx" = 1 ] && say "  nginx:    $(t "ja (Webserver)" "yes (web server)")"
	[ "$mysql" = 1 ] && say "  MySQL:    $(t "ja (open enventory braucht MariaDB)" "yes (open enventory needs MariaDB)")"
	say ""
	# The suggestion: Docker when it runs, or when the server cannot take open enventory directly (nginx, MySQL);
	# otherwise directly, without installing Docker.
	if [ "$docker_ok" = 1 ] || [ "$nginx" = 1 ] || [ "$mysql" = 1 ]; then suggest=1; else suggest=2; fi
	say "$(t "Wie installieren?" "How to install?")"
	say "  1  $(t "mit Docker: in einem eigenen Container, sonst wird auf dem Server nichts verändert" "with Docker: in its own container, nothing else on the server is changed")$(if [ "$docker_there" = 0 ]; then t " (Docker wird installiert)" " (Docker is installed)"; fi)"
	if [ "$nginx" = 1 ] || [ "$mysql" = 1 ]; then
		say "  2  $(t "direkt auf dem Server: geht hier nicht (nginx oder MySQL vorhanden)" "directly on the server: not possible here (nginx or MySQL present)")"
	else
		say "  2  $(t "direkt auf dem Server: Apache, PHP und MariaDB aus den Paketquellen, neben anderen Webseiten" "directly on the server: Apache, PHP and MariaDB from the package sources, next to other web sites")$(if [ "$apache" = 1 ] || [ "$mariadb" = 1 ]; then t " (vorhandene werden mitbenutzt)" " (existing ones are shared)"; fi)"
	fi
	case "$(ask_value "$(t "Auswahl" "Choice")" "$suggest")" in
		1) way=docker ;;
		2) way=native ;;
		*) die "$(t "bitte 1 oder 2 wählen" "please choose 1 or 2")" ;;
	esac
	if [ "$way" = native ] && { [ "$nginx" = 1 ] || [ "$mysql" = 1 ]; }; then
		die "$(t "direkt auf dem Server geht hier nicht (nginx oder MySQL vorhanden); bitte 1 wählen: Docker, mit nginx davor" "directly on the server is not possible here (nginx or MySQL present); please choose 1: Docker, with nginx in front")"
	fi
fi

case "$way:$cmd" in
	docker:install) docker_install ;;
	docker:update) docker_update ;;
	docker:repair) docker_repair ;;
	docker:port) docker_port ;;
	docker:status) docker_status ;;
	docker:backup) [ -f "$dir/compose.yaml" ] || die "no installation in $dir (use --dir)"; backup_now ;;
	docker:import) docker_import ;;
	docker:takeover) docker_takeover ;;
	docker:remove) docker_remove ;;
	native:install) native_install ;;
	native:update) native_update ;;
	native:repair) native_repair ;;
	native:port) die "$(t "direkt auf dem Server läuft open enventory im Apache (Port 80) unter einem Pfad; Pfad ändern: Einstellungen ändern" "directly on the server open enventory runs in Apache (port 80) under a path; to change the path: change the settings")" ;;
	native:status) native_status ;;
	native:backup) need_root; backup_now ;;
	native:import) native_import ;;
	native:takeover) die "$(t "direkt auf dem Server: eine Sicherung der anderen Installation mit \"import DATEI\" einspielen" "directly on the server: import a backup of the other installation with \"import FILE\"")" ;;
	native:remove) die "$(t "nur für Installationen mit Docker" "only for installations with Docker")" ;;
esac
