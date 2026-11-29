#!/bin/sh
# open enventory - installation directly on a Linux server (without Docker): Ubuntu 24.04+ or Debian 12+
#
#   sudo sh install-native-linux.sh              guided installation; where it is installed already, asks:
#                                               update (default), change the settings, status or cancel
#   sudo sh install-native-linux.sh install      guided installation or change the settings, without asking that
#   sudo sh install-native-linux.sh update       back up, get the new version, apply it
#   sudo sh install-native-linux.sh status       is open enventory running?
#   sudo sh install-native-linux.sh backup       back up the database into backups/
#   sudo sh install-native-linux.sh import FILE  back up, then import and repair an old database
#
# Options (install): --yes (no questions: earlier answers or the defaults), --dir DIR (project folder,
#   default: the folder of this script; it must be readable for the web server, e.g. /opt/open-enventory)
# Options (import): --replace, --target NAME, --db NAME (see tools/migrate/oe-import.php)
#
# Installs Apache, PHP and MariaDB from the distribution's package sources (an existing Apache with other
# sites and an existing MariaDB are used as they are), the same PHP and MariaDB settings as the Docker
# container (docker/php.ini, docker/mariadb.cnf), an Apache configuration for open enventory (by default under
# /open-enventory), optionally nightly backups. Questions: path, who may connect, previews of PDF/TIFF
# attachments, backups; the answers are kept in /etc/open-enventory/install.conf for updates.
# No password is generated or stored: the administrator chooses it on the first visit of the web page
# (tools/oe-setup-init.sh, run at boot by open-enventory-setup.service until then). Details: install.log.
set -eu

# The repository: Felix Rudolphi's on GitHub; checkouts from the group's earlier GitLab at the RUB update too.
REPO_HTTPS="https://github.com/rudolphi/open_enventory.git"
REPO_SSH="git@github.com:rudolphi/open_enventory.git"
REPO_OLD_HTTPS="https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git"
REPO_OLD_SSH="git@gitlab.ruhr-uni-bochum.de:goossl6y/open-enventory.git"
CONF_DIR=/etc/open-enventory
CONF=$CONF_DIR/install.conf
APACHE_CONF=/etc/apache2/conf-available/open-enventory.conf
APACHE_SITE=/etc/apache2/sites-available/open-enventory.conf

cmd="install"
cmd_given=0
dir=""
assume_yes=0
import_file=""
import_opts=""

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in de*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '%s\n' "$*"; }
# The command to tell users: install-linux.sh (which passes on to this script) when it is there.
me() { if [ -f "${dir:-.}/install-linux.sh" ]; then printf '%s' "${dir:-.}/install-linux.sh"; else printf '%s' "$0"; fi; }
die() { printf '\n%s %s\n' "$(t "Fehler:" "Error:")" "$*" >&2; exit 1; }

interactive() { [ "$assume_yes" = 0 ] && [ -r /dev/tty ] && [ -w /dev/tty ]; }
ask_value() { # ask_value QUESTION DEFAULT -> answer (or the default) on stdout
	if ! interactive; then printf '%s' "$2"; return; fi
	printf '%s [%s]: ' "$1" "$2" > /dev/tty
	read -r reply < /dev/tty || reply=""
	printf '%s' "${reply:-$2}"
}
ask_yes() { # ask_yes QUESTION DEFAULT(y/n) -> 0 for yes
	answer=$(ask_value "$1" "$(if [ "$2" = y ]; then t "J/n" "Y/n"; else t "j/N" "y/N"; fi)")
	case "$answer" in [yYjJ]*) return 0 ;; [nN]*) return 1 ;; *) [ "$2" = y ] ;; esac
}

while [ $# -gt 0 ]; do
	case "$1" in
		install|update|status|backup) cmd="$1"; cmd_given=1 ;;
		import) cmd="import"; cmd_given=1; if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then import_file="$2"; shift; fi ;;
		--replace) import_opts="$import_opts --replace" ;;
		--target|--db) [ $# -ge 2 ] || die "$1 needs a database name"; import_opts="$import_opts $1 $2"; shift ;;
		--dir) [ $# -ge 2 ] || die "--dir needs a folder"; dir="$2"; shift ;;
		--yes|-y) assume_yes=1 ;;
		-h|--help) sed -n '2,/^[^#]/{s/^# \{0,1\}//p;}' "$0"; exit 0 ;;
		*) die "unknown argument: $1 (see --help)" ;;
	esac
	shift
