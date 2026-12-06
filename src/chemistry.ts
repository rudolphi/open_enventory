// The editor's own chemistry: residues (labels such as OMe, CO2Et, Ph, Boc) drawn out as atoms, and Clean Up
// Structure. A label's atoms come from the label reader (core/labels.ts getLabelSmiles, the attachment atom first), read by
// the small SMILES reader below and laid out by the editor's own layout (core/layout.ts).
import { getLabelSmiles } from "./core/labels.ts";
import { getKekuleBonds } from "./core/rings.ts";
import { cleanLayout as clean2d } from "./core/layout.ts";
import * as E from "./core/edit.ts";
import { HBOND, QUADRUPLE, type Atom, type Bond, type Molecule } from "./core/model.ts";

type P = [number, number];
const MOST_ATOMS = 200; // a label's group is small; anything longer is not read

// ---- A SMILES reader for label groups: atoms, brackets, charges, bonds, branches, ring closures, aromatic rings ----
const ORGANIC = ["Cl", "Br", "B", "C", "N", "O", "P", "S", "F", "I"], AROMATIC = ["b", "c", "n", "o", "p", "s"];
const BRACKET = /^\[(\d*)([A-Z][a-z]?|[a-z][a-z]?)(@*)(H\d*)?([+-]\d*|[+-]+)?(?::\d+)?\]/;

export function smilesMol(s: string): Molecule | undefined {
  const atoms: (Atom & { arom?: boolean; hasH?: boolean })[] = [], bonds: (Bond & { arom?: boolean })[] = [];
  const stack: number[] = [], rings = new Map<string, { atom: number; order: number }>();
  let prev = -1, order = 0, i = 0;
  const add = (a: Atom & { arom?: boolean; hasH?: boolean }) => {
    atoms.push(a);
    const k = atoms.length - 1;
    if (prev >= 0) bonds.push({ atoms: [prev, k], type: order || 1, arom: !order && !!atoms[prev].arom && !!a.arom });
    prev = k;
    order = 0;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === "(") { stack.push(prev); i++; continue; }
    if (c === ")") { prev = stack.pop() ?? -1; i++; continue; }
    if (c === "-" || c === "/" || c === "\\") { order = 1; i++; continue; }
    if (c === "=") { order = 2; i++; continue; }
    if (c === "#") { order = 3; i++; continue; }
    if (c === ":") { order = 0; i++; continue; }
    if (c === ".") { prev = -1; i++; continue; }
    if (/\d|%/.test(c)) {
      const label = c === "%" ? s.slice(i + 1, i + 3) : c;
      i += c === "%" ? 3 : 1;
      const open = rings.get(label);
      if (open) {
        rings.delete(label);
        bonds.push({ atoms: [open.atom, prev], type: order || open.order || 1, arom: !(order || open.order) && !!atoms[open.atom].arom && !!atoms[prev].arom });
      } else rings.set(label, { atom: prev, order });
      order = 0;
      continue;
    }
    if (c === "[") {
      const m = BRACKET.exec(s.slice(i));
      if (!m) return undefined;
      const el = m[2], arom = el === el.toLowerCase(), charge = !m[5] ? 0 : /\d/.test(m[5]) ? (m[5][0] === "-" ? -1 : 1) * +m[5].slice(1) : (m[5][0] === "-" ? -1 : 1) * m[5].length;
      add({ label: arom ? el[0].toUpperCase() + el.slice(1) : el, location: [0, 0, 0], ...(charge ? { charge } : {}), ...(m[1] ? { isotope: +m[1] } : {}), arom, hasH: !!m[4] });
      i += m[0].length;
      continue;
    }
    const org = ORGANIC.find((o) => s.startsWith(o, i)), aro = AROMATIC.find((o) => s.startsWith(o, i));
    if (org) { add({ label: org, location: [0, 0, 0] }); i += org.length; continue; }
    if (aro) { add({ label: aro.toUpperCase(), location: [0, 0, 0], arom: true }); i += 1; continue; }
    return undefined;
  }
  if (rings.size || !atoms.length || atoms.length > MOST_ATOMS) return undefined;
  // Aromatic rings as alternating single and double bonds (Kekulé), as a molfile wants them.
  const aromBonds = bonds.map((b, k) => [b, k] as const).filter(([b]) => b.arom);
  if (aromBonds.length) {
    const can = atoms.flatMap((a, k) => (a.arom && !a.hasH && a.label !== "O" && a.label !== "S" ? [k] : []));
    const pick = getKekuleBonds(aromBonds.map(([b]) => b.atoms), can);
    aromBonds.forEach(([b], n) => { b.type = pick[n] ? 2 : 1; });
  }
  const mol: Molecule = { atoms: atoms.map(({ arom: _, hasH: __, ...a }) => a), bonds: bonds.map(({ arom: _, ...b }) => b) };
  return layout(mol);
}

