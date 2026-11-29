// V3000 molfiles read into a drawing (the editor's own reader). Lines may continue with a trailing "-". Atoms with their
// charge, radical, mass, map number and R-group; bonds with their type, stereo (CFG) and π ligands (ENDPTS with
// ATTACH=ALL or ANY on a bond to a star atom: the star becomes the ligand's centre point); superatom S-groups (SUP)
// taken back into their labels. Every file is read as hostile: counts and sizes are checked.
import { createGroup } from "./core/edit.ts";
import { isElementSymbol } from "./core/labels.ts";
import { getKekuleBonds } from "./core/rings.ts";
import { AROMATIC, HBOND, type Atom, type Bond, type Molecule } from "./core/model.ts";

const MOST = 100_000;
const bad = (why: string) => new Error(`V3000 molfile: ${why}.`);

// The V30 lines of the file, continuations joined, without "M  V30 ".
function v30Lines(text: string): string[] {
  const out: string[] = [];
  let carry = "";
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    if (!raw.startsWith("M  V30 ")) { if (raw.startsWith("M  END")) break; continue; }
    const body = raw.slice(7);
    if (body.endsWith("-")) { carry += body.slice(0, -1); if (carry.length > 1_000_000) throw bad("a line is too long"); continue; }
    out.push((carry + body).trim());
    carry = "";
    if (out.length > 4 * MOST) throw bad("too many lines");
  }
  return out;
}
// Splits a V30 line into words, keeping quoted text and bracketed lists together; key=value pairs as a map.
function fields(line: string): { words: string[]; props: Map<string, string> } {
  const words: string[] = [], props = new Map<string, string>();
  const re = /(\w+)=("(?:[^"]|"")*"|\([^)]*\)|\S+)|"(?:[^"]|"")*"|\S+/g;
  for (const m of line.matchAll(re)) {
    if (m[1]) props.set(m[1].toUpperCase(), m[2].replace(/^"|"$/g, "").replace(/""/g, '"'));
    else words.push(m[0]);
  }
  return { words, props };
}
// A bracketed list "(n a b c)" as its numbers (without the count).
const list = (v: string | undefined) => (v ? v.replace(/[()]/g, "").trim().split(/\s+/).slice(1).map(Number).filter(Number.isFinite) : []);

export function readMolfileV3000(text: string): Molecule {
  const lines = v30Lines(text);
  const atoms: (Atom & { star?: boolean })[] = [], bonds: (Bond & { arom?: true })[] = [], idOf = new Map<number, number>();
  const sgroups: { type: string; atoms: number[]; label: string }[] = [];
  let block = "";
  for (const l of lines) {
    const begin = /^BEGIN (\w+)/.exec(l), end = /^END (\w+)/.exec(l);
    if (begin) { block = begin[1].toUpperCase(); continue; }
    if (end) { block = ""; continue; }
    if (l.startsWith("COUNTS")) { const n = l.split(/\s+/).slice(1, 3).map(Number); if (n.some((x) => !(x >= 0 && x <= MOST))) throw bad("counts out of range"); continue; }
    const { words, props } = fields(l);
    if (block === "ATOM") {
      if (atoms.length >= MOST) throw bad("too many atoms");
      const [id, type, x, y, z, map] = [Number(words[0]), words[1] ?? "C", Number(words[2]), Number(words[3]), Number(words[4] ?? 0), Number(words[5] ?? 0)];
      if (![id, x, y].every(Number.isFinite)) throw bad("an atom line cannot be read");
      const a: Atom & { star?: boolean } = { label: "C", location: [x, y, Number.isFinite(z) ? z : 0] };
      const sym = type.replace(/^"|"$/g, "");
      if (sym === "D" || sym === "T") Object.assign(a, { label: "H", isotope: sym === "D" ? 2 : 3 });
      else if (isElementSymbol(sym)) a.label = sym;
      else if (sym === "*") a.star = true;
      else if (sym === "R#") { const r = list(props.get("RGROUPS"))[0]; a.text = `R${r && r > 1 ? r : r === 1 ? "1" : ""}`; }
      else a.text = sym.slice(0, 30) || "*";
      if (map > 0) a.map = map;
      const chg = Number(props.get("CHG")), rad = Number(props.get("RAD")), mass = Number(props.get("MASS"));
      if (chg) a.charge = chg;
      if (rad) a.radical = rad === 2 ? 1 : rad === 3 ? 2 : rad === 1 ? 3 : undefined;
      if (mass > 0) a.isotope = mass;
      idOf.set(id, atoms.length);
      atoms.push(a);
    } else if (block === "BOND") {
      if (bonds.length >= 4 * MOST) throw bad("too many bonds");
      const [t, a1, a2] = [Number(words[1]), idOf.get(Number(words[2])), idOf.get(Number(words[3]))];
      if (a1 === undefined || a2 === undefined || a1 === a2) continue;
      const b: Bond & { arom?: true } = { atoms: [a1, a2], type: t >= 1 && t <= 4 ? t : t === 10 ? HBOND : 1 };
      if (t === 8) Object.assign(b, { query: "any", display: "dashed" });
      if (t === 5) b.query = "sd"; else if (t === 6) b.query = "sa"; else if (t === 7) b.query = "da";
      if (t === 9) b.display = "dative";
      const cfg = Number(props.get("CFG"));
      if (b.type === 1 && cfg === 1) b.stereo = 1; else if (b.type === 1 && cfg === 3) b.stereo = 6; else if (b.type === 1 && cfg === 2) b.display = "wavy";
      else if (b.type === 2 && cfg === 2) b.display = "either";
      // A π ligand: the star end of the bond stands for the listed atoms.
      const ends = list(props.get("ENDPTS")).map((n) => idOf.get(n)).filter((n): n is number => n !== undefined);
      if (ends.length >= 1) {
        const star = atoms[a1].star ? a1 : atoms[a2].star ? a2 : -1;
        if (star >= 0) atoms[star].centre = { atoms: ends.slice(0, 64), ...(props.get("ATTACH")?.toUpperCase() === "ANY" ? { variable: true as const } : {}) };
      }
      bonds.push(b);
    } else if (block === "SGROUP") {
      const type = (words[1] ?? "").toUpperCase(), ids = list(props.get("ATOMS")).map((n) => idOf.get(n)).filter((n): n is number => n !== undefined);
      if (sgroups.length < 10_000) sgroups.push({ type, atoms: ids, label: (props.get("LABEL") ?? "").slice(0, 30) });
    }
  }
  if (!atoms.length && !lines.some((l) => l.startsWith("BEGIN CTAB"))) throw bad("no connection table");
  // A star that is no ligand's centre is an unknown atom.
  for (const a of atoms) { if (a.star && !a.centre) a.text = "*"; delete a.star; }
  // The centre point sits in the middle of its atoms.
  for (const a of atoms) if (a.centre?.atoms.length) {
    const xs = a.centre.atoms.map((i) => atoms[i].location);
    a.location = [xs.reduce((s, q) => s + q[0], 0) / xs.length, xs.reduce((s, q) => s + q[1], 0) / xs.length, 0];
  }
  // Aromatic bonds as alternating single and double bonds, except in a ring that is a π ligand (kept aromatic, drawn
  // with its circle).
  const ligand = new Set(atoms.flatMap((a) => (a.centre && !a.centre.variable && a.centre.atoms.length >= 3 ? a.centre.atoms : [])));
  const arom = bonds.filter((b) => b.type === AROMATIC && !(ligand.has(b.atoms[0]) && ligand.has(b.atoms[1])));
  if (arom.length) {
    const can = [...new Set(arom.flatMap((b) => b.atoms))].filter((i) => atoms[i].label !== "O" && atoms[i].label !== "S");
    const pick = getKekuleBonds(arom.map((b) => b.atoms), can);
    arom.forEach((b, n) => { b.type = pick[n] ? 2 : 1; });
  }
  let mol: Molecule = { atoms, bonds };
  // Superatoms back to their labels, contracted onto the atom bonded to the rest; the last first, so the numbers of the
  // others stay right (each contraction removes atoms).
  const tagged = { ...mol, atoms: mol.atoms.map((a, i) => ({ ...a, tag: i })) };
  mol = tagged;
  for (const g of sgroups) {
    if (g.type !== "SUP" || !g.label || !g.atoms.length) continue;
    const ids = new Set(mol.atoms.flatMap((a, i) => (g.atoms.includes((a as Atom & { tag: number }).tag) ? [i] : [])));
    if (!ids.size) continue;
    const keep = [...ids].find((i) => mol.bonds.some((b) => b.atoms.includes(i) && !ids.has(b.atoms[0] === i ? b.atoms[1] : b.atoms[0]))) ?? [...ids][0];
    mol = createGroup(mol, keep, ids, g.label);
  }
  return { ...mol, atoms: mol.atoms.map(({ tag: _, ...a }: Atom & { tag?: number }) => a) };
}