done

dir=${dir:-$(dirname "$0")}
dir=$(CDPATH= cd "$dir" 2>/dev/null && pwd) || die "project folder does not exist"
log="$dir/install.log"

need_root() { [ "$(id -u)" = 0 ] || die "$(t "bitte mit sudo starten:" "please run with sudo:") sudo sh $(me) $cmd"; }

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

# services with or without systemd (containers)
svc() { # svc ACTION NAME
	if [ -d /run/systemd/system ]; then systemctl "$1" "$2"
	else service "$2" "$1" || { sleep 2; service "$2" "$1"; }; fi # init scripts: the old process may still be stopping
}

# ---------------------------------------------------------------- system and existing components
check_system() {
	[ -r /etc/os-release ] || die "$(t "unbekanntes System" "unknown system")"
	# shellcheck disable=SC1091
	. /etc/os-release
	major=${VERSION_ID%%.*}
	case "${ID:-}" in
		ubuntu) [ "${major:-0}" -ge 24 ] 2>/dev/null || die "$(t "Ubuntu 24.04 oder neuer nötig (hier:" "Ubuntu 24.04 or newer needed (here:") ${PRETTY_NAME:-?})" ;;
		debian) [ "${major:-0}" -ge 12 ] 2>/dev/null || die "$(t "Debian 12 oder neuer nötig (hier:" "Debian 12 or newer needed (here:") ${PRETTY_NAME:-?})" ;;
		*) die "$(t "nur Ubuntu und Debian; sonst bitte mit Docker installieren (install-linux.sh, Auswahl 1)" "only Ubuntu and Debian; otherwise please install with Docker (install-linux.sh, choice 1)") (${PRETTY_NAME:-?})" ;;
	esac
	os_name=${PRETTY_NAME:-$ID $VERSION_ID}
	# another web server on port 80, or Oracle MySQL instead of MariaDB: better the Docker installation
	if command -v nginx >/dev/null 2>&1 && ! command -v apache2 >/dev/null 2>&1; then
		die "$(t "auf diesem Server läuft nginx; bitte mit Docker installieren (install-linux.sh, Auswahl 1) (eigener Port, nginx davor)" "nginx runs on this server; please install with Docker (install-linux.sh, choice 1) (own port, nginx in front)")"
	fi
	if dpkg -s mysql-server >/dev/null 2>&1 || dpkg -s mysql-community-server >/dev/null 2>&1; then
		die "$(t "auf diesem Server ist MySQL installiert, open enventory braucht MariaDB; bitte mit Docker installieren (install-linux.sh, Auswahl 1)" "MySQL is installed on this server, open enventory needs MariaDB; please install with Docker (install-linux.sh, choice 1)")"
	fi
	have_apache=0; command -v apache2 >/dev/null 2>&1 && have_apache=1
	have_mariadb=0; command -v mariadbd >/dev/null 2>&1 && have_mariadb=1
	# the application is the project folder itself (as in rudolphi/open_enventory); older checkouts held it in a
	# subfolder open_enventory_<date>
	if [ -f "$dir/index.php" ]; then app=$dir; else app=$(ls -d "$dir"/open_enventory_*/ 2>/dev/null | sort | tail -n 1); app=${app%/}; fi
	[ -n "$app" ] && [ -f "$app/index.php" ] || die "$(t "die Programmdateien fehlen in" "the program files are missing in") $dir"
}

# the server's address in its local network and that network (interface of the default route)
detect_lan() {
	command -v ip >/dev/null 2>&1 || return 1
	dev=$(ip -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
	[ -n "$dev" ] || return 1
	addr=$(ip -4 -o addr show dev "$dev" scope global 2>/dev/null | awk '{print $4; exit}')
	[ -n "$addr" ] || return 1
	detected_ip=${addr%/*}
	detected_cidr=$(printf '%s' "$addr" | awk -F'[./]' '{
		p = $5; ip = (($1 * 256 + $2) * 256 + $3) * 256 + $4; s = 2 ^ (32 - p); net = int(ip / s) * s
		printf "%d.%d.%d.%d/%d", int(net / 16777216) % 256, int(net / 65536) % 256, int(net / 256) % 256, net % 256, p }')
}
valid_cidr() {
	printf '%s' "$1" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}/([1-9]|[12][0-9]|3[0-2])$'
}

# ---------------------------------------------------------------- the questions
load_conf() {
	OE_PATH=/open-enventory; OE_ACCESS=""; OE_LAN_CIDR=""; OE_PREVIEWS=yes; OE_BACKUP=yes
	# shellcheck disable=SC1090
	if [ -r "$CONF" ]; then . "$CONF"; fi
}
save_conf() {
	mkdir -p "$CONF_DIR"
	cat > "$CONF" <<EOF
# open enventory, installation without Docker (install-native-linux.sh); no passwords in here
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
	if [ -n "$detected_cidr" ]; then say "   2  $(t "Rechner im lokalen Netz" "computers in the local network") $detected_cidr"; else say "   2  $(t "Rechner im lokalen Netz" "computers in the local network")"; fi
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

summary() {
	address="http://$server$( [ "$OE_PATH" = "/" ] && printf '/' || printf '%s' "$OE_PATH")"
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

# ---------------------------------------------------------------- the installation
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
	<FilesMatch \"^(compose\.yaml|install-.*\.sh|.*\.md|.*\.log|\.dockerignore|\.gitignore|\.gitattributes|\.env)$\">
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
# open enventory as the main site (install-native-linux.sh; written again on each update)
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
# open enventory under $OE_PATH (install-native-linux.sh; written again on each update)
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

install_cron() {
	if [ "$OE_BACKUP" = yes ]; then
		mkdir -p /etc/cron.d
		cat > /etc/cron.d/open-enventory <<CRON
# open enventory: nightly database backup into $dir/backups (install-native-linux.sh)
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

do_install() {
	need_root
	check_system
	load_conf
	say ""
	say "open enventory – $(t "Installation ohne Docker" "installation without Docker")"
	say "$(t "(alle Details im Log:" "(all details in the log:") $(log_link))"
	say ""
	ask_questions
	summary
	if interactive && ! ask_yes "$(t "Installieren?" "Install?")" y; then say "$(t "Abgebrochen." "Cancelled.")"; exit 0; fi
	say ""
	run_step "$(t "Pakete werden installiert (Apache, PHP, MariaDB)" "Installing packages (Apache, PHP, MariaDB)")" install_packages
	readable_for_web || die "$(t "der Webserver (www-data) kann $app nicht lesen; den Projektordner z. B. nach /opt/open-enventory legen" "the web server (www-data) cannot read $app; put the project folder e.g. into /opt/open-enventory")"
	svc start mariadb >> "$log" 2>&1 || true
	run_step "$(t "open enventory wird eingerichtet" "Setting up open enventory")" configure
	run_step "$(t "Erste Anmeldung wird vorbereitet" "Preparing the first login")" setup_first_use
	install_cron
	save_conf
	run_step "$(t "Prüfen der Webseite" "Checking the web page")" check_web
	say ""
	if setup_pending; then
		say "$(t "Fertig. Jetzt im Browser öffnen:" "Done. Now open in a browser:")"
		say ""
		say "    $address"
		say ""
		say "$(t "und das Administrator-Passwort festlegen." "and choose the administrator password.")"
	else
		say "$(t "Fertig. open enventory läuft unter" "Done. open enventory runs at") $address"
	fi
	say ""
	[ "$OE_ACCESS" = local ] || say "$(t "Hinweis: Ohne HTTPS werden Anmeldungen unverschlüsselt übertragen; HTTPS einrichten: siehe README." "Note: without HTTPS, logins travel unencrypted; setting up HTTPS: see README.")"
	say "($(t "Updates, Backups, Import und Einstellungen ändern:" "Updates, backups, import and changing the settings:") sudo sh $(me) --help)"
}

do_update() {
	need_root
	check_system
	load_conf
	[ -r "$CONF" ] || die "$(t "keine Installation gefunden; zuerst installieren" "no installation found; install first")"
	run_step "$(t "Sicherung vor dem Update" "Backup before the update")" sh "$dir/tools/backup.sh"
	if [ -d "$dir/.git" ]; then
		origin=$(git -C "$dir" remote get-url origin) || die "no Git remote named origin in $dir"
		case "$origin" in "$REPO_HTTPS"|"$REPO_SSH"|"$REPO_OLD_HTTPS"|"$REPO_OLD_SSH") ;; *) die "origin does not point to the open enventory repository" ;; esac
		# the branch that is checked out (master, or a working branch such as rub)
		branch=$(git -C "$dir" rev-parse --abbrev-ref HEAD) || die "no branch checked out in $dir"
		run_step "$(t "Neue Version wird geholt" "Getting the new version")" git -C "$dir" pull --ff-only origin "$branch"
	fi
	check_system # the program folder may have a new version name
	run_step "$(t "Pakete werden aktualisiert" "Updating packages")" install_packages
	run_step "$(t "open enventory wird eingerichtet" "Setting up open enventory")" configure
	run_step "$(t "Erste Anmeldung / Konten" "First login / accounts")" setup_first_use
	install_cron
	save_conf
	run_step "$(t "Prüfen der Webseite" "Checking the web page")" check_web
	say "$(t "Update fertig." "Update done.")"
}

do_status() {
	load_conf
	for s in apache2 mariadb; do
		if svc status "$s" >/dev/null 2>&1; then say "$s: $(t "läuft" "running")"; else say "$s: $(t "läuft NICHT" "NOT running")"; fi
	done
	if check_web; then say "$(t "Webseite: antwortet" "web page: answers") ($(local_url))"; else say "$(t "Webseite: antwortet NICHT" "web page: does NOT answer") ($(local_url))"; exit 1; fi
	if setup_pending; then say "$(t "Das Administrator-Passwort ist noch nicht festgelegt: Webseite öffnen." "The administrator password is not set yet: open the web page.")"; fi
}

do_import() {
	need_root
	load_conf
	[ -n "$import_file" ] || die "$(t "welche Datei?" "which file?") sudo sh $(me) import FILE"
	[ -f "$import_file" ] || die "$(t "Datei nicht gefunden:" "file not found:") $import_file"
	setup_pending && die "$(t "zuerst die Webseite öffnen und das Administrator-Passwort festlegen" "first open the web page and choose the administrator password")"
	db_password="${OE_DB_PASSWORD:-}"
	if [ -z "$db_password" ]; then
		[ -r /dev/tty ] || die "OE_DB_PASSWORD=... sh $(me) import FILE"
		printf '%s ' "$(t "Administrator-Passwort (root) von open enventory:" "Administrator (root) password of open enventory:")" > /dev/tty
		stty -echo < /dev/tty 2>/dev/null || true
		read -r db_password < /dev/tty || db_password=""
		stty echo < /dev/tty 2>/dev/null || true
		printf '\n' > /dev/tty
	fi
	run_step "$(t "Sicherung dieser Installation" "Backup of this installation")" sh "$dir/tools/backup.sh"
	opts="$import_opts"
	while :; do
		set +e
		# shellcheck disable=SC2086
		OE_DB_PASSWORD="$db_password" php "$dir/tools/migrate/oe-import.php" "$import_file" --web "$(local_url)" $opts
		code=$?
		set -e
		case "$code" in
			3) if interactive && ask_yes "$(t "Die vorhandene Datenbank gleichen Namens ersetzen? (die Sicherung von eben hat den jetzigen Stand)" "Replace the existing database of that name? (the backup just made keeps the current state)")" n; then opts="$opts --replace"; continue; fi ;;
			5) if interactive; then name=$(ask_value "$(t "Die Datei enthält eine Datenbank ohne Namen. Name hier" "The file holds one database without name. Name here")" "storage"); opts="$opts --target $name"; continue; fi ;;
		esac
		break
	done
	[ "$code" = 0 ] || die "$(t "Import nicht abgeschlossen; aus der Sicherung wiederherstellbar" "import not completed; restorable from the backup") ($code)"
}

# called without a command where open enventory is installed already: asked what to do, updating is the
# default (with a command or --yes nothing is asked, as before)
if [ "$cmd_given" = 0 ] && interactive && [ -r "$CONF" ]; then
	say ""
	say "$(t "open enventory ist hier schon installiert. Was soll geschehen?" "open enventory is already installed here. What should happen?")"
	say "  1  $(t "Aktualisieren: Sicherung, neue Version holen, anwenden (Daten und Einstellungen bleiben)" "Update: backup, get the new version, apply it (data and settings stay)")"
	say "  2  $(t "Einstellungen ändern (Pfad, Zugriff, Vorschaubilder, Sicherung), ohne neue Version" "Change the settings (path, access, previews, backups), without a new version")"
	say "  3  $(t "Status anzeigen" "Show the status")"
	say "  4  $(t "Abbrechen" "Cancel")"
	choice=$(ask_value "$(t "Auswahl" "Choice")" 1)
	case "$choice" in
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
	backup) need_root; sh "$dir/tools/backup.sh" ;;
	import) do_import ;;
esac
