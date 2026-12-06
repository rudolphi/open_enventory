// MDL molfiles and RXN files, read and written by the editor itself (no Indigo), as open enventory reads and writes
// them (lib_molfile.php): V2000 out, V2000 or V3000 in. Kept: charges, isotopes, radicals, map numbers, wedges, aliases,
// residues as superatom S-groups (SUP), and open enventory's template line (M  ATT: the attachment atom, the shortcuts
// and the template's name). Every file is read as hostile: sizes and counts are checked before anything is built.
import * as E from "./core/edit.ts";
import { isElementSymbol } from "./core/labels.ts";
import { getKekuleBonds } from "./core/rings.ts";
import { readMolfileV3000 } from "./v3000.ts";
import { AROMATIC, HBOND, getBondOrder, QUADRUPLE, type Atom, type Molecule } from "./core/model.ts";
import { expandResidues, type Residue } from "./chemistry.ts";
import { expandMultiples, readRepeats, sgroupLines, type ReadGroup } from "./brackets.ts";

export type Att = { shortcuts: string; name: string };
export type AttAtom = Atom & { att?: Att }; // the template's attachment atom (open enventory's M  ATT)
export type RxnStep = { reactants: number[][]; products: number[][]; agents: number[][] };

const MOST_ATOMS = 5000, MOST_TEXT = 20 * 1024 * 1024, ANGSTROM = 1.5; // bond length in a file, in Å
const pad = (v: number | string, n = 3) => String(v).padStart(n);
const num = (s: string) => { const v = parseFloat(s); return Number.isFinite(v) ? v : 0; };
const int = (s: string) => { const v = parseInt(s, 10); return Number.isFinite(v) ? v : 0; };
const bad = (why: string) => new Error(`Not a molfile the editor can read: ${why}.`);

// ---- Reading ----
export const isRxn = (text: string) => /^\s*\$RXN/.test(text);

