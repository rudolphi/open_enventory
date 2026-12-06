// Editing operations on a drawing. Each takes a Mol and returns a new one (the old one is left alone, so undo is a
// list of Mols). Coordinates are in bond lengths, y up.
import { add, AROMATIC, at, cross, dist, dot, HBOND, len, mul, getBondOrder, pos, QUADRUPLE, rot, sub, unit, type Arrow, type Atom, type Bond, type Caption, type Molecule, type P, type Shape } from "./model.ts";
import { findRingBonds } from "./rings.ts";
import { isElementSymbol, getLabelSmiles } from "./labels.ts";

export type BondType = Pick<Bond, "type" | "stereo" | "display">;
const SINGLE: BondType = { type: 1 };
const RAD = Math.PI / 180;

// ---- Looking at a drawing ----

// Each atom's neighbours (by bonds), in one pass.
export function getNeighbourLists(m: Molecule): number[][] {
  const out: number[][] = m.atoms.map(() => []);
  for (const b of m.bonds) { const [i, j] = b.atoms; if (out[i] && out[j]) { out[i].push(j); out[j].push(i); } }
  return out;
}
export const getNeighbours = (m: Molecule, i: number) => m.bonds.flatMap((b) => (b.atoms[0] === i ? [b.atoms[1]] : b.atoms[1] === i ? [b.atoms[0]] : []));
const bondBetween = (m: Molecule, i: number, j: number) => m.bonds.findIndex((b) => (b.atoms[0] === i && b.atoms[1] === j) || (b.atoms[0] === j && b.atoms[1] === i));
const isPlainCarbon = (a: Atom) => a.label === "C" && !a.text && !a.charge && !a.isotope && !a.radical && !a.shown && !a.centre;

// The atom nearest p within r (hidden hydrogens are not hit).
export function getAtomAt(m: Molecule, p: P, r = 0.3): number | undefined {
  let best: number | undefined, bd = r;
  m.atoms.forEach((a, i) => { if (a.hidden) return; const d = Math.hypot(a.location[0] - p[0], a.location[1] - p[1]); if (d <= bd) { bd = d; best = i; } });
  return best;
}
// Distance from p to the segment a–b.
export function getSegmentDistance(p: P, a: P, b: P): number {
  const d = sub(b, a), l2 = dot(d, d) || 1, t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
  return dist(p, add(a, mul(d, t)));
}
// The bond nearest p within r; of bonds about as near, the later one (drawn in front).
export function getBondAt(m: Molecule, p: P, r = 0.2): number | undefined {
  let best: number | undefined, bd = r;
  m.bonds.forEach((b, k) => {
    if (m.atoms[b.atoms[0]]?.hidden || m.atoms[b.atoms[1]]?.hidden) return;
    const d = getSegmentDistance(p, pos(m, b.atoms[0]), pos(m, b.atoms[1]));
    if (d <= bd + 1e-6) { bd = d; best = k; }
  });
  return best;
}

