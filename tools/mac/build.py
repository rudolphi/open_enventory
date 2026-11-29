#!/usr/bin/env python3
"""Builds the macOS package: dist/open-enventory-mac-<version>.zip

    python tools/mac/build.py [--version 2026.11.29]

The ZIP holds one folder "open enventory" with
  - "open enventory installieren.command"  the installer the user double-clicks (executable)
  - LIESMICH.txt                           what to do
  - open-enventory/                        the program as Git has it (this branch): the application, docker/,
                                           the tools the container needs, and tools/mac/compose.yaml as compose.yaml
Unix permissions are written as macOS reads them (made by Unix, mode in the external attributes), so the
.command file stays executable after unpacking - which a ZIP made with Windows tools would not do.
"""
import argparse, datetime, os, subprocess, sys, zipfile

root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
here = os.path.join(root, "tools", "mac")
parser = argparse.ArgumentParser()
parser.add_argument("--version", default=datetime.date.today().strftime("%Y.%m.%d"))
version = parser.parse_args().version

# What the container does not need: the VectorMol 2 source, the Windows build, the icon builder, the Linux
# installers, the repository's own files.
SKIP_DIRS = ("vectormol2/", "tools/windows/", "tools/icons/", "tools/mac/", "dist/")
SKIP_FILES = {"compose.yaml", "install-linux.sh", "install-docker-linux.sh", "install-native-linux.sh", "README.md",
              "OFFENE-PUNKTE.md", "CHANGELOG.txt", ".gitignore", ".gitattributes"}

files = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True, check=True).stdout.decode("utf8").split("\0")
files = [f for f in files if f and not f.startswith(SKIP_DIRS) and f not in SKIP_FILES and "/.svn/" not in f]

out_dir = os.path.join(root, "dist")
os.makedirs(out_dir, exist_ok=True)
out = os.path.join(out_dir, f"open-enventory-mac-{version}.zip")
top = "open enventory/"

def add(z, path_in_zip, data, executable=False):
    info = zipfile.ZipInfo(top + path_in_zip, date_time=datetime.datetime.now().timetuple()[:6])
    info.create_system = 3  # Unix: macOS's Archive Utility then applies the mode below
    info.external_attr = ((0o100755 if executable else 0o100644) & 0xFFFF) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info, data)

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for name in ("open enventory installieren.command", "LIESMICH.txt"):
        with open(os.path.join(here, name), "rb") as f:
            data = f.read().replace(b"\r\n", b"\n")
        add(z, name, data, executable=name.endswith(".command"))
    with open(os.path.join(here, "compose.yaml"), "rb") as f:
        add(z, "open-enventory/compose.yaml", f.read().replace(b"\r\n", b"\n"))
    add(z, "open-enventory/VERSION.txt", f"open enventory {version} (macOS, Docker)\n".encode())
    for f in files:
        with open(os.path.join(root, f), "rb") as fh:
            data = fh.read()
        add(z, "open-enventory/" + f, data, executable=f.endswith(".sh"))

print(f"{out} ({os.path.getsize(out) / 1048576:.1f} MB, {len(files)} program files)")