// Coordinates for a graph without any, drawn as the editor's own tools draw: chains zig-zag (edit.ts addBond) and each
// ring is a regular polygon (edit.ts addRing), its substituents pointing outwards. Rings that share atoms (a fused
// system such as fluorenyl in Fmoc) are laid out by the clean-up geometry instead.
function layout(m: Molecule): Molecule {
  const n = m.atoms.length, nbrs: number[][] = m.atoms.map(() => []);
  m.bonds.forEach((b) => { nbrs[b.atoms[0]].push(b.atoms[1]); nbrs[b.atoms[1]].push(b.atoms[0]); });
  // The rings: each bond that closes one (the bonds after a spanning tree), with the tree path between its ends.
  const parent = new Array<number>(n).fill(-1), depth = new Array<number>(n).fill(-1), tree = new Set<string>(), key = (a: number, b: number) => (a < b ? `${a} ${b}` : `${b} ${a}`);
  depth[0] = 0;
  for (const q = [0]; q.length;) { const i = q.shift()!; for (const j of nbrs[i]) if (depth[j] < 0) { depth[j] = depth[i] + 1; parent[j] = i; tree.add(key(i, j)); q.push(j); } }
  const rings = m.bonds.filter((b) => !tree.has(key(b.atoms[0], b.atoms[1]))).map((b) => {
    let [a, c] = b.atoms;
    const left = [a], right = [c];
    while (a !== c) { if (depth[a] >= depth[c]) { a = parent[a]; left.push(a); } else { c = parent[c]; right.push(c); } }
    return [...left, ...right.slice(0, -1).reverse()];
  });
  if (rings.every((r) => r.length >= 3 && r.length <= 8)) {
    // The group's first atom is where it joins the structure: a stand-in for that bond (a dummy atom to its left)
    // makes everything on it point away from the structure. It is taken out at the end.
    let d: Molecule = { atoms: [{ label: "C", location: [0, 0, 0] }, { label: "C", location: [-1, 0, 0] }], bonds: [{ type: 1, atoms: [0, 1] }] };
    const to = new Map<number, number>([[0, 0]]), queue = [0], left = new Set(rings);
    const place = (x: number, id: number) => { to.set(x, id); queue.push(x); };
    // Each ring once one of its atoms is drawn: round that atom, or, when two of its neighbouring atoms are drawn (a
    // fused ring), on their bond, as the ring tool fuses a ring. Rings joined any other way are left to the fallback.
    const drawRings = () => {
      for (let again = true; again;) {
        again = false;
        for (const r of [...left].sort((p, q) => q.filter((a) => to.has(a)).length - p.filter((a) => to.has(a)).length)) {
          const drawn = r.filter((a) => to.has(a)), size = r.length;
          if (!drawn.length) continue;
          left.delete(r);
          again = true;
          const before = d.atoms.length;
          if (drawn.length === 1) {
            const s = r.indexOf(drawn[0]), cyc = [...r.slice(s), ...r.slice(0, s)];
            d = E.insertRing(d, size, false, { atom: to.get(drawn[0])! });
            cyc.slice(1).forEach((x, k) => place(x, before + k));
            continue;
          }
          const k = r.findIndex((a, i) => to.has(a) && to.has(r[(i + 1) % size]));
          if (drawn.length !== 2 || k < 0) return false;
          const ga = r[k], gb = r[(k + 1) % size], bond = d.bonds.findIndex((b) => b.atoms.includes(to.get(ga)!) && b.atoms.includes(to.get(gb)!));
          if (bond < 0) return false;
          d = E.insertRing(d, size, false, { bond });
          // The ring's other atoms, from ga's side to gb's; the new atoms come in the order the ring tool walked.
          const inner = Array.from({ length: size - 2 }, (_, j) => r[(k - 1 - j + size) % size]);
          const fromA = d.bonds.some((b) => b.atoms.includes(to.get(ga)!) && b.atoms.includes(before));
          (fromA ? inner : inner.reverse()).forEach((x, j) => place(x, before + j));
        }
      }
      return true;
    };
    // Each chain atom's substituents at fixed places round the bond it was reached by, as chemists draw them: one at
    // 60° (a zigzag, turning the other way each step), two at ±60° (CO2Et, NO2), three straight on and at ±60° (CF3,
    // CCl3, tBu, SO2Me); more spread evenly. So nothing folds back onto the structure the group joins. The first atom
    // is reached by the stand-in bond. A ring atom's substituents point out of the ring (edit.ts addBond).
    const parentD = new Map<number, number>([[0, 1]]), turnOf = new Map<number, number>();
    const inRing = (v: number) => rings.some((r) => r.includes(v));
    const placeKids = (u: number): boolean => {
      const du = to.get(u)!, kids = nbrs[u].filter((v) => !to.has(v));
      if (!kids.length) return true;
      if (inRing(u) || !parentD.has(du)) {
        for (const v of kids) {
          if (to.has(v)) continue;
          d = E.addBond(d, du);
          parentD.set(d.atoms.length - 1, du);
          place(v, d.atoms.length - 1);
          if (!drawRings()) return false;
        }
        return true;
      }
      const p = d.atoms[parentD.get(du)!].location, q = d.atoms[du].location, base = Math.atan2(q[1] - p[1], q[0] - p[0]);
      // The largest branch goes straight on (a tolyl ring on SO2, not an O), the small ones to the sides.
      const size = (v: number) => { const seen = new Set([u, v]), todo = [v]; while (todo.length) for (const w of nbrs[todo.pop()!]) if (!seen.has(w)) { seen.add(w); todo.push(w); } return seen.size; };
      if (kids.length === 3) kids.sort((x, y) => size(y) - size(x));
      const k = kids.length, zig = -(turnOf.get(du) ?? 1);
      // One branch larger than the other two (CF2COOH, CMe2Et): it carries the chain on at 120° and the two small ones
      // sit 60° apart on the other side, 90° from each chain bond. Three alike (CF3, tBu): straight on and ±60°.
      const vee = k === 3 && size(kids[0]) > size(kids[1]);
      // An sp atom (a triple bond and a single, or two doubles: CN, C#CH, N=C=O) is straight.
      const order = (v: number) => m.bonds.find((b) => b.atoms.includes(u) && b.atoms.includes(v))?.type ?? 1;
      const linear = k === 1 && nbrs[u].length + (u === 0 ? 1 : 0) === 2 && nbrs[u].reduce((s, v) => s + order(v), u === 0 ? 1 : 0) === 4;
      const angles = linear ? [0] : k === 1 ? [60 * zig] : k === 2 ? [60, -60] : vee ? [60 * zig, -30 * zig, -90 * zig] : k === 3 ? [0, 60, -60] : kids.map((_, j) => -150 + (300 * j) / Math.max(1, k - 1));
      for (let j = 0; j < k; j++) {
        const v = kids[j];
        if (to.has(v)) continue;
        const t = base + (angles[j] * Math.PI) / 180, dv = d.atoms.length;
        d = { ...d, atoms: [...d.atoms, { label: "C", location: [q[0] + Math.cos(t), q[1] + Math.sin(t), 0] }], bonds: [...d.bonds, { type: 1, atoms: [du, dv] }] };
        parentD.set(dv, du);
        // A chain zigzags (each turn the other way), and so do two branches (CO2Et); three branches (C(OMe)3) all turn the
        // same way, like a pinwheel, so their next atoms never cross.
        turnOf.set(dv, k >= 3 && !vee ? -1 : Math.sign(angles[j]) || zig);
        place(v, dv);
        if (!drawRings()) return false;
      }
      return true;
    };
    let ok = drawRings();
    while (ok && queue.length) ok = placeKids(queue.shift()!);
    if (ok && to.size === n && d.atoms.length === n + 1) return E.normaliseMolecule({ ...m, atoms: m.atoms.map((a, k) => ({ ...a, location: d.atoms[to.get(k)!].location })) });
  }
  const at: P[] = new Array(n), dirOf: number[] = new Array(n), seen = new Set<number>([0]), queue = [0];
  at[0] = [0, 0]; dirOf[0] = 0;
  while (queue.length) {
    const i = queue.shift()!, kids = nbrs[i].filter((j) => !seen.has(j));
    kids.forEach((j, k) => {
      const spread = kids.length === 1 ? (i % 2 ? 60 : -60) : -60 + (120 * k) / Math.max(1, kids.length - 1);
      const a = dirOf[i] + (spread * Math.PI) / 180;
      at[j] = [at[i][0] + Math.cos(a), at[i][1] + Math.sin(a)];
      dirOf[j] = a;
      seen.add(j);
      queue.push(j);
    });
  }
  const out = n > 1 ? clean2d(at, m.bonds.map((b) => ({ atoms: b.atoms, order: Math.min(b.type, 3) })), 100) : at;
  return E.normaliseMolecule({ ...m, atoms: m.atoms.map((a, k) => ({ ...a, location: [out[k][0], out[k][1], 0] })) });
}

