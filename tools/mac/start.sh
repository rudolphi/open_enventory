#!/bin/bash
# The app "open enventory" (/Applications/open enventory.app/Contents/MacOS/open-enventory): starts open enventory.
# - Docker Desktop missing, or the program files in ~/open-enventory not those of this app (first start, update):
#   opens the setup in Terminal, which does everything else.
# - Otherwise: starts Docker Desktop if needed, then the container, then the browser.
# The app has no window of its own; errors are shown in a dialog.
set -u
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin:/usr/sbin:/sbin"

res=$(cd "$(dirname "$0")/../Resources" && pwd)
dest=$HOME/open-enventory
project=open-enventory
setup=$res/open\ enventory\ installieren.command

case "$(defaults read -g AppleLocale 2>/dev/null)${LANG:-}" in de*|*de_*) de=1 ;; *) de=0 ;; esac
t() { if [ "$de" = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
alert() { # alert MESSAGE: a dialog, then exit
	/usr/bin/osascript - "$1" <<'EOF' >/dev/null 2>&1
on run argv
	display alert "open enventory" message (item 1 of argv) as critical
end run
EOF
	exit 1
}

if [ ! -d /Applications/Docker.app ] || ! cmp -s "$res/open-enventory/VERSION.txt" "$dest/VERSION.txt" || [ ! -f "$dest/.env" ]; then
	open -a Terminal "$setup"
	exit 0
fi

docker=""
for d in /usr/local/bin/docker /opt/homebrew/bin/docker /Applications/Docker.app/Contents/Resources/bin/docker; do
	[ -x "$d" ] && { docker=$d; break; }
done
[ -n "$docker" ] || { open -a Terminal "$setup"; exit 0; }

if ! "$docker" info >/dev/null 2>&1; then
	open -a Docker
	for _ in $(seq 1 60); do
		sleep 5
		"$docker" info >/dev/null 2>&1 && break
	done
	"$docker" info >/dev/null 2>&1 || alert "$(t "Docker Desktop startet nicht. Bitte Docker Desktop öffnen und open enventory noch einmal starten." "Docker Desktop does not start. Please open Docker Desktop and start open enventory again.")"
fi

cd "$dest" || alert "$dest"
"$docker" compose -p "$project" up -d >"$dest/start.log" 2>&1 || alert "$(t "Der Container startet nicht. Details:" "The container does not start. Details:") $dest/start.log"

port=$(sed -n 's/^OE_PORT=127\.0\.0\.1://p' "$dest/.env" | tail -n 1)
url="http://localhost:${port:-8080}/"
for _ in $(seq 1 30); do curl -s -o /dev/null "$url" && break; sleep 2; done
open "$url"