// The box round the atoms [left, bottom, right, top], or undefined for none.
export function getAtomBox(m: Molecule): [number, number, number, number] | undefined {
  if (!m.atoms.length) return undefined;
  const xs = m.atoms.map((a) => a.location[0]), ys = m.atoms.map((a) => a.location[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
// The box round everything: atoms, arrows and brackets by their ends, text by its anchor.
export function getDrawingBox(m: Molecule): [number, number, number, number] | undefined {
  const pts: P[] = [...m.atoms.map((a): P => [a.location[0], a.location[1]]), ...(m.arrows ?? []).flatMap((a) => [a.from, a.to]),
    ...(m.shapes ?? []).flatMap((s) => [s.from, s.to]), ...(m.captions ?? []).map((c): P => [c.x, c.y])];
  if (!pts.length) return undefined;
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Connected structures, each a sorted list of atoms. A π ligand's centre point joins the atoms it stands for (a
// ferrocene is one structure), unless attached is false.
export function getMolecules(m: Molecule, attached = true): number[][] {
  const parent = m.atoms.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const join = (i: number, j: number) => { if (m.atoms[i] && m.atoms[j]) parent[find(i)] = find(j); };
  for (const b of m.bonds) join(b.atoms[0], b.atoms[1]);
  if (attached) m.atoms.forEach((a, i) => a.centre?.atoms.forEach((j) => join(i, j)));
  const groups = new Map<number, number[]>();
  m.atoms.forEach((_, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), i]); });
  return [...groups.values()].sort((a, b) => a[0] - b[0]);
}

// Which bonds lie in a ring.
export const getRingBonds = (m: Molecule) => findRingBonds(m.atoms.length, m.bonds.map((b) => b.atoms));
export const isRingBond = (m: Molecule, k: number) => getRingBonds(m)[k];

// ---- Directions for new bonds ----

// The way a new bond from atom i goes: 30° up on a lone atom; off a chain end the zig-zag (away from the bond before,
// level where it can be), straight on after a triple bond or between two double bonds; between two bonds away from
// both; otherwise into the widest gap.
export function getNewBondDirection(m: Molecule, i: number): P {
  const ns = getNeighbours(m, i).filter((j) => m.atoms[j] && !m.atoms[j].hidden);
  const here = pos(m, i), dirs = ns.map((j) => unit(sub(pos(m, j), here)));
  if (!dirs.length) return [Math.cos(30 * RAD), Math.sin(30 * RAD)];
  if (dirs.length === 1) {
    const j = ns[0], back = dirs[0], on: P = mul(back, -1), k = bondBetween(m, i, j), type = m.bonds[k]?.type ?? 1;
    if (type === 3 || type === QUADRUPLE) return on; // sp: straight on
    // The chain's bond before (j's other bond) sets the zig-zag: the new bond runs parallel to it.
    const before = getNeighbours(m, j).filter((x) => x !== i && m.atoms[x] && !m.atoms[x].hidden);
    if (before.length === 1) {
      const prev = unit(sub(pos(m, j), pos(m, before[0])));
      if (Math.abs(cross(prev, on)) > 0.2) return prev;
    }
    const a = rot(on, 60 * RAD), b = rot(on, -60 * RAD);
    // The one nearer level, and of two as level the one going right.
    if (Math.abs(Math.abs(a[1]) - Math.abs(b[1])) > 1e-6) return Math.abs(a[1]) < Math.abs(b[1]) ? a : b;
    return a[0] >= b[0] ? a : b;
  }
  if (dirs.length === 2) {
    const s = add(dirs[0], dirs[1]);
    if (len(s) < 1e-3) { const perp: P = [-dirs[0][1], dirs[0][0]]; return perp[1] >= 0 ? perp : mul(perp, -1); }
    return unit(mul(s, -1));
  }
  // The widest gap between neighbouring bonds, round the atom.
  const angles = dirs.map((d) => Math.atan2(d[1], d[0])).sort((x, y) => x - y);
  let best = 0, gap = -1;
  angles.forEach((a, k) => { const next = k + 1 < angles.length ? angles[k + 1] : angles[0] + 2 * Math.PI; if (next - a > gap) { gap = next - a; best = a + (next - a) / 2; } });
  return [Math.cos(best), Math.sin(best)];
}

// ---- Atoms and bonds ----

const withAtom = (m: Molecule, i: number, change: Partial<Atom>, drop: (keyof Atom)[] = []): Molecule => ({
  ...m,
  atoms: m.atoms.map((a, k) => { if (k !== i) return a; const out = { ...a, ...change } as Atom; for (const d of drop) delete out[d]; return out; }),
});
const withBond = (m: Molecule, k: number, b: Bond): Molecule => ({ ...m, bonds: m.bonds.map((x, n) => (n === k ? b : x)) });
const cleanBond = (atoms: [number, number], spec: BondType, keep: Partial<Bond> = {}): Bond => {
  const b: Bond = { atoms, type: spec.type };
  if (spec.stereo) b.stereo = spec.stereo;
  if (spec.display) b.display = spec.display;
  if (keep.position && spec.type === 2) b.position = keep.position;
  if (keep.colour) b.colour = keep.colour;
  return b;
};

// A new carbon at p (or the atom already there).
function atomAtOrNew(m: Molecule, p: P): { mol: Molecule; i: number } {
  const there = getAtomAt(m, p, 0.25);
  if (there !== undefined) return { mol: m, i: there };
  return { mol: { ...m, atoms: [...m.atoms, { label: "C", location: at(p) }] }, i: m.atoms.length };
}
// A bond from atom i (or a new atom at a point) to q, joining an atom already at q. A wedge's narrow end is at its start.
export function addBondTo(m: Molecule, from: number | P, q: P, spec: BondType = SINGLE): Molecule {
  let i: number;
  if (typeof from === "number") i = from;
  else ({ mol: m, i } = atomAtOrNew(m, from));
  const r = atomAtOrNew(m, q);
  m = r.mol;
  if (r.i === i || bondBetween(m, i, r.i) >= 0) return m;
  return { ...m, bonds: [...m.bonds, cleanBond([i, r.i], spec)] };
}
// A click with a bond tool: from an atom in the next direction, or from empty space at 30°.
export function addBond(m: Molecule, from: number | P, spec: BondType = SINGLE): Molecule {
  if (typeof from !== "number") return addBondTo(m, from, add(from, [Math.cos(30 * RAD), Math.sin(30 * RAD)]), spec);
  return addBondTo(m, from, add(pos(m, from), getNewBondDirection(m, from)), spec);
}

// A zig-zag chain from atom i (or a point) dragged towards q: one bond for each 0.866 bond lengths of the drag, each at
// ±30° to the drag so every angle is 120°. The first bond goes to `side` of the drag (1 left, -1 right) from a point or
// a lone atom; from an atom with bonds, to the side nearer the way a new bond would go.
export function getChainPoints(m: Molecule, from: number | P, q: P, side = 1): P[] {
  const start = typeof from === "number" ? pos(m, from) : from, axis = sub(q, start), l = len(axis);
  const n = Math.floor(l / 0.866 + 0.25);
  if (n < 1) return [];
  const u = unit(axis);
  let s = side >= 0 ? 1 : -1;
  if (typeof from === "number" && getNeighbours(m, from).length) {
    const want = getNewBondDirection(m, from), left = rot(u, 30 * RAD), right = rot(u, -30 * RAD);
    s = dot(left, want) >= dot(right, want) ? 1 : -1;
  }
  const out: P[] = [];
  let p = start;
  for (let k = 0; k < n; k++) { p = add(p, rot(u, (k % 2 === 0 ? s : -s) * 30 * RAD)); out.push(p); }
  return out;
}
// Bonds from atom i (or a point) through each point in turn. Returns the drawing and the last atom.
export function addChainThrough(m: Molecule, from: number | P, points: P[]): { mol: Molecule; last: number } {
  let i: number;
  if (typeof from === "number") i = from;
  else ({ mol: m, i } = atomAtOrNew(m, from));
  for (const q of points) {
    const r = atomAtOrNew(m, q);
    m = r.mol;
    if (r.i !== i && bondBetween(m, i, r.i) < 0) m = { ...m, bonds: [...m.bonds, { atoms: [i, r.i], type: 1 }] };
    i = r.i;
  }
  return { mol: m, last: i };
}
export function drawChain(m: Molecule, from: number | P, q: P, side = 1): { mol: Molecule; bonds: number; last: number } {
  const pts = getChainPoints(m, from, q, side), r = addChainThrough(m, from, pts);
  return { ...r, bonds: pts.length };
}
// The Chain tool's click: n new atoms from atom i (or n atoms from a point), each bond going the way the bond tool
// would, so it zig-zags. Returns the drawing and the last atom.
export function addChainAtoms(m: Molecule, from: number | P, n: number): { mol: Molecule; last: number } {
  let i: number;
  let count = n;
  if (typeof from === "number") i = from;
  else { ({ mol: m, i } = atomAtOrNew(m, from)); count = n - 1; }
  for (let k = 0; k < count; k++) {
    const before = m.atoms.length;
    m = addBondTo(m, i, add(pos(m, i), getNewBondDirection(m, i)));
    i = m.atoms.length > before ? m.atoms.length - 1 : (getAtomAt(m, add(pos(m, i), getNewBondDirection(m, i)), 0.25) ?? i);
  }
  return { mol: m, last: i };
}

// What an atom reads as: an element (the label alone) or a written label attached through its own first atom.
export const setAtomElement = (m: Molecule, i: number, label: string) => withAtom(m, i, { label }, ["text", "shown", "inner"]);
export function setAtomLabel(m: Molecule, i: number, text: string): Molecule {
  const t = text.trim();
  if (!t) return setAtomElement(m, i, "C");
  if (isElementSymbol(t)) return setAtomElement(m, i, t);
  const s = getLabelSmiles(t), first = s ? /^\[?([A-Z][a-z]?)/.exec(s.replace(/^[cnops]/, (c) => c.toUpperCase()))?.[1] : undefined;
  return withAtom(m, i, { label: first && isElementSymbol(first) ? first : "C", text: t }, ["shown", "inner"]);
}
export const changeCharge = (m: Molecule, i: number, d: number) => {
  const c = (m.atoms[i].charge ?? 0) + d;
  return c ? withAtom(m, i, { charge: c }) : withAtom(m, i, {}, ["charge"]);
};

// The most bonds an atom may have, for raising a bond's order: its usual valence with its charge and unpaired electrons.
// Undefined for an atom not listed (a metal): no limit.
function room(a: Atom): number | undefined {
  if (a.text) return 1; // a written label joins by a single bond
  const c = a.charge ?? 0, r = a.radical === 1 ? 1 : a.radical ? 2 : 0;
  const base: Record<string, number> = { H: 1, B: 3 - c, Al: 3 - c, C: 4 - Math.abs(c), Si: 4 - Math.abs(c), Ge: 4 - Math.abs(c), N: 3 + c, P: 5 + c, As: 5 + c,
    O: 2 + c, S: 6 + c, Se: 6 + c, Te: 6 + c, F: 1 + c, Cl: 1 + c, Br: 1 + c, I: 1 + c };
  return a.label in base ? base[a.label] - r : undefined;
}
const usedBy = (m: Molecule, i: number, not = -1) => m.bonds.reduce((s, b, k) => s + (k !== not && b.atoms.includes(i) ? getBondOrder(b.type) : 0), 0);

// The single bond tool on a plain bond: its order goes up as far as both atoms allow, then back to single. Undefined
// for any other bond (wedged, dashed, aromatic, a query or η bond), which keeps setBond's rule.
export function cycleBondOrder(m: Molecule, k: number): Molecule | undefined {
  const b = m.bonds[k];
  if (!b || b.stereo || b.display || b.query || b.type < 1 || b.type > 3 || b.atoms.some((i) => m.atoms[i]?.centre)) return undefined;
  const fits = (o: number) => b.atoms.every((i) => { const r = room(m.atoms[i]); return r === undefined || usedBy(m, i, k) + o <= r; });
  const next = b.type < 3 && fits(b.type + 1) ? b.type + 1 : 1;
  if (next === b.type) return m;
  return withBond(m, k, cleanBond(b.atoms, { type: next }, b));
}

// Delete over a bond of more lines: one line fewer (triple to double, double to single; aromatic to single).
// Undefined for a single or hydrogen bond, which Delete takes away.
export function lowerBondOrder(m: Molecule, k: number): Molecule | undefined {
  const b = m.bonds[k];
  if (!b || b.type === 1 || b.type === HBOND) return undefined;
  const type = b.type === QUADRUPLE ? 3 : b.type === 3 ? 2 : 1;
  return withBond(m, k, cleanBond(b.atoms, { type }, b));
}

const wedgeSpec = (s: BondType) => !!s.stereo || s.display === "dative";
// Bond k given a wedge style: its narrow end on the atom with more bonds; of two alike, the wide end on the atom nearer
// the point clicked (or, with no point, as the bond runs).
function pointed(m: Molecule, k: number, spec: BondType, at?: P): Molecule {
  const b = m.bonds[k];
  let [i, j] = b.atoms;
  const di = getNeighbours(m, i).length, dj = getNeighbours(m, j).length;
  if (dj > di) [i, j] = [j, i];
  else if (di === dj && at && dist(at, pos(m, i)) < dist(at, pos(m, j))) [i, j] = [j, i];
  return withBond(m, k, cleanBond([i, j], spec, b));
}
// A bond key (1, 2, 3, w, h) on bond k: sets its style; a wedge key on a bond that is that wedge already turns it round.
export function setBondByKey(m: Molecule, k: number, spec: BondType, at?: P): Molecule {
  const b = m.bonds[k];
  if (wedgeSpec(spec)) {
    if (b.type === 1 && b.stereo === spec.stereo && b.display === spec.display) return withBond(m, k, { ...b, atoms: [b.atoms[1], b.atoms[0]] });
    return pointed(m, k, spec, at);
  }
  return withBond(m, k, cleanBond(b.atoms, spec, b));
}
// The second line of a double bond goes round: automatic, centred, left, right.
const SIDES: (Bond["position"] | undefined)[] = [undefined, "centre", "left", "right"];
const nextPosition = (b: Bond) => SIDES[(SIDES.indexOf(b.position) + 1) % SIDES.length];
// A click with a bond tool on bond k (at a point):
// - the double or triple tool sets that order; on a plain double bond the double tool moves its second line instead;
// - the plain single tool makes a plain single bond double, a styled single bond plain, moves a double bond's second
//   line, and makes a triple bond single;
// - a wedge tool points the bond as `pointed` says, or turns a wedge of its own kind round;
// - the wavy tool makes a single bond wavy and a double bond crossed (stereo unknown).
export function setBond(m: Molecule, k: number, spec: BondType, at: P): Molecule {
  const b = m.bonds[k];
  if (spec.type === 2 || spec.type === 3) {
    if (b.type === spec.type && !b.display && !b.stereo) return spec.type === 2 ? withBond(m, k, { ...b, position: nextPosition(b) }) : m;
    return withBond(m, k, cleanBond(b.atoms, { type: spec.type }, b));
  }
  if (wedgeSpec(spec)) return b.type === 1 ? setBondByKey(m, k, spec, at) : m;
  if (spec.display === "wavy") return withBond(m, k, b.type === 2 ? { ...cleanBond(b.atoms, { type: 2 }, b), display: "either" } : cleanBond(b.atoms, { type: 1, display: "wavy" }, b));
  if (b.type === 1) return withBond(m, k, cleanBond(b.atoms, { type: b.stereo || b.display || b.query ? 1 : 2 }, b));
  if (b.type === 2) return withBond(m, k, b.display ? cleanBond(b.atoms, { type: 2 }, b) : { ...b, position: nextPosition(b) });
  return withBond(m, k, cleanBond(b.atoms, { type: 1 }, b));
}
// A bond dragged over an existing one (from one of its atoms to the other): its order goes up, single to double to
// triple and back to the tool's bond.
export function raiseBondOrder(m: Molecule, k: number, spec: BondType, from = m.bonds[k].atoms[0]): Molecule {
  const b = m.bonds[k], other = b.atoms[0] === from ? b.atoms[1] : b.atoms[0];
  if (b.type === 1 && !b.stereo && !b.display) return withBond(m, k, cleanBond(b.atoms, { type: 2 }, b));
  if (b.type === 2) return withBond(m, k, cleanBond(b.atoms, { type: 3 }, b));
  return withBond(m, k, cleanBond([from, other], spec, b));
}
// A bond dragged from atom i (or a point) to q: on to i's neighbour it is drawn over their bond; otherwise as addBondTo.
export function drawBond(m: Molecule, from: number | P, q: P, spec: BondType = SINGLE): Molecule {
  if (typeof from === "number") {
    const j = getAtomAt(m, q, 0.25), k = j === undefined ? -1 : bondBetween(m, from, j);
    if (k >= 0) return raiseBondOrder(m, k, spec, from);
  }
  return addBondTo(m, from, q, spec);
}

// ---- Removing ----

// Atoms (and their bonds) taken away; then the plain carbons this leaves with no bonds, the π centre points left with
// fewer than two atoms, and hidden hydrogens whose atom went. `before`: the bonds before the edit (a lone atom that had
// no bond then, such as a lone metal, stays).
function cutAtoms(m: Molecule, gone: Set<number>, before: Bond[] = m.bonds): Molecule {
  const had = new Set(before.flatMap((b) => b.atoms));
  for (let again = true; again;) {
    again = false;
    const left = m.bonds.filter((b) => !gone.has(b.atoms[0]) && !gone.has(b.atoms[1])), bonded = new Set(left.flatMap((b) => b.atoms));
    m.atoms.forEach((a, i) => {
      if (gone.has(i)) return;
      const centreGone = a.centre && a.centre.atoms.filter((j) => !gone.has(j)).length < 2;
      const lonely = !bonded.has(i) && had.has(i) && (isPlainCarbon(a) || a.hidden);
      const centreAlone = a.centre && !bonded.has(i);
      if (centreGone || lonely || centreAlone) { gone.add(i); again = true; }
    });
  }
  if (!gone.size && m.bonds === before) return m;
  const map = new Map<number, number>();
  m.atoms.forEach((_, i) => { if (!gone.has(i)) map.set(i, map.size); });
  const atoms = m.atoms.flatMap((a, i) => {
    if (gone.has(i)) return [];
    if (!a.centre) return [a];
    return [{ ...a, centre: { ...a.centre, atoms: a.centre.atoms.filter((j) => map.has(j)).map((j) => map.get(j)!) } }];
  });
  const bonds = m.bonds.filter((b) => map.has(b.atoms[0]) && map.has(b.atoms[1])).map((b) => ({ ...b, atoms: [map.get(b.atoms[0])!, map.get(b.atoms[1])!] as [number, number] }));
  return { ...m, atoms, bonds };
}
export const removeAtoms = (m: Molecule, ids: Set<number>) => cutAtoms(m, new Set(ids));
export const removeAtom = (m: Molecule, i: number) => cutAtoms(m, new Set([i]));
export const removeBond = (m: Molecule, k: number) => cutAtoms({ ...m, bonds: m.bonds.filter((_, n) => n !== k) }, new Set(), m.bonds);

// ---- Rings and templates ----

// A regular polygon of n points with the edge a→b, lying to the left of it.
function polygonOn(a: P, b: P, n: number): P[] {
  const pts: P[] = [a, b], turn = (2 * Math.PI) / n;
  let dir = sub(b, a);
  for (let k = 2; k < n; k++) { dir = rot(dir, turn); pts.push(add(pts[k - 1], dir)); }
  return pts;
}
// Puts ring points into the drawing: each point joins an atom already there (within a quarter bond) or is a new carbon;
// then the ring's bonds, with Kekulé double bonds for benzene (the first bond double, none on an atom that has one).
function placeRing(m: Molecule, pts: P[], aromatic: boolean, fixed: (number | undefined)[] = []): Molecule {
  const ids: number[] = [];
  pts.forEach((p, k) => {
    const given = fixed[k];
    if (given !== undefined) { ids.push(given); return; }
    const r = atomAtOrNew(m, p);
    m = r.mol;
    ids.push(r.i);
  });
  const hasDouble = (i: number) => m.bonds.some((b) => b.atoms.includes(i) && (b.type === 2 || b.type === 3));
  ids.forEach((i, k) => {
    const j = ids[(k + 1) % ids.length];
    if (i === j || bondBetween(m, i, j) >= 0) return;
    const double = aromatic && !hasDouble(i) && !hasDouble(j);
    m = { ...m, bonds: [...m.bonds, { atoms: [i, j], type: double ? 2 : 1 }] };
  });
  return m;
}
// The side of bond u→v with fewer atoms bonded to its ends: 1 left, -1 right.
function openSide(m: Molecule, u: number, v: number): number {
  const a = pos(m, u), d = sub(pos(m, v), a);
  let left = 0, right = 0;
  for (const i of [u, v]) for (const j of getNeighbours(m, i)) {
    if (j === u || j === v) continue;
    const c = cross(d, sub(pos(m, j), a));
    if (c > 1e-6) left++; else if (c < -1e-6) right++;
  }
  return left > right ? -1 : 1;
}
// A ring of n atoms:
// - along [a, b]: its first bond from a (or target.atom) to b, the ring to the left of it (a ring dragged out);
// - on a bond: fused on the side with fewer neighbours, its bonds as long as that one;
// - on an atom: sharing it, pointing the way a new bond would go (along a chain end's bond, so the bonds there meet at
//   120°); with onNewBond, on a new bond from it;
// - on empty space: centred on the point, a corner at the top.
export function insertRing(m: Molecule, n: number, aromatic: boolean, target: { bond?: number; atom?: number; point?: P; along?: [P, P] }, o: { onNewBond?: boolean } = {}): Molecule {
  if (target.along) {
    const [a, b] = target.along;
    if (dist(a, b) < 1e-6) return m;
    return placeRing(m, polygonOn(a, b, n), aromatic, target.atom !== undefined ? [target.atom] : []);
  }
  if (target.bond !== undefined) {
    const bd = m.bonds[target.bond];
    if (!bd) return m;
    let [u, v] = bd.atoms;
    if (openSide(m, u, v) < 0) [u, v] = [v, u];
    return placeRing(m, polygonOn(pos(m, u), pos(m, v), n), aromatic, [u, v]);
  }
  if (target.atom !== undefined) {
    let i = target.atom;
    if (o.onNewBond) { const before = m.atoms.length; m = addBond(m, i); if (m.atoms.length > before) i = m.atoms.length - 1; }
    const ns = getNeighbours(m, i);
    const way = ns.length === 1 ? unit(sub(pos(m, i), pos(m, ns[0]))) : getNewBondDirection(m, i);
    const r = 1 / (2 * Math.sin(Math.PI / n)), c = add(pos(m, i), mul(way, r));
    const pts = Array.from({ length: n }, (_, k) => add(c, rot(mul(way, -r), (2 * Math.PI * k) / n)));
    return placeRing(m, pts, aromatic, [i]);
  }
  const p = target.point ?? [0, 0], r = 1 / (2 * Math.sin(Math.PI / n));
  const pts = Array.from({ length: n }, (_, k): P => add(p, rot([0, r], (2 * Math.PI * k) / n)));
  return placeRing(m, pts, aromatic);
}


// A template (bond length 1, its first atom the attachment point): on a point, centred there; on an atom, its first
// atom joined to it and turned to point away from the atom's bonds; on a bond, its first bond laid on it, on the open
// side. Template atoms that land on atoms already there join them; a double bond that would give an atom two is single.
export function attachTemplate(m: Molecule, t: Molecule, target: { bond?: number; atom?: number; point?: P }): Molecule {
  if (!t.atoms.length) return m;
  let f: (q: P) => P;
  const t0 = pos(t, 0), centre = (() => { const b = getAtomBox(t)!; return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] as P; })();
  const fixed = new Map<number, number>();
  if (target.bond !== undefined && t.bonds.length && m.bonds[target.bond]) {
    let [u, v] = m.bonds[target.bond].atoms;
    if (openSide(m, u, v) < 0) [u, v] = [v, u];
    const [ta, tb] = t.bonds[0].atoms, a = pos(t, ta), b = pos(t, tb), pu = pos(m, u), pv = pos(m, v);
    const k = dist(pu, pv) / (dist(a, b) || 1), turn = Math.atan2(pv[1] - pu[1], pv[0] - pu[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    // The template lies on the left of u→v (the open side); mirrored when its middle would be on the right.
    const mid = rot(sub(centre, a), turn), flip = cross(sub(pv, pu), mid) < 0;
    f = (q) => { let d = sub(q, a); if (flip) { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]); d = rot(d, -ang); d = [d[0], -d[1]]; d = rot(d, ang); } return add(pu, mul(rot(d, turn), k)); };
    fixed.set(ta, u); fixed.set(tb, v);
  } else if (target.atom !== undefined && m.atoms[target.atom]) {
    const i = target.atom, ns = getNeighbours(m, i);
    const way = ns.length === 1 ? unit(sub(pos(m, i), pos(m, ns[0]))) : getNewBondDirection(m, i);
    const own = unit(sub(centre, t0)), turn = len(sub(centre, t0)) < 1e-6 ? 0 : Math.atan2(way[1], way[0]) - Math.atan2(own[1], own[0]);
    f = (q) => add(pos(m, i), rot(sub(q, t0), turn));
    fixed.set(0, i);
  } else {
    const p = target.point ?? [0, 0];
    f = (q) => add(p, sub(q, centre));
  }
  const ids: number[] = [];
  let out = m;
  t.atoms.forEach((a, k) => {
    const q = f(pos(t, k)), given = fixed.get(k), there = given ?? getAtomAt(out, q, 0.25);
    if (there !== undefined) {
      ids.push(there);
      const old = out.atoms[there];
      if (isPlainCarbon(old) && !isPlainCarbon(a)) out = withAtom(out, there, { ...a, location: old.location });
      return;
    }
    ids.push(out.atoms.length);
    out = { ...out, atoms: [...out.atoms, { ...a, location: at(q, a.location[2] ?? 0) }] };
  });
  // π centre points keep their atoms, renumbered.
  out = { ...out, atoms: out.atoms.map((a, i) => (i >= m.atoms.length && a.centre ? { ...a, centre: { ...a.centre, atoms: a.centre.atoms.map((j) => ids[j]) } } : a)) };
  const doubles = (i: number) => out.bonds.filter((b) => b.atoms.includes(i) && b.type === 2).length;
  for (const b of t.bonds) {
    const [i, j] = [ids[b.atoms[0]], ids[b.atoms[1]]];
    if (i === j || bondBetween(out, i, j) >= 0) continue;
    const type = b.type === 2 && (doubles(i) || doubles(j)) ? 1 : b.type;
    out = { ...out, bonds: [...out.bonds, { ...b, atoms: [i, j], type }] };
  }
  // Its text and arrows come along, moved as its atoms are.
  const moved = { ...t, atoms: [], bonds: [], captions: t.captions?.map((c) => { const q = f([c.x, c.y]); return { ...c, x: q[0], y: q[1] }; }), arrows: t.arrows?.map((a) => ({ ...a, from: f(a.from), to: f(a.to) })), shapes: t.shapes?.map((s) => ({ ...s, from: f(s.from), to: f(s.to) })) };
  return insertMolecule(out, moved).mol;
}

// ---- Labels drawn out and taken in ----

// Expand Label: atom i becomes the group frag (bond length 1, its first atom the attachment point), turned so the
// direction `way` (from the group's first atom to the rest of the structure) points at i's neighbour. With no way,
// the group's first atom's own bonds point away from the neighbour.
// A group's own atoms (inner) as createGroup lays them: the bond to the rest leaves its first atom to the left. Drawn out
// with this, a group comes back at the angle it had (OMe bent, not straight on).
export const LAID: P = [-1, 0];
export function expandGroup(m: Molecule, i: number, frag: Molecule, way?: P): Molecule {
  if (!frag.atoms.length) return m;
  // The rest: along the group's own bond (createGroup's), not one moved onto it from another of its atoms (joins).
  const ownBond = m.bonds.find((b) => b.atoms.includes(i) && b.joins === undefined), rest = ownBond ? [ownBond.atoms[0] === i ? ownBond.atoms[1] : ownBond.atoms[0]] : [];
  const here = pos(m, i), ns = [...rest, ...getNeighbours(m, i).filter((j) => !rest.includes(j))], f0 = pos(frag, 0);
  let turn = 0;
  if (ns.length) {
    const toRest = unit(sub(pos(m, ns[0]), here));
    let own = way;
    if (!own) {
      const out = getNeighbours(frag, 0).map((j) => unit(sub(pos(frag, j), f0)));
      const s = out.reduce((acc, d) => add(acc, d), [0, 0] as P);
      own = len(s) > 1e-6 ? unit(mul(s, -1)) : [-1, 0];
    }
    turn = Math.atan2(toRest[1], toRest[0]) - Math.atan2(own[1], own[0]);
  }
  const place = (q: P) => add(here, rot(sub(q, f0), turn));
  const base = m.atoms.length, first = frag.atoms[0];
  const atoms = m.atoms.map((a, k) => {
    if (k !== i) return a;
    const { text: _t, shown: _s, inner: _i, ...rest } = a;
    return { ...rest, label: first.label, ...(first.charge ? { charge: first.charge } : {}), ...(first.isotope ? { isotope: first.isotope } : {}), ...(first.text ? { text: first.text } : {}) } as Atom;
  });
  if (!first.charge) delete atoms[i].charge;
  const map = (j: number) => (j === 0 ? i : base + j - 1);
  if (first.centre) atoms[i] = { ...atoms[i], centre: { ...first.centre, atoms: first.centre.atoms.map(map) } }; // a grouped π ligand's η point
  const added = frag.atoms.slice(1).map((a, k) => ({ ...a, location: at(place(pos(frag, k + 1))) }));
  const bonds = frag.bonds.map((b) => ({ ...b, atoms: [map(b.atoms[0]), map(b.atoms[1])] as [number, number] }));
  // Bonds to the rest that belong to another of the group's atoms (createGroup) go back to it.
  const back = m.bonds.map((b) => {
    if (b.joins === undefined || !b.atoms.includes(i) || b.joins < 1 || b.joins >= frag.atoms.length) return b;
    const { joins, ...rest } = b, end = b.atoms[0] === i ? 0 : 1;
    return { ...rest, atoms: (end === 0 ? [map(joins), b.atoms[1]] : [b.atoms[0], map(joins)]) as [number, number] };
  });
  return { ...m, atoms: [...atoms, ...added], bonds: [...back, ...bonds] };
}
// Contract Label (Group): the atoms in `group` other than `keep` go, and `keep` (the one bonded to the rest) carries
// the text. The group stays with the label (inner), laid with its joining bond pointing left, so Ungroup brings it back.
// Bonds from the group's other atoms to the rest (a group in a chain, R with two bonds) move onto `keep`, each with the
// atom it belongs to (Bond.joins), so none is lost.
export function createGroup(m: Molecule, keep: number, group: Set<number>, text: string): Molecule {
  const members = [keep, ...[...group].filter((i) => i !== keep)], index = new Map(members.map((i, k) => [i, k]));
  const outside = getNeighbours(m, keep).find((j) => !group.has(j));
  const k0 = pos(m, keep), turn = outside === undefined ? 0 : Math.PI - Math.atan2(...(([d]) => [d[1], d[0]] as [number, number])([sub(pos(m, outside), k0)]));
  const inner = copyAtoms(m, members);
  const laid: Molecule = { ...inner, atoms: inner.atoms.map((a) => ({ ...a, location: at(rot(sub([a.location[0], a.location[1]], k0), turn)) })) };
  // An η point kept (a π ligand grouped, its η bond to the metal the bond leaving it) becomes the superatom; its π atoms
  // are in inner, and Ungroup makes it the η point again.
  let out = withAtom(m, keep, { text, inner: laid }, ["shown", "centre"]);
  out = { ...out, bonds: out.bonds.map((b) => {
    const [x, y] = b.atoms, inX = group.has(x);
    if (inX === group.has(y)) return b;
    const g = inX ? x : y;
    return g === keep ? b : { ...b, atoms: (inX ? [keep, y] : [x, keep]) as [number, number], joins: index.get(g)! };
  }) };
  return cutAtoms(out, new Set(members.slice(1)), []);
}

// The two atoms of a group bonded to the rest, when its two bonds leaving it go to one atom outside (a chelating
// ligand: both donors on one metal); otherwise undefined.
export function chelateDonors(m: Molecule, group: Set<number>): [number, number] | undefined {
  const crossing = m.bonds.filter((b) => group.has(b.atoms[0]) !== group.has(b.atoms[1]));
  if (crossing.length !== 2) return undefined;
  const inside = crossing.map((b) => (group.has(b.atoms[0]) ? b.atoms[0] : b.atoms[1]));
  const outside = crossing.map((b) => (group.has(b.atoms[0]) ? b.atoms[1] : b.atoms[0]));
  return outside[0] === outside[1] && inside[0] !== inside[1] ? [inside[0], inside[1]] : undefined;
}
// The chelating ligand a selection grouped by hand stands for: the selection itself when its two outside bonds go to one
// atom (chelateDonors), or, when they go to two atoms that are both bonded to one metal (only the backbone between the
// donors was selected), those two as its donors, with all on them that is not the metal's side (their methyls, their
// H): the ligand is the selection's part of the structure without the metal. Undefined when that is no ligand with
// exactly two bonds to the metal (the selection is then a repeat unit, as before). A molfile's superatom is read as
// written (contractSuperatom), never widened.
export function chelateOf(m: Molecule, group: Set<number>): { donors: [number, number]; group: Set<number> } | undefined {
  const own = chelateDonors(m, group);
  if (own) return { donors: own, group };
  const both = donorsSelected(m, group);
  if (both) return both;
  const crossing = m.bonds.filter((b) => group.has(b.atoms[0]) !== group.has(b.atoms[1]));
  if (crossing.length !== 2) return undefined;
  const [a, b] = crossing.map((x) => (group.has(x.atoms[0]) ? x.atoms[1] : x.atoms[0]));
  if (a === b) return undefined;
  const nbrs = getNeighbourLists(m);
  const metals = nbrs[a].filter((k) => k !== b && nbrs[b].includes(k) && !group.has(k) && isMetal(m.atoms[k]));
  if (metals.length !== 1 || isMetal(m.atoms[a]) || isMetal(m.atoms[b])) return undefined;
  const metal = metals[0], whole = new Set(group), todo = [...group];
  while (todo.length) for (const j of nbrs[todo.pop()!]) if (j !== metal && !whole.has(j)) { whole.add(j); todo.push(j); }
  const donors = chelateDonors(m, whole);
  return donors ? { donors, group: whole } : undefined;
}
// A lasso round a chelating ligand often takes its metal too (it sits between the donors) or misses a methyl: with the
// metal (and an η point) left out, the selection is part of one ligand, the part of the structure reached without
// passing a metal, that is bonded to one metal by exactly two donors, both selected. The ligand is then all of that part.
function donorsSelected(m: Molecule, group: Set<number>): { donors: [number, number]; group: Set<number> } | undefined {
  const sel = [...group].filter((i) => m.atoms[i] && !isMetal(m.atoms[i]) && !m.atoms[i].centre);
  if (!sel.length) return undefined;
  const nbrs = getNeighbourLists(m), metal = (i: number) => isMetal(m.atoms[i]) || !!m.atoms[i].centre;
  const whole = new Set([sel[0]]), todo = [sel[0]];
  while (todo.length) for (const j of nbrs[todo.pop()!]) if (!metal(j) && !whole.has(j)) { whole.add(j); todo.push(j); }
  if (sel.some((i) => !whole.has(i))) return undefined;
  const out = m.bonds.filter((b) => whole.has(b.atoms[0]) !== whole.has(b.atoms[1]));
  if (out.length !== 2) return undefined;
  const inside = out.map((b) => (whole.has(b.atoms[0]) ? b.atoms[0] : b.atoms[1])), outside = out.map((b) => (whole.has(b.atoms[0]) ? b.atoms[1] : b.atoms[0]));
  if (outside[0] !== outside[1] || inside[0] === inside[1] || !isMetal(m.atoms[outside[0]]) || !group.has(inside[0]) || !group.has(inside[1])) return undefined;
  return { donors: [inside[0], inside[1]], group: whole };
}
// Group a chelating ligand: its two donors stay, joined by one bond drawn as an arc (P^N) that holds all the group's
// atoms (inner, the donors first, as drawn) and its label; the others go. The donors keep their elements; their
// hydrogens are fixed at none while grouped (the arc is not a real bond), and come back with Ungroup.
export function createBridge(m: Molecule, donors: [number, number], group: Set<number>, text: string): Molecule {
  const [d0, d1] = donors, members = [d0, d1, ...[...group].filter((i) => i !== d0 && i !== d1)];
  const inner = copyAtoms(m, members);
  let out = withAtom(withAtom(m, d0, { implicitHCount: 0 }, ["text", "inner", "shown"]), d1, { implicitHCount: 0 }, ["text", "inner", "shown"]);
  out = { ...out, bonds: [...out.bonds, { atoms: [d0, d1], type: 1, inner, ...(text ? { text } : {}) }] };
  return cutAtoms(out, new Set(members.slice(2)), []);
}
// A chelating ligand's name from its donors, for a molfile: P^N.
export const bridgeLabel = (inner: Molecule) => `${inner.atoms[0]?.label ?? "?"}^${inner.atoms[1]?.label ?? "?"}`;
// Ungroup a chelating ligand (bond k with inner): its atoms back, placed so its donors sit where they are now and the
// rest lies on the side away from the metal.
export function expandBridge(m: Molecule, k: number): Molecule {
  const b = m.bonds[k], inner = b?.inner;
  if (!inner || inner.atoms.length < 2) return m;
  const [d0, d1] = b.atoms, p0 = pos(m, d0), p1 = pos(m, d1), q0 = pos(inner, 0), q1 = pos(inner, 1);
  const scale = (dist(p0, p1) || 1) / (dist(q0, q1) || 1), turn = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) - Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
  let place = (q: P): P => add(p0, mul(rot(sub(q, q0), turn), scale));
  // The metal: an atom bonded to both donors. The ligand's other atoms go to the other side of the donors' line.
  const metal = getNeighbours(m, d0).find((j) => j !== d1 && getNeighbours(m, d1).includes(j));
  const rest = inner.atoms.slice(2).map((_, n) => place(pos(inner, n + 2)));
  if (metal !== undefined && rest.length) {
    const axis = sub(p1, p0), mid = mul(rest.reduce((t, q) => add(t, q), [0, 0] as P), 1 / rest.length);
    if (Math.sign(cross(axis, sub(mid, p0))) === Math.sign(cross(axis, sub(pos(m, metal), p0)))) {
      const u = unit(axis), mirror = (q: P): P => { const d = sub(q, p0), t = dot(d, u); return add(p0, sub(mul(u, 2 * t), d)); };
      const before = place;
      place = (q: P) => mirror(before(q));
    }
  }
  const restore = (i: number, a: Atom): Atom => ({ ...a, location: m.atoms[i].location });
  const atoms = m.atoms.map((a, i) => (i === d0 ? restore(i, inner.atoms[0]) : i === d1 ? restore(i, inner.atoms[1]) : a));
  const base = atoms.length, map = (j: number) => (j === 0 ? d0 : j === 1 ? d1 : base + j - 2);
  const added = inner.atoms.slice(2).map((a, n) => ({ ...a, location: at(place(pos(inner, n + 2))) }));
  const bonds = [...m.bonds.filter((_, n) => n !== k), ...inner.bonds.map((x) => ({ ...x, atoms: [map(x.atoms[0]), map(x.atoms[1])] as [number, number] }))];
  return { ...m, atoms: [...atoms, ...added], bonds };
}
// A superatom read from a molfile (SUP): a chelating ligand as a bridge (createBridge), any other group as one
// labelled atom on the atom bonded to the rest (createGroup).
export function contractSuperatom(m: Molecule, group: Set<number>, text: string): Molecule {
  const donors = chelateDonors(m, group);
  if (donors) {
    // The label written for a ligand without one is its donors (P^N): the arc shows that already.
    const plain = new Set([`${m.atoms[donors[0]].label}^${m.atoms[donors[1]].label}`, `${m.atoms[donors[1]].label}^${m.atoms[donors[0]].label}`]);
    return createBridge(m, donors, group, plain.has(text) ? "" : text);
  }
  const keep = [...group].find((i) => m.bonds.some((b) => b.atoms.includes(i) && !group.has(b.atoms[0] === i ? b.atoms[1] : b.atoms[0]))) ?? [...group][0];
  return createGroup(m, keep, group, text);
}

