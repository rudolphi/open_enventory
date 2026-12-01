#!/bin/bash
# Builds the macOS package, on a Mac (pkgbuild is part of macOS):
#
#     sh tools/mac/build-pkg.sh [VERSION]          e.g. 2026.12.01; default: today's date
#
# Result: dist/open-enventory-<VERSION>.pkg, not signed (to open it: right-click -> Open; on macOS 15 and newer:
# System Settings -> Privacy & Security -> Open Anyway).
#
# The package installs /Applications/open enventory.app:
#   Contents/MacOS/open-enventory                         tools/mac/start.sh: starts open enventory
#   Contents/Resources/open enventory installieren.command  the setup (Docker Desktop, container, browser)
#   Contents/Resources/open-enventory/                    the program as Git has it in HEAD, without the VectorMol 2
#                                                         source, the Windows build and the Linux installer, with
#                                                         tools/mac/compose.yaml as compose.yaml and VERSION.txt
# and then opens the setup in Terminal for the user at the screen (tools/mac/postinstall).
set -eu

[ "$(uname -s)" = Darwin ] || { echo "build-pkg.sh: only on macOS (pkgbuild)" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
here=$root/tools/mac
version=${1:-$(date +%Y.%m.%d)}
id=de.rub.open-enventory

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/root/Applications/open enventory.app"
res=$app/Contents/Resources
mkdir -p "$app/Contents/MacOS" "$res/open-enventory" "$work/scripts" "$root/dist"

# the program: what Git has in HEAD, without what the container does not need
git -C "$root" archive --format=tar HEAD -- . \
	':(exclude)vectormol2' ':(exclude)tools/windows' ':(exclude)tools/icons' ':(exclude)tools/mac' ':(exclude)dist' \
	':(exclude)compose.yaml' ':(exclude)install-linux.sh' ':(exclude)README.md' ':(exclude)OFFENE-PUNKTE.md' \
	':(exclude)CHANGELOG.txt' ':(exclude).gitignore' ':(exclude).gitattributes' ':(exclude).github' \
	| tar -x -C "$res/open-enventory"
cp "$here/compose.yaml" "$res/open-enventory/compose.yaml"
printf 'open enventory %s (macOS, Docker), commit %s\n' "$version" "$(git -C "$root" rev-parse --short HEAD)" > "$res/open-enventory/VERSION.txt"

cp "$here/open enventory installieren.command" "$res/"
cp "$here/start.sh" "$app/Contents/MacOS/open-enventory"
cp "$here/postinstall" "$work/scripts/postinstall"
chmod 755 "$res/open enventory installieren.command" "$app/Contents/MacOS/open-enventory" "$work/scripts/postinstall"

cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleExecutable</key><string>open-enventory</string>
	<key>CFBundleIdentifier</key><string>$id</string>
	<key>CFBundleName</key><string>open enventory</string>
	<key>CFBundleDisplayName</key><string>open enventory</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>$version</string>
	<key>CFBundleVersion</key><string>$version</string>
	<key>LSMinimumSystemVersion</key><string>11.0</string>
</dict>
</plist>
EOF

# the app always goes to /Applications, even when one with the same identifier is somewhere else
pkgbuild --analyze --root "$work/root" "$work/component.plist" >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO "$work/component.plist"

out=$root/dist/open-enventory-$version.pkg
pkgbuild --root "$work/root" --component-plist "$work/component.plist" --scripts "$work/scripts" \
	--identifier "$id" --version "$version" --install-location / "$out" >/dev/null
echo "$out ($(du -h "$out" | cut -f1 | tr -d ' '))"
shasum -a 256 "$out"