// A molfile (V2000 or V3000) as a drawing, its median bond one bond length, its structures close (packFragments).
export function readMol(text: string): Molecule {
  if (text.length > MOST_TEXT) throw bad("too large");
  // V3000: a coordinative bond (type 9) to a metal is drawn as a plain bond, and a complex as it was drawn (uncoordinate),
  // as after V2000 (writeMolV3000 writes π ligands as one bond to their middle, ENDPTS, which readMolfileV3000 reads)
  if (/V3000/.test(text.slice(0, 2000))) {
    const m = readMolfileV3000(text), metal = m.atoms.map((a) => isMetalAtom(a));
    for (const b of m.bonds) if (b.display === "dative" && metal[b.atoms[0]] !== metal[b.atoms[1]]) { delete b.display; b.query = "any"; }
    return E.packFragments(E.normaliseMolecule(uncoordinate(m)));
  }
  const lines = text.replace(/\r/g, "").split("\n"), c = lines[3];
  if (!c || !/V2000/.test(c) && !/^\s*\d+\s+\d+/.test(c)) throw bad("no counts line");
  const na = int(c.slice(0, 3)), nb = int(c.slice(3, 6));
  if (na > MOST_ATOMS || nb > MOST_ATOMS * 4 || lines.length < 4 + na + nb) throw bad("counts do not fit the file");
  const atoms: AttAtom[] = [], oldCharge: number[] = [];
  for (let k = 0; k < na; k++) {
    const l = lines[4 + k], sym = l.slice(31, 34).trim(), x = num(l.slice(0, 10)), y = num(l.slice(10, 20)), z = num(l.slice(20, 30)), map = int(l.slice(60, 63));
    const a: AttAtom = { label: "C", location: [x, y, z] };
    if (sym === "D" || sym === "T") Object.assign(a, { label: "H", isotope: sym === "D" ? 2 : 3 });
    else if (isElementSymbol(sym)) a.label = sym;
    else Object.assign(a, { label: "C", text: sym === "R#" ? "R" : sym || "*" }); // A, Q, *, R#, L: a written label
    if (map) a.map = map;
    atoms.push(a);
    oldCharge.push([0, 3, 2, 1, 0, -1, -2, -3][int(l.slice(36, 39))] ?? 0); // the atom block's charge, unless M  CHG says
  }
  const bonds: Molecule["bonds"] = [];
  for (let k = 0; k < nb; k++) {
    const l = lines[4 + na + k], a = int(l.slice(0, 3)) - 1, b = int(l.slice(3, 6)) - 1, t = int(l.slice(6, 9)), st = int(l.slice(9, 12));
    if (a < 0 || b < 0 || a >= na || b >= na || a === b) continue;
    const bond: Molecule["bonds"][number] = { atoms: [a, b], type: t >= 1 && t <= 4 ? t : t === 10 ? HBOND : 1 };
    if (t === 8) Object.assign(bond, { query: "any", display: "dashed" }); // any bond, drawn dashed as VectorMol draws it
    if (t === 1 && st === 1) bond.stereo = 1;
    else if (t === 1 && st === 6) bond.stereo = 6;
    else if (t === 1 && st === 4) bond.display = "wavy";
    bonds.push(bond);
  }
  // Properties: charges, radicals, isotopes, aliases, superatom S-groups and the template line.
  let chg = false;
  const groups = new Map<number, ReadGroup>(), group = (n: number) => groups.get(n) ?? (groups.set(n, { atoms: [] }), groups.get(n)!);
  for (let k = 4 + na + nb; k < lines.length; k++) {
    const l = lines[k];
    if (l.startsWith("M  END")) break;
    const pairs = () => { const f = l.slice(9).trim().split(/\s+/).map(int), out: [number, number][] = []; for (let n = 0; n + 1 < f.length; n += 2) out.push([f[n] - 1, f[n + 1]]); return out.filter(([a]) => a >= 0 && a < na); };
    if (l.startsWith("M  CHG")) { chg = true; for (const [a, v] of pairs()) atoms[a].charge = v || undefined; }
    else if (l.startsWith("M  RAD")) for (const [a, v] of pairs()) atoms[a].radical = v === 2 ? 1 : v === 3 ? 2 : v === 1 ? 3 : undefined;
    else if (l.startsWith("M  ISO")) for (const [a, v] of pairs()) atoms[a].isotope = v;
    else if (l.startsWith("M  RGP")) { for (const [a, v] of pairs()) if (atoms[a].text === "R" && v > 0) atoms[a].text = `R${v}`; }
    else if (l.startsWith("A  ")) { const a = int(l.slice(3, 6)) - 1, t = (lines[++k] ?? "").trim().slice(0, 30); if (a >= 0 && a < na && t) atoms[a] = { ...atoms[a], text: t, label: isElementSymbol(t) ? t : atoms[a].label }; }
    else if (l.startsWith("M  STY")) { const f = l.slice(9).trim().split(/\s+/); for (let n = 0; n + 1 < f.length; n += 2) group(int(f[n])).type = f[n + 1]; }
    else if (l.startsWith("M  SAL")) { const f = l.slice(6).trim().split(/\s+/).map(int); group(f[0]).atoms.push(...f.slice(2).map((a) => a - 1).filter((a) => a >= 0 && a < na)); }
    else if (l.startsWith("M  SMT")) group(int(l.slice(6, 10))).label = l.slice(11).trim().slice(0, 30);
    else if (l.startsWith("M  SPA")) { const f = l.slice(6).trim().split(/\s+/).map(int), g = group(f[0]); g.parents = [...(g.parents ?? []), ...f.slice(2).map((a) => a - 1).filter((a) => a >= 0 && a < na)]; }
    else if (l.startsWith("M  SDI")) { const f = l.slice(6).trim().split(/\s+/), g = group(int(f[0])); if ((g.sdi?.length ?? 0) < 8) g.sdi = [...(g.sdi ?? []), f.slice(2, 6).map(num)]; }
    else if (l.startsWith("M  SCN")) { const f = l.slice(6).trim().split(/\s+/); for (let n = 1; n + 1 < f.length; n += 2) group(int(f[n])).connect = f[n + 1]; }
    else if (l.startsWith("M  ATT")) {
      // M  ATT  nnn aaa shortcuts   name (lib_molfile.php getTemplateLine)
      const m = /^M {2}ATT\s+\d+\s+(\d+)\s?(.*)$/.exec(l), a = m ? int(m[1]) - 1 : -1, rest = m?.[2] ?? "", cut = rest.indexOf("   ");
      if (a >= 0 && a < na) atoms[a].att = { shortcuts: (cut >= 0 ? rest.slice(0, cut) : rest).trim(), name: cut >= 0 ? rest.slice(cut + 3).trim() : "" };
    }
  }
  if (!chg) oldCharge.forEach((v, a) => { if (v) atoms[a].charge = v; });
  let mol: Molecule = { atoms, bonds };
  // Aromatic bonds (type 4) as alternating single and double bonds.
  const arom = bonds.map((b, k) => [b, k] as const).filter(([b]) => b.type === AROMATIC);
  if (arom.length) {
    const can = [...new Set(arom.flatMap(([b]) => b.atoms))].filter((a) => atoms[a].label !== "O" && atoms[a].label !== "S");
    const pick = getKekuleBonds(arom.map(([b]) => b.atoms), can);
    arom.forEach(([b], n) => { b.type = pick[n] ? 2 : 1; (b as { arom?: true }).arom = true; });
  }
  // Superatoms back to labels: each group's atoms contracted onto the one bonded to the rest. Repeat units (SRU, MUL)
  // first, as brackets: a multiple group's drawn-out copies go (brackets.ts).
  mol = { ...mol, atoms: mol.atoms.map((a, i) => ({ ...a, tag: i })) as Atom[] };
  mol = readRepeats(mol, [...groups.values()]);
  for (const g of groups.values()) {
    if (g.type !== "SUP" || !g.label || !g.atoms.length) continue;
    const ids = new Set(mol.atoms.flatMap((a, i) => (g.atoms.includes((a as Atom & { tag: number }).tag) ? [i] : [])));
    if (!ids.size) continue;
    mol = E.contractSuperatom(mol, ids, g.label); // a chelating ligand (two bonds to one metal) as an arc, P^N
  }
  mol = { ...mol, atoms: mol.atoms.map(({ tag: _, ...a }: Atom & { tag?: number }) => a) };
  // π ligands back as bonds to their middles, their rings aromatic again as written; the complex as drawn (uncoordinate).
  mol = haptoCentres(mol);
  const ringOf = new Set(mol.atoms.flatMap((a) => (a.centre && !a.centre.variable ? [a.centre.atoms] : [])).filter((g) => g.length >= 3).flatMap((g) => g));
  mol = { ...mol, bonds: mol.bonds.map(({ arom, ...b }: Molecule["bonds"][number] & { arom?: true }) => (arom && ringOf.has(b.atoms[0]) && ringOf.has(b.atoms[1]) ? { ...b, type: AROMATIC } : b)) };
  return E.packFragments(E.normaliseMolecule(uncoordinate(mol)));
}