// ---- Moving, picking, joining ----

export const translateAtoms = (m: Molecule, ids: Set<number>, d: P): Molecule =>
  ({ ...m, atoms: m.atoms.map((a, i) => (ids.has(i) ? { ...a, location: [a.location[0] + d[0], a.location[1] + d[1], a.location[2] ?? 0] as [number, number, number] } : a)) });

// Some atoms, in the order given, and the bonds between them, as a drawing of their own.
export function copyAtoms(m: Molecule, ids: number[]): Molecule {
  const map = new Map(ids.map((i, k) => [i, k]));
  const atoms = ids.map((i) => {
    const a = m.atoms[i];
    return a.centre ? { ...a, centre: { ...a.centre, atoms: a.centre.atoms.filter((j) => map.has(j)).map((j) => map.get(j)!) } } : a;
  });
  return { atoms, bonds: m.bonds.filter((b) => map.has(b.atoms[0]) && map.has(b.atoms[1])).map((b) => ({ ...b, atoms: [map.get(b.atoms[0])!, map.get(b.atoms[1])!] as [number, number] })) };
}
// The selected atoms and the bonds between them (Copy); plain carbons cut off from all their bonds are left out.
export function getSelectionAsMolecule(m: Molecule, ids: Set<number>): Molecule {
  const list = [...ids].filter((i) => m.atoms[i]).sort((a, b) => a - b);
  const p = copyAtoms(m, list), bonded = new Set(p.bonds.flatMap((b) => b.atoms));
  const keep = p.atoms.map((a, k) => bonded.has(k) || !isPlainCarbon(a) || !getNeighbours(m, list[k]).length);
  return keep.every(Boolean) ? p : copyAtoms(p, p.atoms.flatMap((_, k) => (keep[k] ? [k] : [])));
}