// The direction from a label group's first atom to the structure it joins, as its layout assumes (the stand-in bond).
export const JOIN: P = [-1, 0];
// A label's group, its attachment atom first, or undefined when the label cannot be read.
// Labels a plain left-to-right reading takes apart wrongly (SOMe as S–O–Me, PO(OEt)2 as a chain): as chemists mean them.
const OXO_LABELS: Record<string, string> = {
  SOMe: "S(=O)C", SOEt: "S(=O)CC", SOPh: "S(=O)c1ccccc1", SOTol: "S(=O)c1ccc(C)cc1",
  "PO(OEt)2": "P(=O)(OCC)OCC", "PO(OMe)2": "P(=O)(OC)OC", "P(O)(OEt)2": "P(=O)(OCC)OCC", "P(O)(OMe)2": "P(=O)(OC)OC", POPh2: "P(=O)(c1ccccc1)c1ccccc1",
  CONH2: "C(=O)N", CONHMe: "C(=O)NC", CONMe2: "C(=O)N(C)C", CONEt2: "C(=O)N(CC)CC", COCl: "C(=O)Cl", COBr: "C(=O)Br", COF: "C(=O)F",
  // Orthoesters and acetals as they are written: COMe3 is C(OMe)3, not an O with three methyls.
  Bpin: "B1OC(C)(C)C(C)(C)O1", "B(OH)2": "B(O)O", BOH2: "B(O)O", "B(OMe)2": "B(OC)OC",
  COMe3: "C(OC)(OC)OC", COEt3: "C(OCC)(OCC)OCC", "CH(OMe)2": "C(OC)OC", "CH(OEt)2": "C(OCC)OCC", CHOMe2: "C(OC)OC", CHOEt2: "C(OCC)OCC",
};
// The most bonds an atom of a label group may have (with a positive charge one more for N, O, S, P): a label that
// would need more (an O with three methyls, a carbon with five bonds) is not read, so it is refused, not stored.
const MOST_BONDS: Record<string, number> = { H: 1, F: 1, Cl: 1, Br: 1, I: 1, O: 2, S: 6, Se: 6, N: 3, P: 5, B: 3, C: 4, Si: 4, Ge: 4, Sn: 4 };
function overValent(m: Molecule): boolean {
  return m.atoms.some((a, i) => {
    const most = MOST_BONDS[a.label];
    if (most === undefined) return false;
    const used = m.bonds.reduce((n, b) => n + (b.atoms.includes(i) ? (b.type === 2 ? 2 : b.type === 3 ? 3 : 1) : 0), 0) + (i === 0 ? 1 : 0); // atom 0 also has the bond it joins by
    // A cation of N, O, S or P, and a borate or aluminate anion (BF3-: [B-] with four bonds), take a bond more.
    const extra = a.charge && a.charge > 0 && "NOSP".includes(a.label) ? a.charge : a.charge && a.charge < 0 && (a.label === "B" || a.label === "Al") ? -a.charge : 0;
    return used > most + extra;
  });
}
// An O that hangs only from S, Se or P in a written label is a double-bonded oxygen (SO2Me is a sulfone, not
// S(OH)2Me): S and Se take up to two, P one. An O with a charge, or bonded on, stays as it is.
function oxoBonds(m: Molecule): Molecule {
  const bonds = m.bonds.map((b) => ({ ...b }));
  const degree = (i: number) => bonds.filter((b) => b.atoms.includes(i)).length;
  m.atoms.forEach((a, i) => {
    const most = a.label === "S" || a.label === "Se" ? 2 : a.label === "P" ? 1 : 0;
    if (!most || a.charge) return;
    let doubles = bonds.filter((b) => b.atoms.includes(i) && b.type === 2).length;
    for (const b of bonds) {
      if (doubles >= most || b.type !== 1 || !b.atoms.includes(i)) continue;
      const o = b.atoms[0] === i ? b.atoms[1] : b.atoms[0];
      if (o !== 0 && m.atoms[o].label === "O" && !m.atoms[o].charge && degree(o) === 1) { b.type = 2; doubles++; } // atom 0 joins the structure
    }
  });
  return { ...m, bonds };
}
const groupCache = new Map<string, Molecule | undefined>();
export function labelGroup(text: string): Molecule | undefined {
  if (!groupCache.has(text)) {
    const s = OXO_LABELS[text] ?? getLabelSmiles(text), g = s ? smilesMol(s) : undefined, ok = g && oxoBonds(g);
    groupCache.set(text, ok && !overValent(ok) ? ok : undefined);
  }
  return groupCache.get(text);
}