// π complexes as a lab journal stores them (open enventory, lib_molecule_metalorg.php): the metal bonded to each atom of
// the ligand. Three or more of a metal's neighbours (C, N, O, P, S) bonded to one another (an allyl group, a Cp ring, an
// arene) are drawn again as one bond from the metal to their middle, as haptoBonds wrote them. Two joined by a double bond
// with bonds of type 8 (an η2 olefin) are drawn with one bond to its middle; two with plain bonds (a metallacyclopropane) stay.
const SIDE_ON = new Set(["C", "N", "O", "P", "S"]);
const NOT_METAL = new Set(["H", "D", "T", "He", "B", "C", "N", "O", "F", "Ne", "Si", "P", "S", "Cl", "Ar", "Ge", "As", "Se", "Br", "Kr", "Sb", "Te", "I", "Xe", "At", "Rn"]);
function haptoCentres(m: Molecule): Molecule {
  let out = m;
  for (let metal = 0; metal < m.atoms.length; metal++) {
    const am = m.atoms[metal];
    if (am.text ? am.text !== "M" : NOT_METAL.has(am.label)) continue; // a metal, or the query label M (any metal)
    const nbrs = out.bonds.filter((b) => b.atoms.includes(metal)).map((b) => (b.atoms[0] === metal ? b.atoms[1] : b.atoms[0])).filter((j) => SIDE_ON.has(out.atoms[j].label) && !out.atoms[j].text);
    const set = new Set(nbrs), seen = new Set<number>();
    for (const start of nbrs) {
      if (seen.has(start)) continue;
      const group = [start], todo = [start];
      seen.add(start);
      while (todo.length) {
        const i = todo.pop()!;
        for (const b of out.bonds) if (b.atoms.includes(i)) { const j = b.atoms[0] === i ? b.atoms[1] : b.atoms[0]; if (set.has(j) && !seen.has(j)) { seen.add(j); group.push(j); todo.push(j); } }
      }
      // An olefin bonded side-on (type 8 to both atoms of a double bond): one bond to its middle, as the η tool draws it.
      const toPair = group.length === 2 ? out.bonds.filter((b) => b.atoms.includes(metal) && group.some((i) => b.atoms.includes(i))) : [];
      const olefin = group.length === 2 && toPair.every((b) => b.query === "any") && out.bonds.some((b) => (b.type === 2 || b.type === 3) && group.every((i) => b.atoms.includes(i)));
      if (group.length < 3 && !olefin) continue;
      const g = new Set(group), parts = dienePairs(out, group) ?? [group];
      const kept = out.bonds.filter((b) => !(b.atoms.includes(metal) && (g.has(b.atoms[0]) || g.has(b.atoms[1]))));
      const centres = parts.map((p) => ({ label: "C", location: [p.reduce((s, i) => s + out.atoms[i].location[0], 0) / p.length, p.reduce((s, i) => s + out.atoms[i].location[1], 0) / p.length, 0], centre: { atoms: p } }) as Atom);
      out = { ...out, atoms: [...out.atoms, ...centres], bonds: [...kept, ...centres.map((_, k) => ({ type: 1, atoms: [metal, out.atoms.length + k] as [number, number] }))] };
    }
  }
  return out;
}

// An SD file's records, or one molfile. Each record starts on the line after $$$$, and its first line (the title) may
// be empty, as lab journals often leave it: nothing before the counts line is trimmed.
export function readSdf(text: string): Molecule[] {
  return text.replace(/\r/g, "").split(/^\$\$\$\$[ \t]*(?:\n|$)/m).filter((r) => /M {2}END|V2000|V3000/.test(r)).slice(0, 50).map(readMol);
}

// A reaction: reactants in a row with plus signs, the arrow with any reagents over it, then the products, as
// open enventory and VectorMol lay one out.
export function readRxn(text: string): Molecule {
  if (text.length > MOST_TEXT) throw bad("too large");
  if (/^\s*\$RXN V3000/.test(text)) return readRxnV3000(text);
  const parts = text.replace(/\r/g, "").split(/^\$MOL[ \t]*\n/m), head = parts[0].split("\n");
  const counts = head[4] ?? "", r = int(counts.slice(0, 3)), p = int(counts.slice(3, 6)), a = int(counts.slice(6, 9));
  const mols = parts.slice(1).map(readMol);
  if (mols.length < r + p) throw new Error("This RXN file lists more structures than it holds.");
  return layoutReaction(mols.slice(0, r), mols.slice(r, r + p), mols.slice(r + p, r + p + a));
}
export function layoutReaction(reactants: Molecule[], products: Molecule[], agents: Molecule[] = []): Molecule {
  let out: Molecule = { atoms: [], bonds: [] }, x = 0;
  const place = (m: Molecule, y = 0) => {
    const b = E.getAtomBox(m) ?? [0, 0, 0, 0];
    out = E.insertMolecule(out, m, [x - b[0], y - (b[1] + b[3]) / 2]).mol;
    x += b[2] - b[0];
    return b;
  };
  reactants.forEach((m, k) => { if (k) { out = E.addText(out, { text: "+", x: x + 0.55, y: -0.25, size: 10 })[0]; x += 1.6; } place(m); });
  const from = x + (reactants.length ? 0.8 : 0), width = Math.max(2.5, ...agents.map((m) => { const b = E.getAtomBox(m); return b ? b[2] - b[0] + 1 : 0; }));
  out = E.insertArrow(out, { kind: "reaction", from: [from, 0], to: [from + width, 0] })[0];
  let ay = 0.6;
  for (const m of agents) { const b = E.getAtomBox(m) ?? [0, 0, 0, 0]; out = E.insertMolecule(out, m, [from + width / 2 - (b[0] + b[2]) / 2, ay - b[1]]).mol; ay += b[3] - b[1] + 1.5; } // further apart than REAGENT_NEAR (react.ts), so each stays its own
  x = from + width + 0.8;
  products.forEach((m, k) => { if (k) { out = E.addText(out, { text: "+", x: x + 0.55, y: -0.25, size: 10 })[0]; x += 1.6; } place(m); });
  return out;
}

// ---- Writing ----
// η bonds (a metal bonded to the middle of a Cp ring, an arene or an allyl group): a V2000 molfile cannot hold a bond to
// a ring's middle, so the metal is bonded to each atom of the ring instead, as ISIS and Reaxys write it (with bonds of type
// 8 and the ligand in a form open enventory counts right: coordinate()). The point in the middle is not an atom and is not written. (A variable attachment, a substituent on one of several atoms, cannot
// be written this way and stays as it is.)
// Each bond to a ring atom is marked with its group (hapto), so coordinate() knows the ring or chain it belongs to.
type HaptoBond = Molecule["bonds"][number] & { hapto?: number };
// Residues drawn out, then η points made bonds (haptoBonds): so a π ligand grouped as a residue (an η3 allyl as R,
// E.createGroup) is written as its atoms bonded to the metal, not as its point. The residues' atoms are numbered again
// without the points; a residue attached by its point is attached by the point's first atom.
function expandedWithHapto(drawn: Molecule): { mol: Molecule; residues: Residue[] } {
  const e = expandResidues(drawn), gone = e.mol.atoms.flatMap((a, i) => (a.centre && !a.centre.variable ? [i] : []));
  if (!gone.length) return e;
  const set = new Set(gone), map = (i: number) => i - gone.filter((g) => g < i).length;
  const residues = e.residues.map((r) => ({ ...r, atoms: r.atoms.filter((i) => !set.has(i)).map(map), attach: map(set.has(r.attach) ? e.mol.atoms[r.attach].centre!.atoms[0] : r.attach) })).filter((r) => r.atoms.length);
  return { mol: haptoBonds(e.mol), residues };
}
function haptoBonds(m: Molecule): Molecule {
  const centres = new Set(m.atoms.flatMap((a, i) => (a.centre && !a.centre.variable ? [i] : [])));
  if (!centres.size) return m;
  const extra: HaptoBond[] = [];
  let group = 0;
  for (const b of m.bonds)
    for (const end of [0, 1] as const) {
      const c = b.atoms[end], other = b.atoms[1 - end];
      if (centres.has(c) && !centres.has(other)) { group++; for (const r of m.atoms[c].centre!.atoms) extra.push({ type: 1, atoms: [other, r], hapto: group }); }
    }
  return E.removeAtoms({ ...m, bonds: [...m.bonds, ...extra] }, centres);
}