// After a move: each moved atom that sits on another atom joins it, so no atom hides under another. The other keeps its
// label unless it is a plain carbon (then it takes the moved one's).
export function mergeOverlappingAtoms(m: Molecule, moved: Set<number>): { mol: Molecule; joined: boolean } {
  const into = new Map<number, number>();
  for (const i of moved) {
    const a = m.atoms[i];
    if (!a || a.centre) continue;
    const j = m.atoms.findIndex((b, k) => k !== i && !moved.has(k) && !b.centre && !into.has(k) && Math.hypot(b.location[0] - a.location[0], b.location[1] - a.location[1]) < 0.15);
    if (j >= 0) into.set(i, j);
  }
  if (!into.size) return { mol: m, joined: false };
  let atoms = m.atoms;
  for (const [i, j] of into) if (isPlainCarbon(atoms[j]) && !isPlainCarbon(atoms[i])) atoms = atoms.map((a, k) => (k === j ? { ...atoms[i], location: a.location } : a));
  const to = (i: number) => into.get(i) ?? i, seen = new Set<string>();
  const bonds = m.bonds.flatMap((b) => {
    const [i, j] = [to(b.atoms[0]), to(b.atoms[1])], key = i < j ? `${i} ${j}` : `${j} ${i}`;
    if (i === j || seen.has(key)) return [];
    seen.add(key);
    return [{ ...b, atoms: [i, j] as [number, number] }];
  });
  const centred = atoms.map((a) => (a.centre ? { ...a, centre: { ...a.centre, atoms: [...new Set(a.centre.atoms.map(to))] } } : a));
  return { mol: cutAtoms({ ...m, atoms: centred, bonds }, new Set(into.keys()), []), joined: true };
}