// Every label drawn out as atoms, for a molfile. Each one is listed as a residue (a superatom S-group: its atoms, its
// label, its attachment atom), so a program that reads S-groups shows it as the label again. A label that is not
// chemistry, or that cannot be read, stays one atom with its text as an alias.
export type Residue = { label: string; atoms: number[]; attach: number };
export function expandResidues(m: Molecule): { mol: Molecule; residues: Residue[] } {
  const residues: Residue[] = [];
  let out = m;
  // Chelating ligands drawn as an arc between their donors (E.createBridge) first: all their atoms back, listed as a
  // superatom with both donors bonded to the metal; a ligand without a label is written as its donors, P^N.
  for (let k = out.bonds.findIndex((b) => b.inner); k >= 0; k = out.bonds.findIndex((b) => b.inner)) {
    const b = out.bonds[k], inner = b.inner!, base = out.atoms.length;
    out = E.expandBridge(out, k);
    if (inner.atoms.length > 2 || inner.bonds.length) residues.push({ label: b.text || E.bridgeLabel(inner), atoms: [b.atoms[0], b.atoms[1], ...Array.from({ length: inner.atoms.length - 2 }, (_, n) => base + n)], attach: b.atoms[0] });
  }
  m = out;
  m.atoms.forEach((a, i) => {
    if (!a.text) return;
    const frag = a.inner ?? labelGroup(a.text);
    if (!frag || frag.atoms.length < 2) return;
    const base = out.atoms.length;
    out = a.inner ? E.expandGroup(out, i, frag, E.LAID) : E.expandGroup(out, i, frag, JOIN);
    residues.push({ label: a.text, atoms: [i, ...Array.from({ length: frag.atoms.length - 1 }, (_, k) => base + k)], attach: i });
  });
  return { mol: out, residues };
}

