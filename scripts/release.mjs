// A release of VectorMol 2 in the project's GitLab (decided 26 Nov 2026, after NMRproc's scripts/release.mjs, slimmed):
// VectorMol 2 is a folder of web files on the lab journal's server, so there is no updater; the server's admin copies
// the new folder by hand. A release is:
//   VecMol2-<v>.tar.gz  the folder VecMol2/ (with VERSION.txt) for the lab journal's Linux servers, and the same
//   VecMol2-<v>.zip     as ZIP, in the generic package registry (package vecmol2, version <v>), linked from the GitLab
//                       release; fixed addresses of the newest:
//                       <project>/-/releases/permalink/latest/downloads/VecMol2.tar.gz (and VecMol2.zip)
//   dist/VecMol2/ and VecMol2.zip in the repository, updated in the commit "Release <v>" (tag v<v>)
//
//   npm run release -- 1.0.0                 checks, tests, build, commit "Release 1.0.0", tag v1.0.0, push, upload, release
//   npm run release -- 1.0.0 --dry-run       tests and builds into dist\release\1.0.0, changes nothing in the
//                                            repository (version files restored), uploads nothing
//   npm run release -- 1.0.0 --publish-only  uploads / releases what an earlier run built (after a failed upload)
//   ... --notes notes.md                     release notes from a file (default: the commit subjects since the last tag)
//
// Settings: %USERPROFILE%\.vecmol2\release.json (never in the project):
//   { "token": "<project access token, role Developer, scope api>" }
// GitLab address and project come from `git remote get-url origin`.

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (k) => args.includes(k);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));
const dry = flag('--dry-run'), publishOnly = flag('--publish-only');
const step = (t) => console.log(`\n- ${t}`);
const sh = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
const out = (cmd) => execSync(cmd, { cwd: ROOT }).toString().trim();
const fail = (t) => { console.error(`\n! ${t}`); process.exit(1); };

if (!version) fail('usage: npm run release -- <x.y.z> [--dry-run | --publish-only] [--notes <file>]');
const PKG = 'vecmol2';
const REL = join(ROOT, 'dist', 'release', version);
const zipName = `VecMol2-${version}.zip`, tgzName = `VecMol2-${version}.tar.gz`;
// Windows' own tar (bsdtar) writes ZIP; a GNU tar earlier in PATH (Git Bash) cannot.
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
// Git for Windows' GNU tar (usr\bin, three levels above `git --exec-path`), for the tar.gz's Linux file modes.
function gnuTar() {
  const t = resolve(out('git --exec-path'), '..', '..', '..', 'usr', 'bin', 'tar.exe');
  if (!existsSync(t)) throw new Error(`GNU tar not found (${t}): Git for Windows brings it`);
  return t;
}

// ---- Settings and GitLab -----------------------------------------------------------------------------------------
const cfgFile = join(homedir(), '.vecmol2', 'release.json');
// Node's JSON.parse fails on a UTF-8 BOM (PowerShell 5.1 writes one): drop it.
const cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '')) : {};
if (!dry && !cfg.token) fail(`${cfgFile}: "token" missing (project access token, scope api)`);
const remote = out('git remote get-url origin').match(/^(https:\/\/[^/]+)\/(.+?)(\.git)?$/);
if (!remote) fail('origin is not an https GitLab address');
const [, GITLAB, PROJECT] = remote;
const API = `${GITLAB}/api/v4/projects/${encodeURIComponent(PROJECT)}`;
const fileUrl = (v, f) => `${API}/packages/generic/${PKG}/${v}/${f}`;