// ---- Arrows, text and brackets ----

// Arrows, text and brackets share one set of ids.
const nextId = (m: Molecule) => Math.max(0, ...(m.arrows ?? []).map((x) => x.id), ...(m.captions ?? []).map((x) => x.id), ...(m.shapes ?? []).map((x) => x.id)) + 1;
export function addText(m: Molecule, c: Omit<Caption, "id">): [Molecule, number] { const id = nextId(m); return [{ ...m, captions: [...(m.captions ?? []), { ...c, id }] }, id]; }
export function insertArrow(m: Molecule, a: Omit<Arrow, "id">): [Molecule, number] { const id = nextId(m); return [{ ...m, arrows: [...(m.arrows ?? []), { ...a, id }] }, id]; }
export function insertBrackets(m: Molecule, s: Omit<Shape, "id">): [Molecule, number] { const id = nextId(m); return [{ ...m, shapes: [...(m.shapes ?? []), { ...s, id } as Shape] }, id]; }
export const changeArrow = (m: Molecule, id: number, change: Partial<Arrow>): Molecule => ({ ...m, arrows: m.arrows?.map((a) => (a.id === id ? { ...a, ...change } : a)) });

// Another drawing added to this one, moved by offset, its objects given new ids. Returns the drawing, the new atoms and
// the new objects' ids.
export function insertMolecule(m: Molecule, extra: Molecule, offset: P = [0, 0]): { mol: Molecule; atoms: number[]; items: number[] } {
  const base = m.atoms.length, shift = (q: P): P => [q[0] + offset[0], q[1] + offset[1]];
  let id = nextId(m);
  const ids = new Map<number, number>(), fresh = (old: number) => { const n = id++; ids.set(old, n); return n; };
  const arrows = (extra.arrows ?? []).map((a) => ({ ...a, id: fresh(a.id), from: shift(a.from), to: shift(a.to) }));
  const captions = (extra.captions ?? []).map((c) => ({ ...c, id: fresh(c.id), x: c.x + offset[0], y: c.y + offset[1] }));
  for (const c of captions) if (c.on) c.on = { ...c.on, arrow: ids.get(c.on.arrow) ?? c.on.arrow };
  const shapes = (extra.shapes ?? []).map((s) => ({ ...s, id: fresh(s.id), from: shift(s.from), to: shift(s.to) }));
  const atoms = extra.atoms.map((a) => ({ ...a, location: [a.location[0] + offset[0], a.location[1] + offset[1], a.location[2] ?? 0] as [number, number, number], ...(a.centre ? { centre: { ...a.centre, atoms: a.centre.atoms.map((j) => j + base) } } : {}) }));
  const bonds = extra.bonds.map((b) => ({ ...b, atoms: [b.atoms[0] + base, b.atoms[1] + base] as [number, number] }));
  const mol: Molecule = { ...m, atoms: [...m.atoms, ...atoms], bonds: [...m.bonds, ...bonds] };
  if (arrows.length) mol.arrows = [...(m.arrows ?? []), ...arrows];
  if (captions.length) mol.captions = [...(m.captions ?? []), ...captions];
  if (shapes.length) mol.shapes = [...(m.shapes ?? []), ...shapes];
  return { mol, atoms: atoms.map((_, k) => base + k), items: [...arrows, ...captions, ...shapes].map((x) => x.id) };
}