// Clean Up Structure: each structure's geometry made regular (bond lengths, angles, rings) by the
// editor's layout (core/layout.ts), kept centred where it was, then turned flat and wide with ring bonds upright (E.getCleanUpRotation).
export function cleanUp(mol: Molecule, ids?: Set<number>): Molecule {
  const atoms = mol.atoms.map((a) => ({ ...a }));
  const frags = E.getMolecules(mol, false).filter((f) => f.length > 1 && f.length <= 500 && (!ids?.size || f.some((i) => ids.has(i))) && !f.some((i) => mol.atoms[i].centre || mol.atoms[i].location[2]));
  for (const frag of frags) {
    const local = new Map(frag.map((i, k) => [i, k]));
    const bonds = mol.bonds.filter((b) => local.has(b.atoms[0]) && local.has(b.atoms[1]));
    const out = clean2d(frag.map((i) => mol.atoms[i].location), bonds.map((b) => ({ atoms: [local.get(b.atoms[0])!, local.get(b.atoms[1])!] as [number, number], order: b.type === HBOND || b.type === QUADRUPLE ? 1 : Math.min(b.type, 3) })), 100);
    const lengths = bonds.map((b) => { const [p, q] = [out[local.get(b.atoms[0])!], out[local.get(b.atoms[1])!]]; return Math.hypot(q[0] - p[0], q[1] - p[1]); }).sort((a, b) => a - b);
    const k = 1 / (lengths[Math.floor(lengths.length / 2)] || 1);
    const mid = (pts: readonly (readonly number[])[]) => [0, 1].map((d) => pts.reduce((s, p) => s + p[d], 0) / pts.length);
    const [ox, oy] = mid(frag.map((i) => mol.atoms[i].location)), [nx, ny] = mid(out);
    frag.forEach((i, n) => { atoms[i] = { ...atoms[i], location: [ox + (out[n][0] - nx) * k, oy + (out[n][1] - ny) * k, 0] }; });
    // Flat and wide, ring bonds upright, on the 30° grid (as the group's build did it); not one left as drawn, two atoms on one point.
    const stacked = out.some((p, n) => out.some((q, r) => r > n && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9));
    const anchor = bonds.find((b) => b.layoutAnchor);
    // A π ligand bonded to a metal through an η point (an allyl, a benzyl, a Cp) is not turned flat and wide on its own:
    // the metal and the point stay where they are, so the ligand keeps the turn it was drawn with (its tidied shape laid
    // onto its old one as well as a turn can), and its η side still faces the metal.
    const onMetal = mol.atoms.some((a) => a.centre && !a.centre.variable && a.centre.atoms.some((i) => local.has(i)));
    let turn = stacked ? 0 : onMetal ? fitTurn(frag.map((i) => mol.atoms[i].location), frag.map((i) => atoms[i].location)) : E.getCleanUpRotation({ ...mol, atoms }, frag);
    if (anchor && !stacked && !onMetal) {
      const [i, j] = anchor.atoms, p = mol.atoms[i].location, q = mol.atoms[j].location;
      const a = atoms[i].location, b = atoms[j].location;
      // Snap the chosen direction to the 30° grid, then keep it on every subsequent cleanup.
      // flatTurn independently chooses up/down for each molecule and would undo the reaction layout.
      const wanted = Math.round(Math.atan2(q[1] - p[1], q[0] - p[0]) / (Math.PI / 6)) * Math.PI / 6;
      turn = (wanted - Math.atan2(b[1] - a[1], b[0] - a[0])) * 180 / Math.PI;
    }
    if (turn) {
      const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
      frag.forEach((i) => { const [x, y] = atoms[i].location; atoms[i] = { ...atoms[i], location: [ox + (x - ox) * c - (y - oy) * s, oy + (x - ox) * s + (y - oy) * c, 0] }; });
    }
  }
  return { ...mol, atoms };
}