// ---- Metal complexes as open enventory reads them ----
// V2000 has no coordinative bond, and open enventory works out each atom's hydrogens from its valence less all its bond
// orders (lib_molfile.php getImplHyd), a bond to a metal included: written as plain bonds, ferrocene would be C10Fe, and
// every PPh3, CO or bridging Cl would gain a hydrogen. So a molfile from the editor holds metal complexes as the
// ligands themselves, joined to their metal so that each atom counts its hydrogens right:
// - a π ligand (a bond to a ring's middle), as V2000 lab journals hold it (piForm "classic", the default): Cp, arene,
//   C7H7, allyl bonded to the metal with a single bond from each atom, the ligand's own bonds single (Cp C5H5, allyl
//   C3H5); an olefin or diene (bonds to the middle of its double bonds) with no bond to the metal. With piForm "any":
//   each atom bonded with type 8 (open enventory counts it as order 0), a ring aromatic, an open chain alternating, a
//   radical on its end when it has an odd number (allyl: CH2=CH–CH2•);
// - a donor already saturated without the metal (PPh3, NR3, pyridine, a C=O or ether O, a halide's second metal):
//   type 8; an η2 olefin or alkyne (a bond to the middle of its double or triple bond) is a π ligand of two atoms, its
//   bond kept; two σ bonds to the atoms of a double bond (a metallacyclopropene) stay single;
// - terminal CO: C−≡O+ (open enventory's own form of CO), type 8; a carbene C next to N, O or S (an NHC): its free pair
//   (MDL's singlet radical), type 8;
// - σ bonds (M–Cl, M–CH3, M–Ph, an acetate's O–M) and bonds between metals stay single.
// readMol undoes each of these, so the drawing comes back as it was drawn.
// How π ligands are handed on (the lab journal's setting): "classic" as V2000 lab journals hold them (a single bond
// from the metal to each atom of Cp, arene or allyl, an olefin without bond), "any" with bonds of type 8 to each atom.
export type PiForm = "classic" | "any";
let piForm: PiForm = "classic";
export function setPiForm(form: PiForm) { piForm = form; }
const NORMAL_VALENCE: Record<string, number> = { C: 4, N: 3, P: 3, As: 3, O: 2, S: 2, Se: 2, F: 1, Cl: 1, Br: 1, I: 1, B: 3, Si: 4 };
const HALOGEN = new Set(["F", "Cl", "Br", "I"]);
const isMetalAtom = (a: Atom | undefined) => !!a && !a.centre && (a.text ? a.text === "M" : !NOT_METAL.has(a.label));
// form: how π ligands are written (piForm); keep: their bonds keep their group (hapto), for the V3000 writer.
function coordinate(m: Molecule, form: PiForm = piForm, keep = false): Molecule {
  const metal = m.atoms.map((a) => isMetalAtom(a));
  if (!metal.some(Boolean)) return m;
  const atoms = m.atoms.map((a) => ({ ...a })), bonds: HaptoBond[] = m.bonds.map((b) => ({ ...b }));
  const other = (b: HaptoBond, i: number) => (b.atoms[0] === i ? b.atoms[1] : b.atoms[0]);
  const toMetal = (b: HaptoBond) => metal[b.atoms[0]] !== metal[b.atoms[1]];
  const ligand = (b: HaptoBond) => (metal[b.atoms[0]] ? b.atoms[1] : b.atoms[0]);
  const dative = (b: HaptoBond) => { b.type = 1; b.query = "any"; delete b.stereo; delete b.display; };
  // Hydrogens a label writes (NH3, OH2, PH3): they count as bonds.
  const labelH = (a: Atom) => { const t = a.text ?? "", r = /^(?:[A-Z][a-z]?H(\d?)|H(\d?)[A-Z][a-z]?)$/.exec(t); return r ? +(r[1] || r[2] || 1) : a.implicitHCount ?? 0; };
  const nonMetal = (i: number) => bonds.reduce((s, b) => (b.atoms.includes(i) && !toMetal(b) && b.type !== HBOND ? s + getBondOrder(b.type) : s), 0) + labelH(atoms[i]);
  // π ligands: each group's atoms, a ring aromatic, a chain alternating.
  const groups = new Map<number, number[]>();
  for (const b of bonds) if (b.hapto) groups.set(b.hapto, [...(groups.get(b.hapto) ?? []), ligand(b)]);
  if (form === "classic") {
    // As V2000 lab journals hold them (ISIS, VectorMol 1): an olefin or diene (bonds to the middle of its double bonds)
    // with no bond to the metal, its double bonds kept; any other π ligand (Cp, arene, allyl, C7H7) bonded to the metal
    // with a single bond from each atom, its own bonds single. Each atom then counts its hydrogens right by the usual
    // valences (Cp C5H5, allyl C3H5, benzene C6H6), with no radical or aromatic form needed.
    const drop = new Set<HaptoBond>();
    for (const [g, ids] of groups) {
      const mine = bonds.filter((b) => b.hapto === g);
      if (ids.length === 2) { for (const b of mine) drop.add(b); continue; }
      // An η3 group with an O, N or S at one end (an enolate, an aza-allyl): formally the σ-bonded form, as chemists
      // write it in a classic molfile: the metal on the carbon end, the heteroatom doubly bonded to the middle atom
      // (Pd–CH2–C(=O)OMe). Each atom then counts its hydrogens right.
      if (ids.length === 3) {
        const path = chainPath({ atoms, bonds }, ids), het = (i: number) => ["O", "N", "S"].includes(atoms[i].label) && !atoms[i].text;
        if (path && het(path[0]) !== het(path[2])) {
          const [x, mid, c] = het(path[0]) ? path : [...path].reverse();
          for (const b of mine) if (!b.atoms.includes(c)) drop.add(b); else { delete b.hapto; delete b.query; delete b.display; delete b.stereo; b.type = 1; }
          for (const b of bonds) if (b.atoms.includes(mid) && (b.atoms.includes(x) || b.atoms.includes(c))) { b.type = b.atoms.includes(x) ? 2 : 1; delete b.display; delete b.stereo; delete b.query; }
          for (const i of ids) if (atoms[i].radical === 1) delete atoms[i].radical;
          continue;
        }
      }
      const set = new Set(ids);
      for (const b of bonds) if (set.has(b.atoms[0]) && set.has(b.atoms[1])) { b.type = 1; delete b.display; delete b.stereo; delete b.query; }
      for (const b of mine) { delete b.hapto; delete b.query; delete b.display; delete b.stereo; b.type = 1; }
      for (const i of ids) if (atoms[i].radical === 1) delete atoms[i].radical;
    }
    for (let k = bonds.length - 1; k >= 0; k--) if (drop.has(bonds[k])) bonds.splice(k, 1);
    groups.clear();
  }
  for (const ids of groups.values()) {
    const set = new Set(ids), inner = bonds.filter((b) => set.has(b.atoms[0]) && set.has(b.atoms[1]));
    const degree = (i: number) => inner.filter((b) => b.atoms.includes(i)).length;
    if (ids.length >= 3 && ids.every((i) => degree(i) === 2)) { for (const b of inner) { b.type = AROMATIC; delete b.display; } continue; }
    // An open chain, from one end: double, single, double…; an odd one ends on a radical.
    const start = ids.find((i) => degree(i) === 1);
    // An η2 olefin or alkyne keeps its double or triple bond.
    if (start === undefined || ids.length === 2) continue;
    const path = [start];
    for (let i = start, prev = -1; ;) { const next = inner.find((b) => b.atoms.includes(i) && other(b, i) !== prev); if (!next) break; prev = i; i = other(next, i); path.push(i); }
    path.slice(1).forEach((j, k) => { const b = inner.find((x) => x.atoms.includes(path[k]) && x.atoms.includes(j))!; b.type = k % 2 ? 1 : 2; delete b.display; delete b.stereo; });
    const end = atoms[path[path.length - 1]];
    if (path.length % 2 && !end.charge && !end.radical) end.radical = 1;
  }
  for (const b of bonds) if (b.hapto) { dative(b); if (!keep) delete b.hapto; }
  // Every other bond to a metal: σ or dative, by its ligand atom.
  const halideSeen = new Set<number>();
  for (const b of bonds) {
    if (!toMetal(b) || b.query === "any" || b.type === HBOND) continue;
    const x = ligand(b), a = atoms[x], v = NORMAL_VALENCE[a.label];
    if (v === undefined || a.text && !labelH(a)) continue;
    const own = nonMetal(x);
    // Two σ bonds to the atoms of a double bond (a metallacyclopropene) stay σ bonds: an η2 olefin is drawn with a
    // bond to its middle, and is written above.
    if (HALOGEN.has(a.label)) { if (own > 0 || halideSeen.has(x)) dative(b); halideSeen.add(x); continue; }
    if (a.label === "C") {
      const nbrs = bonds.filter((p) => p.atoms.includes(x) && !toMetal(p)), metals = bonds.filter((p) => p.atoms.includes(x) && toMetal(p)).length;
      const o = nbrs.length === 1 ? other(nbrs[0], x) : -1;
      // Terminal CO: C−≡O+, as open enventory turns a charged C≡O back into carbon monoxide.
      if (o >= 0 && atoms[o].label === "O" && !atoms[o].text && metals === 1 && bonds.filter((p) => p.atoms.includes(o)).length === 1 && (nbrs[0].type === 2 || nbrs[0].type === 3) && !a.charge && !atoms[o].charge) {
        nbrs[0].type = 3; a.charge = -1; atoms[o].charge = 1; dative(b); continue;
      }
      // A carbene next to a heteroatom (NHC, Fischer carbene): its free pair as MDL's singlet.
      if (own === 2 && metals === 1 && !a.charge && !a.radical && nbrs.some((p) => ["N", "O", "S"].includes(atoms[other(p, x)].label))) { a.radical = 3; dative(b); }
      continue;
    }
    if (own >= v + Math.max(0, a.charge ?? 0)) dative(b);
  }
  return { ...m, atoms, bonds };
}
// A π ligand's atoms in order along an open chain with an odd number of atoms (η3 allyl, η5 pentadienyl), or undefined
// (a ring, a diene, a branched group).
export function oddChain(m: Molecule, group: number[]): number[] | undefined {
  return group.length % 2 ? chainPath(m, group) : undefined;
}
// A π ligand's atoms in order along an open chain (an allyl, a diene), or undefined (a ring, a branched group).
export function chainPath(m: Molecule, group: number[]): number[] | undefined {
  if (group.length < 3) return undefined;
  const set = new Set(group), inner = m.bonds.filter((b) => set.has(b.atoms[0]) && set.has(b.atoms[1]));
  if (inner.length !== group.length - 1) return undefined;
  const start = group.find((i) => inner.filter((b) => b.atoms.includes(i)).length === 1);
  if (start === undefined) return undefined;
  const path = [start];
  for (let i = start, prev = -1; ;) {
    const next = inner.find((b) => b.atoms.includes(i) && !b.atoms.includes(prev) && (b.atoms[0] === i ? b.atoms[1] : b.atoms[0]) !== i);
    if (!next) break;
    const j = next.atoms[0] === i ? next.atoms[1] : next.atoms[0];
    if (path.includes(j)) break;
    prev = i; i = j; path.push(j);
  }
  return path.length === group.length ? path : undefined;
}
// A diene (an open chain of 4, 6…) bonded to a metal is drawn as chemists draw it: a bond from the metal to the middle
// of each of its double bonds, along the chain the 1st and 2nd atoms, the 3rd and 4th… (as coordinate() writes them).
export function dienePairs(m: Molecule, group: number[]): number[][] | undefined {
  const path = group.length >= 4 && group.length % 2 === 0 ? chainPath(m, group) : undefined;
  return path && path.flatMap((_, k) => (k % 2 ? [] : [[path[k], path[k + 1]]]));
}
// The arc chemists draw across an allyl (or pentadienyl) group bonded η3 (η5) to a metal: from near its first atom to
// near its last, through mid, a point inside the chain's bend, 0.6 of the way from its middle atom to the middle of its
// ends; the bond to the metal meets the arc there. With the metal (`metal`, its place) on the other side, beyond the
// middle atom (an η3 benzyl with the metal over its ring carbon), the arc goes round that side instead, over the middle
// atom, so it faces the metal. Bond lengths, y up: the arc as a quadratic curve (from, control, to).
export function allylArc(m: Molecule, path: number[], metal?: readonly number[]): { from: [number, number]; control: [number, number]; to: [number, number]; mid: [number, number] } {
  const at = (i: number): [number, number] => [m.atoms[i].location[0], m.atoms[i].location[1]];
  const a = at(path[0]), c = at(path[path.length - 1]), b = at(path[(path.length - 1) / 2]), ends: [number, number] = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  const d = [ends[0] - b[0], ends[1] - b[1]], dd = d[0] * d[0] + d[1] * d[1];
  const beyond = !!metal && dd > 1e-9 && (metal[0] - b[0]) * d[0] + (metal[1] - b[1]) * d[1] < 0.5 * dd;
  const k = beyond ? -0.35 : 0.6, mid: [number, number] = [b[0] + k * d[0], b[1] + k * d[1]];
  const pull = (p: [number, number]): [number, number] => [p[0] + 0.22 * (mid[0] - p[0]), p[1] + 0.22 * (mid[1] - p[1])];
  const from = pull(a), to = pull(c);
  return { from, to, mid, control: [2 * mid[0] - (from[0] + to[0]) / 2, 2 * mid[1] - (from[1] + to[1]) / 2] };
}
// readMol's side: the forms coordinate() writes, drawn again as chemists draw them. Bonds of type 8 to a metal become
// plain bonds, C−≡O+ on a metal is C≡O, a carbene's singlet goes, and a π ligand's radical end and aromatic ring are
// drawn as before (the ring keeps its aromatic bonds).
function uncoordinate(m: Molecule): Molecule {
  const metal = m.atoms.map((a) => isMetalAtom(a));
  if (!metal.some(Boolean)) return m;
  const atoms = m.atoms.map((a) => ({ ...a })), bonds = m.bonds.map((b) => ({ ...b }));
  const onMetal = (i: number) => bonds.some((b) => b.atoms.includes(i) && metal[b.atoms[0] === i ? b.atoms[1] : b.atoms[0]]);
  for (const b of bonds) if (b.query === "any" && metal[b.atoms[0]] !== metal[b.atoms[1]]) { delete b.query; delete b.display; b.type = 1; }
  atoms.forEach((a, i) => {
    if (a.label === "C" && a.charge === -1 && onMetal(i)) {
      const t = bonds.find((b) => b.atoms.includes(i) && b.type === 3), o = t ? (t.atoms[0] === i ? t.atoms[1] : t.atoms[0]) : -1;
      if (o >= 0 && atoms[o].label === "O" && atoms[o].charge === 1) { delete a.charge; delete atoms[o].charge; }
    }
    if (a.label === "C" && a.radical === 3 && onMetal(i)) delete a.radical;
  });
  // π ligands (bonds to a ring's middle, haptoCentres): an open chain loses the radical written on its end; an odd one
  // (allyl) is drawn with single bonds and its arc again (allylArc), its bond meeting the arc.
  const out: Molecule = { ...m, atoms, bonds };
  for (const c of atoms) if (c.centre && !c.centre.variable) {
    const set = new Set(c.centre.atoms), ring = c.centre.atoms.every((i) => bonds.filter((b) => b.atoms.includes(i) && set.has(b.atoms[0]) && set.has(b.atoms[1])).length === 2);
    if (!ring) for (const i of c.centre.atoms) if (atoms[i].radical === 1) delete atoms[i].radical;
    const path = oddChain(out, c.centre.atoms);
    if (path) {
      for (const b of bonds) if (set.has(b.atoms[0]) && set.has(b.atoms[1])) { b.type = 1; delete b.display; }
      const k = atoms.indexOf(c), on = bonds.find((b) => b.atoms.includes(k)), metal = on ? atoms[on.atoms[0] === k ? on.atoms[1] : on.atoms[0]].location : undefined;
      const q = allylArc(out, path, metal).mid;
      c.location = [q[0], q[1], c.location[2] ?? 0];
    }
  }
  return out;
}
// A drawing's structures as a V2000 molfile. Residues are drawn out as atoms and listed as superatom S-groups.
export function writeMol(drawn: Molecule, title = ""): string {
  const expanded = expandedWithHapto(drawn), residues = expanded.residues, { mol, multiples } = expandMultiples(coordinate(expanded.mol));
  const keep = mol.bonds.filter((b) => b.type !== HBOND);
  if (mol.atoms.length > 999 || keep.length > 999) throw new Error("A V2000 molfile holds at most 999 atoms and 999 bonds.");
  const out = [title.slice(0, 80), "  VectorMol2", "", `${pad(mol.atoms.length)}${pad(keep.length)}  0  0  0  0  0  0  0  0999 V2000`];
  const aliases: string[] = [], chg: [number, number][] = [], rad: [number, number][] = [], iso: [number, number][] = [], rgp: [number, number][] = [];
  mol.atoms.forEach((a, i) => {
    const f = (v: number) => (Math.abs(v * ANGSTROM) < 5e-5 ? 0 : v * ANGSTROM).toFixed(4).padStart(10);
    // A written label (a residue is drawn out by now): an element as itself; generic query labels as MDL writes them,
    // R and R1 to R99 as R# with its R-group number, A, Q and X as the symbol, any other (M, G, ALK, ARY…) as a carbon
    // with the label as its alias, as ChemDraw writes it. open enventory decides what it accepts.
    const t = a.text && !residues.some((r) => r.attach === i) ? a.text : undefined, rn = t ? /^R(\d{0,2})'{0,2}$/.exec(t) : null;
    const sym = !t ? a.label : isElementSymbol(t) ? t : rn ? "R#" : t === "A" || t === "Q" || t === "X" ? t : "C";
    if (rn) rgp.push([i + 1, +rn[1] || 1]);
    else if (t && sym === "C") aliases.push(`A  ${pad(i + 1)}`, t);
    out.push(`${f(a.location[0])}${f(a.location[1])}${f(a.location[2] ?? 0)} ${sym.padEnd(3)} 0  0  0  0  0  0  0  0  0${pad(a.map ?? 0)}  0  0`);
    if (a.charge) chg.push([i + 1, a.charge]);
    if (a.radical) rad.push([i + 1, a.radical === 1 ? 2 : a.radical === 2 ? 3 : 1]);
    if (a.isotope) iso.push([i + 1, a.isotope]);
  });
  for (const b of keep) {
    const type = b.query === "any" ? 8 : b.type === QUADRUPLE ? 1 : b.type, st = b.type === 1 ? (b.stereo === 1 ? 1 : b.stereo === 6 ? 6 : b.display === "wavy" ? 4 : 0) : 0;
    out.push(`${pad(b.atoms[0] + 1)}${pad(b.atoms[1] + 1)}${pad(type)}${pad(st)}  0  0  0`);
  }
  out.push(...aliases);
  const prop = (key: string, list: [number, number][]) => { for (let k = 0; k < list.length; k += 8) { const part = list.slice(k, k + 8); out.push(`M  ${key}${pad(part.length)}${part.map(([a, v]) => ` ${pad(a)} ${pad(v)}`).join("")}`); } };
  prop("CHG", chg); prop("RAD", rad); prop("ISO", iso); prop("RGP", rgp);
  // S-groups: residues as superatoms (SUP), then repeat units (SRU) and multiple groups (MUL).
  const f = (v: number) => (Math.abs(v * ANGSTROM) < 5e-5 ? 0 : v * ANGSTROM).toFixed(4).padStart(10);
  const repeat = sgroupLines(mol, multiples, residues.length + 1, (b) => { const k = keep.indexOf(b); return k >= 0 ? k + 1 : undefined; }, f);
  const types: [number, string][] = [...residues.map((_, k): [number, string] => [k + 1, "SUP"]), ...repeat.types];
  for (let k = 0; k < types.length; k += 8) out.push(`M  STY${pad(Math.min(8, types.length - k))}${types.slice(k, k + 8).map(([n, t]) => ` ${pad(n)} ${t}`).join("")}`);
  if (residues.length) {
    residues.forEach((r, k) => {
      const n = pad(k + 1), set = new Set(r.atoms);
      for (let s = 0; s < r.atoms.length; s += 15) { const part = r.atoms.slice(s, s + 15); out.push(`M  SAL ${n}${pad(part.length)}${part.map((a) => ` ${pad(a + 1)}`).join("")}`); }
      const cross = keep.flatMap((b, j) => (set.has(b.atoms[0]) !== set.has(b.atoms[1]) ? [j + 1] : []));
      if (cross.length) out.push(`M  SBL ${n}${pad(cross.length)}${cross.map((j) => ` ${pad(j)}`).join("")}`);
      out.push(`M  SMT ${n} ${r.label}`);
    });
  }
  out.push(...repeat.lines);
  const att = mol.atoms.findIndex((a) => (a as AttAtom).att);
  if (att >= 0) { const t = (mol.atoms[att] as AttAtom).att!; out.push(`M  ATT  ${pad(1)} ${pad(att + 1)} ${t.shortcuts}   ${t.name}`); }
  out.push("M  END");
  return out.join("\n") + "\n";
}

