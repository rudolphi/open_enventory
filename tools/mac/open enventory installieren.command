#!/bin/bash
# open enventory for macOS: double-click (the first time: right-click -> Open, as the file is not signed by Apple).
#
# 1. Docker Desktop: used when it is there; otherwise downloaded for this Mac (Apple Silicon or Intel) and
#    installed, after asking (it needs the administrator password once and its licence must be accepted).
# 2. open enventory: copied to ~/open-enventory, built and started in a container; the database lives in the
#    Docker volume open-enventory_oe-db. Only this Mac can reach it (http://localhost:<port>).
# 3. The app "open enventory" in ~/Applications starts it later (and Docker Desktop with it).
# Run again for an update: the new version replaces the program files, the database stays.
set -u

here=$(cd "$(dirname "$0")" && pwd)
payload=$here/open-enventory
dest=$HOME/open-enventory
project=open-enventory
app=$HOME/Applications/open\ enventory.app

case "$(defaults read -g AppleLocale 2>/dev/null)${LANG:-}" in de*|*de_*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '%s\n' "$*"; }
die() { printf '\n%s %s\n\n' "$(t "Fehler:" "Error:")" "$*" >&2; printf '%s' "$(t "Enter schließt dieses Fenster." "Press Enter to close this window.")"; read -r _; exit 1; }
ask_yes() { # ask_yes QUESTION -> 0 for yes (Enter = yes)
	printf '%s [%s]: ' "$1" "$(t "J/n" "Y/n")"
	read -r reply || reply=""
	case "$reply" in [nN]*) return 1 ;; *) return 0 ;; esac
}

say ""
say "open enventory – $(t "Installation auf diesem Mac" "installation on this Mac")"
say ""
[ "$(uname -s)" = Darwin ] || die "$(t "nur für macOS" "for macOS only")"
[ -f "$payload/compose.yaml" ] || die "$(t "die Programmdateien fehlen neben diesem Skript (Ordner open-enventory); bitte die ZIP-Datei vollständig entpacken" "the program files are missing next to this script (folder open-enventory); please unpack the whole ZIP file")"

# ---- Docker Desktop
docker_bin() {
	for d in /usr/local/bin/docker /opt/homebrew/bin/docker "/Applications/Docker.app/Contents/Resources/bin/docker"; do
		[ -x "$d" ] && { printf '%s' "$d"; return 0; }
	done
	command -v docker 2>/dev/null
}
if [ ! -d /Applications/Docker.app ]; then
	case "$(uname -m)" in arm64) arch=arm64; chip="Apple Silicon" ;; *) arch=amd64; chip="Intel" ;; esac
	say "$(t "Docker Desktop fehlt. open enventory läuft darin, in einem eigenen Container." "Docker Desktop is missing. open enventory runs in it, in a container of its own.")"
	say "$(t "Es wird für diesen Mac ($chip) von docker.com geladen (etwa 600 MB) und nach Programme installiert." "It is downloaded for this Mac ($chip) from docker.com (about 600 MB) and installed into Applications.")"
	say "$(t "Mit der Installation akzeptieren Sie die Lizenz von Docker Desktop:" "By installing it you accept the Docker Desktop licence:") https://www.docker.com/legal/docker-subscription-service-agreement/"
	say "$(t "(Kostenlos für Bildung, Forschung und kleine Firmen.)" "(Free for education, research and small businesses.)")"
	ask_yes "$(t "Docker Desktop jetzt installieren?" "Install Docker Desktop now?")" || die "$(t "ohne Docker Desktop geht es nicht" "it cannot run without Docker Desktop")"
	dmg=$(mktemp -d)/Docker.dmg
	say "$(t "Lade Docker Desktop …" "Downloading Docker Desktop …")"
	curl -fL --progress-bar -o "$dmg" "https://desktop.docker.com/mac/main/$arch/Docker.dmg" || die "$(t "Download fehlgeschlagen" "download failed")"
	say "$(t "Installiere (macOS fragt nach Ihrem Passwort) …" "Installing (macOS asks for your password) …")"
	sudo hdiutil attach -quiet -nobrowse -mountpoint /Volumes/oe-docker "$dmg" || die "$(t "das Docker-Abbild lässt sich nicht öffnen" "the Docker image cannot be opened")"
	sudo /Volumes/oe-docker/Docker.app/Contents/MacOS/install --accept-license --user="$USER"; rc=$?
	sudo hdiutil detach -quiet /Volumes/oe-docker
	rm -f "$dmg"
	[ "$rc" = 0 ] || die "$(t "Docker Desktop wurde nicht installiert" "Docker Desktop was not installed")"