async function gitlab(method, path, body, headers = {}) {
  const r = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method, body, headers: { 'PRIVATE-TOKEN': cfg.token, ...headers },
  });
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 300)}`), { status: r.status });
  return text ? JSON.parse(text) : null;
}

// ---- Version files -------------------------------------------------------------------------------------------------
const VERSION_FILES = ['package.json', 'package-lock.json'];
function setVersion(v) {
  const p = join(ROOT, 'package.json'), j = JSON.parse(readFileSync(p, 'utf8'));
  j.version = v;
  writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
  const lock = join(ROOT, 'package-lock.json'), l = JSON.parse(readFileSync(lock, 'utf8'));
  l.version = v; if (l.packages?.['']) l.packages[''].version = v;
  writeFileSync(lock, JSON.stringify(l, null, 2) + '\n');
}
// The files as they were (restored after a dry run or a failed build: never git checkout, which would also drop
// changes not committed yet).
let kept = null;
const keepFiles = () => { kept = new Map(VERSION_FILES.map((f) => [f, readFileSync(join(ROOT, f))])); };
const restoreFiles = () => { if (kept) for (const [f, data] of kept) writeFileSync(join(ROOT, f), data); };
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// ---- Release notes -----------------------------------------------------------------------------------------------
function releaseNotes() {
  if (opt('--notes')) return readFileSync(resolve(opt('--notes')), 'utf8').trim();
  let since = '';
  try { since = out('git describe --tags --abbrev=0 --match "v*"'); } catch { /* first release */ }
  const log = out(`git log --no-merges --format=%s ${since ? `${since}..HEAD` : '-30'}`).split('\n').filter((s) => s && !/^Release \d/.test(s));
  return log.length ? log.map((s) => `- ${s}`).join('\n') : '- (no changes listed)';
}

// ==================================================================================================================
if (!publishOnly) {
  // ---- Checks: a clean main, up to date, the version new --------------------------------------------------------
  step('checks');
  const current = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  if (!newer(version, current)) fail(`${version} is not newer than ${current}`);
  if (out('git rev-parse --abbrev-ref HEAD') !== 'main') fail('not on main');
  if (out('git status --porcelain') && !dry) fail('uncommitted changes: commit or stash them first');
  sh('git fetch -q origin');
  if (!dry && out('git rev-parse HEAD') !== out('git rev-parse origin/main')) fail('main is not the same as origin/main: pull / push first');
  if (out(`git tag -l v${version}`)) fail(`tag v${version} exists already`);
  const commit = out('git rev-parse --short HEAD');

  const notes = releaseNotes();
  console.log(`  ${current} -> ${version}, ${GITLAB}/${PROJECT}\n  notes:\n${notes.replace(/^/gm, '    ')}`);
  rmSync(REL, { recursive: true, force: true });
  mkdirSync(REL, { recursive: true });
  writeFileSync(join(REL, 'notes.md'), notes + '\n');

  keepFiles();
  setVersion(version);
  try {
    // ---- Tests and build (into dist\release\<v>, so a dry run leaves dist\VecMol2 alone) -------------------------
    step('tests');
    sh('npm test');
    step('build');
    sh('npx tsc --noEmit -p .');
    sh(`npx vite build --outDir "${join(REL, 'VecMol2')}" --emptyOutDir`);
    // The version for the server's admin, without opening the editor; the release's own version and commit, not
    // git describe (the build comes before the release commit, which would read "-dirty").
    writeFileSync(join(REL, 'VecMol2', 'VERSION.txt'),
      `VectorMol 2 version ${version}\nbuilt ${new Date().toISOString().slice(0, 10)} from commit ${commit} (release commit and tag v${version} follow it)\n`);
    sh(`"${TAR}" -a -cf "${join(REL, zipName)}" -C "${REL}" VecMol2`);
    // The lab journal's servers run Linux: the same folder as tar.gz (tar is always there, unzip not always). Not
    // Windows' tar: it stores every file as rw-rw-rw- (folders rwxrwxrwx), and tar run as root keeps that, which would
    // leave the editor writable by anyone on the server. Git's GNU tar sets 644 / 755 and owner root; Node gzips it.
    execSync(`"${gnuTar()}" --mode=u=rwX,go=rX --owner=0 --group=0 --numeric-owner -cf VecMol2.tar VecMol2`, { cwd: REL, stdio: 'inherit' });
    writeFileSync(join(REL, tgzName), gzipSync(readFileSync(join(REL, 'VecMol2.tar')), { level: 9 }));
    rmSync(join(REL, 'VecMol2.tar'));
  } catch (e) {
    // A failed build leaves the version files as they were.
    restoreFiles();
    fail(e instanceof Error ? e.message : String(e));
  }

  if (dry) {
    restoreFiles();
    step(`dry run: built into ${REL}; version files restored, nothing committed or uploaded`);
    process.exit(0);
  }

  // ---- The build into the repository, commit, tag, push -------------------------------------------------------------
  step('dist/VecMol2 and VecMol2.zip');
  rmSync(join(ROOT, 'dist', 'VecMol2'), { recursive: true, force: true });
  cpSync(join(REL, 'VecMol2'), join(ROOT, 'dist', 'VecMol2'), { recursive: true });
  cpSync(join(REL, zipName), join(ROOT, 'VecMol2.zip'));

  step(`commit and tag v${version}`);
  sh(`git add -A ${VERSION_FILES.join(' ')} dist/VecMol2 VecMol2.zip`);
  execSync('git commit -q -F -', { cwd: ROOT, input: `Release ${version}\n\n${notes}\n` });
  execSync(`git tag -a v${version} -F -`, { cwd: ROOT, input: `VectorMol 2 ${version}\n\n${notes}\n` });
  sh(`git push -q origin main v${version}`);
}

// ---- Upload and release (also --publish-only) ---------------------------------------------------------------------
if (!existsSync(join(REL, zipName))) fail(`${join(REL, zipName)} missing: build first (without --publish-only)`);
if (!out(`git ls-remote --tags origin v${version}`)) fail(`tag v${version} is not on origin`);
const notes = readFileSync(join(REL, 'notes.md'), 'utf8').trim();
const zipData = readFileSync(join(REL, zipName));
const tgzData = readFileSync(join(REL, tgzName));
const sha = (d) => createHash('sha256').update(d).digest('hex');
const sha256 = sha(zipData), sha256tgz = sha(tgzData);

step('upload to the package registry');
for (const [name, data] of [[tgzName, tgzData], [zipName, zipData]]) {
  console.log(`  ${PKG}/${version}/${name} (${(data.length / 1e3).toFixed(0)} KB)`);
  await gitlab('PUT', fileUrl(version, name), data, { 'Content-Type': 'application/octet-stream' });
}

step('GitLab release');
try {
  await gitlab('POST', '/releases', JSON.stringify({
    name: `VectorMol 2 ${version}`, tag_name: `v${version}`,
    description: `${notes}\n\n**Installieren / aktualisieren:** den Ordner \`VecMol2/\` im Webordner des Laborjournals durch den aus dem Paket ersetzen (README, „Installing“).\n\nSHA-256:\n- \`${tgzName}\`: \`${sha256tgz}\`\n- \`${zipName}\`: \`${sha256}\``,
    assets: { links: [
      { name: `${tgzName} (Linux)`, url: fileUrl(version, tgzName), link_type: 'package', direct_asset_path: '/VecMol2.tar.gz' },
      { name: zipName, url: fileUrl(version, zipName), link_type: 'package', direct_asset_path: '/VecMol2.zip' },
    ] },
  }), { 'Content-Type': 'application/json' });
} catch (e) {
  if (e.status !== 409) throw e;
  console.log('  exists already');
}
console.log(`\ndone: ${GITLAB}/${PROJECT}/-/releases/v${version}\n  SHA-256 ${tgzName} ${sha256tgz}\n  SHA-256 ${zipName} ${sha256}`);
