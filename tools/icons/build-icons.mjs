// Builds open enventory's line icons from its own drawings (glyphs.mjs): one SVG per old icon, same pixel size as the
// old PNG/GIF. No packages needed.
// Usage (in tools/icons):  node build-icons.mjs
// Output: ../../app/lib/theme/icons/<old name>.svg  (served instead of lib/<old name>.png by lib_theme.php)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GLYPHS } from "./glyphs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appLib = join(here, "../../app/lib"); // the application is app/ in the repository
const outDir = join(appLib, "theme/icons");

// Colours from VectorMol 2's own palette (VectorMol 2.0). <img> cannot inherit currentColor, so each icon carries its colour.
const COLOURS = { default: "#374151", danger: "#B3261E", success: "#2A8358", brand: "#24509E", disabled: "#D1D5DB" };

const map = JSON.parse(readFileSync(join(here, "icon-map.json"), "utf8"));
for (const k of Object.keys(map)) if (k.startsWith("_")) delete map[k];

function oldSize(name) {
  for (const ext of ["png", "gif"]) {
    let b;
    try { b = readFileSync(join(appLib, `${name}.${ext}`)); } catch { continue; }
    if (ext === "png") return [b.readUInt32BE(16), b.readUInt32BE(20)];
    return [b.readUInt16LE(6), b.readUInt16LE(8)];
  }
  return null;
}

mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.endsWith(".svg") || f.startsWith("LICENSE")) unlinkSync(join(outDir, f));

const missing = [];
let written = 0;
for (const [name, [glyph, role = "default", newSize]] of Object.entries(map)) {
  const size = oldSize(name) ?? (newSize ? [newSize, newSize] : null); // new icons without an old image give their size
  if (!size) { missing.push(`${name}: no old image`); continue; }
  const body = GLYPHS[glyph];
  if (!body) { missing.push(`${name}: no glyph "${glyph}"`); continue; }
  const [w, h] = size;
  const stroke = Math.min(w, h) <= 12 ? 2.4 : 1.75;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 24" fill="none" stroke="${COLOURS[role]}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"><!-- ${glyph}, drawn for open enventory -->${body}</svg>\n`;
  writeFileSync(join(outDir, `${name}.svg`), svg);
  written++;
}

// Icons drawn as a whole (tools/icons/custom/<old name>.svg) come last and win, e.g. sdb_sm with the letters "SDB".
let custom = 0;
try {
  for (const f of readdirSync(join(here, "custom"))) {
    if (!f.endsWith(".svg")) continue;
    copyFileSync(join(here, "custom", f), join(outDir, f));
    custom++;
  }
} catch { /* no custom icons */ }
if (custom) console.log(`${custom} custom icon(s) copied`);

console.log(`${written} icons written to ${outDir}`);
if (missing.length) { console.log("Skipped:"); for (const m of missing) console.log("  " + m); process.exitCode = 1; }