fi
docker=$(docker_bin) || true
if [ -z "${docker:-}" ] || ! "$docker" info >/dev/null 2>&1; then
	say "$(t "Starte Docker Desktop … (beim ersten Start kann es ein paar Minuten dauern; ein Fenster von Docker bitte bestätigen)" "Starting Docker Desktop … (the first start can take a few minutes; please confirm a Docker window if one appears)")"
	open -a Docker
	for _ in $(seq 1 120); do
		docker=$(docker_bin) || true
		[ -n "${docker:-}" ] && "$docker" info >/dev/null 2>&1 && break
		sleep 5
	done
	[ -n "${docker:-}" ] && "$docker" info >/dev/null 2>&1 || die "$(t "Docker Desktop startet nicht; bitte Docker Desktop öffnen und dieses Skript noch einmal starten" "Docker Desktop does not start; please open Docker Desktop and run this script again")"
fi
say "Docker Desktop: $(t "läuft" "running")"

# ---- open enventory: program files, port, container
update=0; [ -f "$dest/compose.yaml" ] && update=1
port=""
[ -f "$dest/.env" ] && port=$(sed -n 's/^OE_PORT=127\.0\.0\.1://p' "$dest/.env" | tail -n 1)
if [ -z "$port" ]; then
	port=8080
	while nc -z 127.0.0.1 "$port" >/dev/null 2>&1 && [ "$port" -lt 8100 ]; do port=$((port + 1)); done
fi
say "$(if [ "$update" = 1 ]; then t "Aktualisiere open enventory in" "Updating open enventory in"; else t "Installiere open enventory nach" "Installing open enventory into"; fi) $dest …"
mkdir -p "$dest" || die "$dest"
rsync -a --delete --exclude .env "$payload/" "$dest/" || die "$(t "Kopieren fehlgeschlagen" "copying failed")"
printf 'OE_PORT=127.0.0.1:%s\n' "$port" > "$dest/.env"
cd "$dest" || die "$dest"
say "$(t "Baue und starte den Container (beim ersten Mal einige Minuten) …" "Building and starting the container (a few minutes the first time) …")"
"$docker" compose -p "$project" up -d --build >"$dest/install.log" 2>&1 || { tail -n 15 "$dest/install.log"; die "$(t "der Container startet nicht; Details:" "the container does not start; details:") $dest/install.log"; }
url="http://localhost:$port/"
for _ in $(seq 1 60); do curl -s -o /dev/null "$url" && break; sleep 2; done

# ---- the app that starts it later: Docker Desktop if needed, the container, the browser
mkdir -p "$HOME/Applications"
script="set dockerBin to \"$docker\"
try
	do shell script quoted form of dockerBin & \" info\"
on error
	do shell script \"open -a Docker\"
	repeat 60 times
		delay 5
		try
			do shell script quoted form of dockerBin & \" info\"
			exit repeat
		end try
	end repeat
end try
do shell script \"cd \" & quoted form of \"$dest\" & \" && \" & quoted form of dockerBin & \" compose -p $project up -d\"
delay 3
open location \"$url\""
rm -rf "$app"
osacompile -o "$app" -e "$script" >/dev/null 2>&1 || say "$(t "Hinweis: die App zum Starten wurde nicht angelegt" "Note: the app for starting it was not created")"

say ""
say "$(t "Fertig. open enventory läuft unter" "Done. open enventory runs at") $url"
say "$(t "Später starten: Programm „open enventory“ (im Ordner Programme Ihres Benutzers, auch über Spotlight)." "Start it later: the app \"open enventory\" (in your user's Applications folder, also through Spotlight).")"
if [ "$update" = 0 ]; then
	say "$(t "Im Browser jetzt das Administrator-Passwort (root) festlegen, zweimal eingeben." "In the browser, now choose the administrator password (root), twice.")"
fi
say "$(t "Beenden: in Docker Desktop den Container „open-enventory“ stoppen. Daten: Docker-Volume open-enventory_oe-db." "Stop: in Docker Desktop, stop the container \"open-enventory\". Data: Docker volume open-enventory_oe-db.")"
open "$url"
say ""
printf '%s' "$(t "Enter schließt dieses Fenster." "Press Enter to close this window.")"
read -r _
