#!/bin/sh
# open enventory on a Linux server: the one installer to start.
#
#   sudo sh install-linux.sh                  look what the server has, ask which way, then install
#   sudo sh install-linux.sh update           back up, get the new version, apply it
#   sudo sh install-linux.sh status | backup | import FILE
#
# It shows what it finds (Docker, Apache, MariaDB, nginx, MySQL) and asks which way to install; Enter takes the
# suggestion:
#   1  with Docker: open enventory in its own container, nothing else on the server is touched
#      (install-docker-linux.sh; on Ubuntu it installs Docker when it is missing)
#   2  directly on the server: Apache, PHP and MariaDB from the distribution, next to other web sites
#      (install-native-linux.sh; Ubuntu 24.04+ or Debian 12+)
# Where open enventory is installed already, every call goes to the way it was installed with. All options are
# passed on (see sudo sh install-docker-linux.sh --help and install-native-linux.sh --help); --docker or --direct
# choose the way without asking.
set -eu

here=$(cd "$(dirname "$0")" && pwd)

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in de*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '%s\n' "$*"; }
die() { printf '\n%s %s\n' "$(t "Fehler:" "Error:")" "$*" >&2; exit 1; }
# A question on the terminal; without one (a script, --yes) the suggestion is taken.
ask() { # ask QUESTION DEFAULT -> answer
	if [ "$yes" = 0 ] && { : < /dev/tty; } 2>/dev/null; then
		printf '%s [%s]: ' "$1" "$2" > /dev/tty
		read -r reply < /dev/tty || reply=""
		printf '%s' "${reply:-$2}"
	else printf '%s' "$2"; fi
}

# The way chosen on the command line (taken out of the arguments), --yes and --dir (looked at, passed on).
way=""
yes=0
dir=$here
cmd=install
args=""
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
prev=""
for a in "$@"; do
	case "$a" in
		--docker) way=docker; continue ;;
		--direct|--native) way=native; continue ;;
		--yes|-y) yes=1 ;;
		-h|--help) sed -n '2,/^[^#]/{s/^# \{0,1\}//p;}' "$0"; exit 0 ;;
		install|update|status|backup|import) [ "$prev" = "" ] || [ "${prev#-}" = "$prev" ] && cmd=$a ;;
	esac
	[ "$prev" = "--dir" ] && dir=$a
	args="$args $(quote "$a")"
	prev=$a
done

# ---- what the server has
running() { command -v "$1" >/dev/null 2>&1; }
docker_ok=0; docker_there=0
if running docker; then docker_there=1; docker info >/dev/null 2>&1 && docker_ok=1; fi
apache=0; running apache2 && apache=1
mariadb=0; { running mariadbd || running mariadb; } && mariadb=1
nginx=0; running nginx && nginx=1
mysql=0; { dpkg -s mysql-server >/dev/null 2>&1 || dpkg -s mysql-community-server >/dev/null 2>&1; } && mysql=1

# ---- an existing installation decides the way
installed=""
if [ -r /etc/open-enventory/install.conf ]; then installed=native
elif [ -f "$dir/.env" ] || { [ "$docker_ok" = 1 ] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -q 'open-enventory'; }; then installed=docker
fi
if [ -n "$installed" ] && [ -z "$way" ]; then way=$installed
elif [ -n "$installed" ] && [ "$way" != "$installed" ] && [ "$cmd" != install ]; then
	die "$(t "open enventory ist hier schon" "open enventory is installed here already") $(if [ "$installed" = docker ]; then t "mit Docker" "with Docker"; else t "direkt auf dem Server" "directly on the server"; fi) $(t "installiert" "")"
fi

if [ -z "$way" ]; then
	[ "$cmd" = install ] || die "$(t "keine Installation gefunden; zuerst installieren:" "no installation found; install first:") sudo sh $0"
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
	choice=$(ask "$(t "Auswahl" "Choice")" "$suggest")
	case "$choice" in 1) way=docker ;; 2) way=native ;; *) die "$(t "unbekannte Auswahl:" "unknown choice:") $choice" ;; esac
	if [ "$way" = native ] && { [ "$nginx" = 1 ] || [ "$mysql" = 1 ]; }; then
		die "$(t "direkt auf dem Server geht hier nicht (nginx oder MySQL vorhanden); bitte 1 wählen: Docker, mit nginx davor" "directly on the server is not possible here (nginx or MySQL present); please choose 1: Docker, with nginx in front")"
	fi
fi

case "$way" in
	docker) script=$here/install-docker-linux.sh ;;
	native) script=$here/install-native-linux.sh ;;
esac
[ -f "$script" ] || die "$(t "fehlt:" "missing:") $script"
eval "exec sh \"\$script\" $args"