// The turn (degrees) that lays points `now` best onto `was` about their middles (least squares, no mirroring).
function fitTurn(was: readonly (readonly number[])[], now: readonly (readonly number[])[]): number {
  const mid = (pts: readonly (readonly number[])[]) => [0, 1].map((d) => pts.reduce((t, p) => t + p[d], 0) / pts.length);
  const [ax, ay] = mid(was), [bx, by] = mid(now);
  let sin = 0, cos = 0;
  was.forEach((p, k) => { const x = p[0] - ax, y = p[1] - ay, u = now[k][0] - bx, v = now[k][1] - by; cos += u * x + v * y; sin += u * y - v * x; });
  return (Math.atan2(sin, cos) * 180) / Math.PI;
}

// Explicit hydrogens taken off, as a chemist draws (PubChem's molfiles list every H): each plain H on a heavy atom by a
// single bond. An H with a wedge, an isotope (D, T), a charge or a radical stays, and so does one not on a heavy atom.
export function withoutHydrogens(m: Molecule): Molecule {
  const drop = new Set(m.atoms.flatMap((a, i) => {
    if (a.label !== "H" || a.text || a.isotope || a.charge || a.radical) return [];
    const bs = m.bonds.filter((b) => b.atoms.includes(i));
    if (bs.length !== 1 || bs[0].type !== 1 || bs[0].stereo) return [];
    const other = m.atoms[bs[0].atoms[0] === i ? bs[0].atoms[1] : bs[0].atoms[0]];
    return other.label === "H" ? [] : [i];
  }));
  return drop.size ? E.removeAtoms(m, drop) : m;
}