// A drawing scaled to bond length 1 (the median bond) and centred on the origin, with everything in it.
export function normaliseMolecule(m: Molecule): Molecule {
  const lengths = m.bonds.map((b) => dist(pos(m, b.atoms[0]), pos(m, b.atoms[1]))).filter((l) => l > 1e-6).sort((a, b) => a - b);
  const k = lengths.length ? 1 / lengths[Math.floor(lengths.length / 2)] : 1;
  const b = getAtomBox(m) ?? getDrawingBox(m);
  if (!b) return m;
  const c: P = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], f = (q: P): P => [(q[0] - c[0]) * k, (q[1] - c[1]) * k];
  return {
    ...m,
    atoms: m.atoms.map((a) => ({ ...a, location: [...f([a.location[0], a.location[1]]), (a.location[2] ?? 0) * k] as [number, number, number] })),
    ...(m.arrows ? { arrows: m.arrows.map((a) => ({ ...a, from: f(a.from), to: f(a.to) })) } : {}),
    ...(m.captions ? { captions: m.captions.map((t) => { const [x, y] = f([t.x, t.y]); return { ...t, x, y }; }) } : {}),
    ...(m.shapes ? { shapes: m.shapes.map((s) => ({ ...s, from: f(s.from), to: f(s.to) })) } : {}),
  };
}
// Structures side by side, left to right, three bond lengths apart, their middles on one line.
// The structures of one molecule moved together when any lies far from all others (more than far bond lengths, atom to
// atom): a salt such as Na⁺ HO⁻ stored with its ions far apart, or in another unit (with no bond, the median bond cannot
// set the scale). They are then put in a row in their order from left to right, gap bond lengths apart (atom boxes),
// each centred on the first one's height. Left as it is with brackets, which hold places of their own.
export function packFragments(m: Molecule, gap = 1.1, far = 3): Molecule {
  const frags = getMolecules(m).filter((f) => f.some((i) => m.atoms[i]));
  if (frags.length < 2 || m.shapes?.length) return m;
  const near = (f: number[], g: number[]) => f.some((i) => g.some((j) => dist(pos(m, i), pos(m, j)) <= far));
  if (frags.every((f) => frags.some((g) => g !== f && near(f, g)))) return m;
  const box = (f: number[]) => { const xs = f.map((i) => pos(m, i)[0]), ys = f.map((i) => pos(m, i)[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const row = frags.map((f) => ({ f, b: box(f) })).sort((p, q) => p.b[0] + p.b[2] - q.b[0] - q.b[2]);
  const line = (row[0].b[1] + row[0].b[3]) / 2;
  let out = m, x = row[0].b[2];
  row.forEach(({ f, b }, k) => {
    const d: P = [k ? x + gap - b[0] : 0, line - (b[1] + b[3]) / 2];
    out = translateAtoms(out, new Set(f), d);
    x = b[2] + d[0];
  });
  return out;
}

export function arrangeInRow(mols: Molecule[]): Molecule {
  let out: Molecule = { atoms: [], bonds: [] }, x = 0;
  for (const m of mols) {
    const b = getDrawingBox(m);
    if (!b) continue;
    out = insertMolecule(out, m, [x - b[0], -(b[1] + b[3]) / 2]).mol;
    x += b[2] - b[0] + 3;
  }
  return out;
}

// The turn (degrees, anticlockwise) Clean Up gives a structure, as chemists draw it: flat and wide, ring bonds
// upright. Of the turns that put one of its bonds on the 30° grid (and no turn), the one with the most ring bonds
// upright, then the most bonds on the 30° grid, then the widest for its height; of equal ones the smallest turn.
export function getCleanUpRotation(m: Molecule, atoms: number[]): number {
  const set = new Set(atoms), inRings = getRingBonds(m);
  const bonds = m.bonds.map((b, k) => ({ b, k })).filter(({ b }) => set.has(b.atoms[0]) && set.has(b.atoms[1]));
  if (!bonds.length) return 0;
  const angleOf = (b: Bond) => { const d = sub(pos(m, b.atoms[1]), pos(m, b.atoms[0])); return Math.atan2(d[1], d[0]) / RAD; };
  const turns = new Set<number>([0]);
  for (const { b } of bonds) { const a = angleOf(b), t = Math.round(a / 30) * 30 - a; for (const k of [-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150]) turns.add(Math.round((((t + k + 540) % 360) - 180) * 1e6) / 1e6); }
  const near = (x: number, step: number) => { const r = ((x % step) + step) % step; return Math.min(r, step - r) < 1; };
  let best = 0, score = [-Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of turns) {
    let upright = 0, grid = 0;
    for (const { b, k } of bonds) { const a = angleOf(b) + t; if (near(a, 30)) grid++; if (inRings[k] && near(a - 90, 180)) upright++; }
    const pts = atoms.map((i) => rot(pos(m, i), t * RAD)), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const s = [upright, grid, Math.round((w / (h + 1e-3)) * 100) / 100, -Math.abs(t)];
    if (s[0] > score[0] || (s[0] === score[0] && (s[1] > score[1] || (s[1] === score[1] && (s[2] > score[2] || (s[2] === score[2] && s[3] > score[3])))))) { score = s; best = t; }
  }
  return best;
}

// ---- Charges that follow the bonds ----

const NONMETALS = new Set(["H", "D", "T", "He", "B", "C", "N", "O", "F", "Ne", "Si", "P", "S", "Cl", "Ar", "Ge", "As", "Se", "Br", "Kr", "Sb", "Te", "I", "Xe", "At", "Rn"]);
export const isMetal = (a: Atom) => !a.centre && (a.text ? a.text === "M" : isElementSymbol(a.label) && !NONMETALS.has(a.label));
// Neutral valences; a cation (N, O, P, S, halogens) for each bond beyond the one below, an anion (B, Al, Si) for each
// bond past the last.
const VALENCES: Record<string, number[]> = { N: [3], O: [2], P: [3, 5], S: [2, 4, 6], Se: [2, 4, 6], Cl: [1, 3, 5], Br: [1, 3, 5], I: [1, 3, 5], B: [3], Al: [3], Si: [4] };
const ANIONS = new Set(["B", "Al", "Si"]);
function ruleCharge(label: string, used: number): number {
  const v = VALENCES[label];
  if (!v) return 0;
  if (ANIONS.has(label)) return used > v[v.length - 1] ? -(used - v[v.length - 1]) : 0;
  if (v.includes(used) || used <= v[0]) return 0;
  return used - Math.max(...v.filter((x) => x < used));
}
// Charges set as bonds are drawn: an atom given more bonds than its neutral valence takes the charge that goes with
// them (N with four bonds is N+, B with four B−), and loses it when they go. Only atoms that were there before and whose
// bonds changed; a charge set by hand stays. Bonds to metals, dative, hydrogen and any bonds do not count. A drawing
// replaced rather than edited is left as it is.
export function setAutoCharges(prev: Molecule, next: Molecule): Molecule {
  if (prev === next) return next;
  let changed = 0;
  for (let i = 0; i < Math.min(prev.atoms.length, next.atoms.length); i++) if (prev.atoms[i].label !== next.atoms[i].label && ++changed > 2) return next;
  const counted = (m: Molecule, i: number) => m.bonds.reduce((s, b) => {
    if (!b.atoms.includes(i) || b.type === HBOND || b.display === "dative" || b.query === "any") return s;
    const other = m.atoms[b.atoms[0] === i ? b.atoms[1] : b.atoms[0]];
    return other && isMetal(other) ? s : s + (b.type === AROMATIC ? 1.5 : getBondOrder(b.type));
  }, 0);
  // An atom's bonds, with whether the atom at the other end is a metal: a neighbour retyped as a metal (a carbon drawn
  // at the end of a bond, then typed Pd) changes them, so the atom's charge is decided again (P with Me, Me, Ar and
  // that bond is no P+ once the bond goes to Pd).
  const key = (m: Molecule, i: number) => m.bonds.filter((b) => b.atoms.includes(i)).map((b) => { const o = m.atoms[b.atoms[0] === i ? b.atoms[1] : b.atoms[0]]; return `${b.atoms.join(",")}:${b.type}:${o && isMetal(o) ? "M" : ""}`; }).sort().join("|");
  let out = next;
  for (let i = 0; i < Math.min(prev.atoms.length, next.atoms.length); i++) {
    const a = next.atoms[i], was = prev.atoms[i];
    if (a.text || a.centre || a.label !== was.label || !VALENCES[a.label] || key(prev, i) === key(next, i)) continue;
    const before = ruleCharge(a.label, counted(prev, i));
    if ((was.charge ?? 0) !== before) continue; // set by hand
    const now = ruleCharge(a.label, counted(next, i));
    if (now !== (a.charge ?? 0)) out = now ? withAtom(out, i, { charge: now }) : withAtom(out, i, {}, ["charge"]);
  }
  return withCoordinativeBonds(prev, out, counted);
}
// A bond just drawn (or just made one by retyping an end as a metal) from a donor to a metal becomes an any bond
// (coordinative, the Any bond tool's: dashed, MDL type 8, as open enventory stores coordinative bonds) when the donor
// already has its neutral valence without it: a phosphine's P with three bonds, an amine's or a pyridine's N, an
// ether's or water's O. An NH or O with fewer bonds (an amide, an alkoxide) keeps its σ bond, and so do carbon and
// charged donors. Only single plain bonds; a bond drawn as something else, or one that was there before, is left as it
// is. The molfile writes such a bond so in any case (mdl.ts decides σ or coordinative by the same valence).
const DONORS = new Set(["N", "P", "As", "Sb", "O", "S", "Se", "Te"]);
function withCoordinativeBonds(prev: Molecule, next: Molecule, counted: (m: Molecule, i: number) => number): Molecule {
  const was = new Set(prev.bonds.map((b) => { const [i, j] = b.atoms, ai = prev.atoms[i], aj = prev.atoms[j]; return `${Math.min(i, j)},${Math.max(i, j)}:${ai && isMetal(ai) ? 1 : 0}${aj && isMetal(aj) ? 1 : 0}`; }));
  let bonds: Bond[] | undefined;
  next.bonds.forEach((b, k) => {
    const [i, j] = b.atoms, ai = next.atoms[i], aj = next.atoms[j];
    if (!ai || !aj || b.type !== 1 || b.stereo || b.display || b.query || b.inner) return;
    const mi = isMetal(ai), mj = isMetal(aj);
    if (mi === mj) return;
    // Retyping changes labels only: a bond there before with the same metal end is not new.
    const lo = Math.min(i, j), hi = Math.max(i, j), tag = `${lo},${hi}:${next.atoms[lo] && isMetal(next.atoms[lo]) ? 1 : 0}${next.atoms[hi] && isMetal(next.atoms[hi]) ? 1 : 0}`;
    if (was.has(tag) && prev.atoms[i]?.label === ai.label && prev.atoms[j]?.label === aj.label) return;
    const d = mi ? j : i, m = mi ? i : j, donor = next.atoms[d];
    if (donor.text || donor.centre || donor.charge || donor.radical || !DONORS.has(donor.label)) return;
    const v = VALENCES[donor.label];
    if (!v || counted(next, d) < v[0]) return;
    bonds ??= [...next.bonds];
    bonds[k] = { type: 1, atoms: [d, m], query: "any", display: "dashed" };
  });
  return bonds ? { ...next, bonds } : next;
}
