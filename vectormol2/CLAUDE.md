# VectorMol 2

The lab journal's structure and reaction editor (open enventory / Sciformation) on its own engine (src/core/); see README.md.
No code from Octet Draw, Indigo or other projects goes into it.
It must always give correct molfiles (open enventory's rules), unlike Octet Draw, which is for good-looking drawings.

## Rules

- `git fetch` / `git pull` first (the user works on several computers).
- No commit until the user says "commit", no push without "push", no release without their yes.
- Dependencies: MIT, BSD, Apache-2.0 or ISC only.
- Tokens never in the repository or in output.

## Releases

Decided 26 Nov 2026: VectorMol 2 is a folder of web files (`VecMol2/`) in the lab journal's web folder on Linux
servers the user cannot reach, so there is **no updater**: the server's admin swaps the folder (README, "Updating on
the server"). `npm run release -- x.y.z [--dry-run | --publish-only] [--notes file]` (scripts/release.mjs,
docs/release.md):
- checks: clean `main`, same as `origin/main`, version newer, tag free;
- sets the version in package.json / package-lock (the Info page shows it), runs `npm test`, `tsc`, builds into
  `dist/release/<v>/VecMol2` (ignored by Git), writes `VERSION.txt`;
- packs `VecMol2-<v>.tar.gz` with Git's GNU tar (modes 644 / 755, owner 0: Windows' tar stores rw-rw-rw-, which
  root's tar would keep) gzipped by Node, and `VecMol2-<v>.zip` with System32 tar.exe (Git Bash's tar cannot write ZIP);
- copies the build to `dist/VecMol2/` and `VecMol2.zip`, commits "Release x.y.z", tags `vx.y.z`, pushes;
- uploads both to the generic package registry (package `vecmol2`) and makes the GitLab release with both links
  (`direct_asset_path` /VecMol2.tar.gz, /VecMol2.zip) and their SHA-256.

The dry run restores the version files from a snapshot (never git checkout). Settings: `%USERPROFILE%\.vecmol2\release.json`
`{ "token": … }` (project access token, Developer, api). No read token, no signing key, no latest.json.