// One reaction step as an RXN file (V2000): reactants, products, then reagents, which open enventory adds to the
// reactants (lib_molfile.php readRxnfile).
export function writeRxn(m: Molecule, s: RxnStep): string {
  const part = (ids: number[]) => writeMol({ ...E.copyAtoms(m, ids), ...(m.shapes ? { shapes: m.shapes } : {}) }); // brackets go with the atoms they hold
  const all = [...s.reactants, ...s.products, ...s.agents].map(part);
  return [`$RXN`, ``, `  VectorMol2`, ``, `${pad(s.reactants.length)}${pad(s.products.length)}${s.agents.length ? pad(s.agents.length) : ""}`, ...all.map((f) => `$MOL\n${f.trimEnd()}`)].join("\n") + "\n";
}

// ---- V3000 (the lab journal's setting "V3000") ----
// A π ligand is one bond from the metal to a star atom in its middle that lists the ligand's atoms (ENDPTS, ATTACH=ALL,
// MDL's multi-centre bond); a donor's bond is coordinative (type 9). The ligands themselves are written as for piForm
// "any" (a ring aromatic, an allyl with its radical, CO as C-#O+), so that a reader turning each multi-centre bond into
// bonds of type 8 to the ligand's atoms (open enventory) counts the hydrogens right. Residues are superatom S-groups.
// Polymer brackets (repeat units, multiple groups) are not written in V3000: undefined, the caller writes V2000.
const v30 = (line: string): string[] => {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 72) { out.push(`M  V30 ${rest.slice(0, 72)}-`); rest = rest.slice(72); }
  out.push(`M  V30 ${rest}`);
  return out;
};
function ctabV3000(drawn: Molecule): string[] | undefined {
  const expanded = expandedWithHapto(drawn), residues = expanded.residues;
  const { mol, multiples } = expandMultiples(coordinate(expanded.mol, "any", true));
  const coord = (v: number) => (Math.abs(v * ANGSTROM) < 5e-5 ? 0 : v * ANGSTROM).toFixed(4);
  if (sgroupLines(mol, multiples, 1, () => undefined, coord).types.length) return undefined;
  const atoms: (Atom & { star?: number[] })[] = mol.atoms.map((a) => ({ ...a }));
  // Each π ligand: its bonds to the metal become one bond to a star atom in its middle.
  const groups = new Map<number, { metal: number; ids: number[] }>(), metal = mol.atoms.map((a) => isMetalAtom(a));
  for (const b of mol.bonds as HaptoBond[]) if (b.hapto) {
    const m = metal[b.atoms[0]] ? b.atoms[0] : b.atoms[1], l = m === b.atoms[0] ? b.atoms[1] : b.atoms[0], g = groups.get(b.hapto) ?? { metal: m, ids: [] };
    g.ids.push(l);
    groups.set(b.hapto, g);
  }
  const bonds: { type: number; atoms: [number, number]; extra?: string; stereo?: number; display?: string }[] = [];
  for (const b of mol.bonds as HaptoBond[]) {
    if (b.hapto) continue;
    const toMetal = metal[b.atoms[0]] !== metal[b.atoms[1]];
    const type = b.type === HBOND ? 10 : b.query === "any" ? (toMetal ? 9 : 8) : b.type === QUADRUPLE ? 1 : b.type;
    bonds.push({ type, atoms: b.atoms, stereo: b.stereo, display: b.display });
  }
  for (const { metal: m, ids } of groups.values()) {
    const x = ids.reduce((s, i) => s + mol.atoms[i].location[0], 0) / ids.length, y = ids.reduce((s, i) => s + mol.atoms[i].location[1], 0) / ids.length;
    atoms.push({ label: "C", location: [x, y, 0], star: ids });
    bonds.push({ type: 1, atoms: [m, atoms.length - 1], extra: ` ENDPTS=(${ids.length} ${ids.map((i) => i + 1).join(" ")}) ATTACH=ALL` });
  }
  const out = ["M  V30 BEGIN CTAB", `M  V30 COUNTS ${atoms.length} ${bonds.length} ${residues.length} 0 0`, "M  V30 BEGIN ATOM"];
  atoms.forEach((a, i) => {
    const t = a.text && !residues.some((r) => r.attach === i) ? a.text : undefined, rn = t ? /^R(\d{0,2})'{0,2}$/.exec(t) : null;
    const type = a.star ? "*" : !t ? a.label : isElementSymbol(t) ? t : rn ? "R#" : /^[A-Za-z][\w*']{0,9}$/.test(t) ? t : "C";
    let props = "";
    if (a.charge) props += ` CHG=${a.charge}`;
    if (a.radical) props += ` RAD=${a.radical === 1 ? 2 : a.radical === 2 ? 3 : 1}`;
    if (a.isotope) props += ` MASS=${a.isotope}`;
    if (rn) props += ` RGROUPS=(1 ${+rn[1] || 1})`;
    out.push(...v30(`${i + 1} ${type} ${coord(a.location[0])} ${coord(a.location[1])} ${coord(a.location[2] ?? 0)} ${a.map ?? 0}${props}`));
  });
  out.push("M  V30 END ATOM", "M  V30 BEGIN BOND");
  bonds.forEach((b, k) => {
    const cfg = b.type === 1 ? (b.stereo === 1 ? 1 : b.stereo === 6 ? 3 : b.display === "wavy" ? 2 : 0) : 0;
    out.push(...v30(`${k + 1} ${b.type} ${b.atoms[0] + 1} ${b.atoms[1] + 1}${cfg ? ` CFG=${cfg}` : ""}${b.extra ?? ""}`));
  });
  out.push("M  V30 END BOND");
  if (residues.length) {
    out.push("M  V30 BEGIN SGROUP");
    residues.forEach((r, k) => {
      const set = new Set(r.atoms), cross = bonds.flatMap((b, j) => (set.has(b.atoms[0]) !== set.has(b.atoms[1]) ? [j + 1] : []));
      out.push(...v30(`${k + 1} SUP 0 ATOMS=(${r.atoms.length} ${r.atoms.map((a) => a + 1).join(" ")})${cross.length ? ` XBONDS=(${cross.length} ${cross.join(" ")})` : ""} LABEL="${r.label}"`));
    });
    out.push("M  V30 END SGROUP");
  }
  out.push("M  V30 END CTAB");
  return out;
}
const V3000_HEADER = "  0  0  0     0  0            999 V3000";
// A drawing's structures as a V3000 molfile, or undefined when only V2000 can hold it (polymer brackets).
export function writeMolV3000(drawn: Molecule, title = ""): string | undefined {
  const ctab = ctabV3000(drawn);
  return ctab && [title.slice(0, 80), "  VectorMol2", "", V3000_HEADER, ...ctab, "M  END"].join("\n") + "\n";
}
// One reaction step as a V3000 RXN file (reagents as agents, which open enventory adds to the reactants), or undefined.
export function writeRxnV3000(m: Molecule, s: RxnStep): string | undefined {
  const part = (ids: number[]) => ctabV3000({ ...E.copyAtoms(m, ids), ...(m.shapes ? { shapes: m.shapes } : {}) });
  const sections = ([["REACTANT", s.reactants], ["PRODUCT", s.products], ["AGENT", s.agents]] as const).map(([name, list]) => [name, list.map(part)] as const);
  if (sections.some(([, ctabs]) => ctabs.some((c) => !c))) return undefined;
  const out = ["$RXN V3000", "", "  VectorMol2", "", `M  V30 COUNTS ${s.reactants.length} ${s.products.length}${s.agents.length ? ` ${s.agents.length}` : ""}`];
  for (const [name, ctabs] of sections) if (ctabs.length || name !== "AGENT") out.push(`M  V30 BEGIN ${name}`, ...ctabs.flatMap((c) => c!), `M  V30 END ${name}`);
  out.push("M  END");
  return out.join("\n") + "\n";
}
// A V3000 RXN file: each connection table read as its own V3000 molfile, laid out as a V2000 reaction is.
function readRxnV3000(text: string): Molecule {
  const lines = text.replace(/\r/g, "").split("\n"), parts: Record<string, Molecule[]> = { REACTANT: [], PRODUCT: [], AGENT: [] };
  let section = "", ctab: string[] | undefined;
  for (const l of lines) {
    const t = l.startsWith("M  V30 ") ? l.slice(7).trim() : "";
    const sec = /^BEGIN (REACTANT|PRODUCT|AGENT)$/.exec(t);
    if (sec) { section = sec[1]; continue; }
    if (/^END (REACTANT|PRODUCT|AGENT)$/.test(t)) { section = ""; continue; }
    if (!section) continue;
    if (t === "BEGIN CTAB") ctab = [];
    if (ctab) ctab.push(l);
    if (t === "END CTAB" && ctab) {
      parts[section].push(readMol(["", "  VectorMol2", "", V3000_HEADER, ...ctab, "M  END"].join("\n")));
      ctab = undefined;
      if (parts[section].length > 50) throw bad("too many structures");
    }
  }
  return layoutReaction(parts.REACTANT, parts.PRODUCT, parts.AGENT);
}
