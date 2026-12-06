// Drawing onto a structure turned in space: a ring, bond, chain or template added to an atom or bond of a molecule that
// does not lie in the drawing plane goes into the plane of the part it is added to (the ring the bond is in, the atom
// with its neighbours), not flat onto the screen. The molecule is turned so that plane is the drawing plane, the usual
// flat edit is made there, and everything is turned back: atoms that were there come back where they were, new ones
// lie in the plane in space. A drawing whose part lies in the drawing plane is edited as it always was.
import { getNeighbourLists } from "./edit.ts";
import { findRings } from "./rings.ts";
import type { Molecule, P } from "./model.ts";

type V = [number, number, number];
// A plane in space: its origin, two directions in it and its normal (towards the viewer), all unit and at right angles.
export type Frame = { o: V; e1: V; e2: V; n: V };

const sub3 = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: V): V | undefined => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : undefined; };
const at3 = (m: Molecule, i: number): V => [m.atoms[i].location[0], m.atoms[i].location[1], m.atoms[i].location[2] ?? 0];
// Planes within 3° of the drawing plane count as the drawing plane.
const FLAT = Math.cos((3 * Math.PI) / 180);

// The plane of points (Newell's method for a ring, which is never quite flat after a turn), centred on them.
function frameOf(pts: V[]): Frame | undefined {
  if (pts.length < 3) return undefined;
  const o: V = [0, 1, 2].map((k) => pts.reduce((t, p) => t + p[k], 0) / pts.length) as V;
  let sum: V = [0, 0, 0];
  pts.forEach((p, k) => { const q = pts[(k + 1) % pts.length]; sum = [sum[0] + cross3(sub3(p, o), sub3(q, o))[0], sum[1] + cross3(sub3(p, o), sub3(q, o))[1], sum[2] + cross3(sub3(p, o), sub3(q, o))[2]]; });
  let n = norm3(sum);
  if (!n) return undefined;
  if (n[2] < 0) n = [-n[0], -n[1], -n[2]]; // towards the viewer, so the plane is not seen mirrored
  if (Math.abs(n[2]) > FLAT) return undefined;
  // e1: the screen's x direction laid into the plane (its y direction for a plane seen edge-on along x).
  const e1 = norm3(sub3([1, 0, 0], [n[0] * n[0], n[0] * n[1], n[0] * n[2]])) ?? norm3(sub3([0, 1, 0], [n[1] * n[0], n[1] * n[1], n[1] * n[2]]))!;
  return { o, e1, e2: cross3(n, e1), n };
}

// The plane a ring, bond or chain added at target would go into, or undefined where that is the drawing plane (or the
// part is a lone atom or bond, which has no plane).
export function localFrame(m: Molecule, target: { atom?: number; bond?: number }): Frame | undefined {
  const nbrs = getNeighbourLists(m);
  const around = (i: number) => nbrs[i].filter((j) => !m.atoms[j].centre);
  if (target.bond !== undefined && m.bonds[target.bond]) {
    const [u, v] = m.bonds[target.bond].atoms;
    // The smallest ring the bond is in; else the bond with a neighbour at each end (or two at one).
    const ring = findRings(m.atoms.length, m.bonds.map((b) => b.atoms)).filter((r) => r.some((i, k) => { const j = r[(k + 1) % r.length]; return (i === u && j === v) || (i === v && j === u); })).sort((a, b) => a.length - b.length)[0];
    if (ring) return frameOf(ring.map((i) => at3(m, i)));
    const a = around(u).find((k) => k !== v), b = around(v).find((k) => k !== u && k !== a);
    const chain = a !== undefined && b !== undefined ? [a, u, v, b] : a !== undefined ? [a, u, v] : b !== undefined ? [u, v, b] : [];
    return chain.length >= 3 ? frameOf(chain.map((i) => at3(m, i))) : undefined;
  }
  if (target.atom !== undefined && m.atoms[target.atom]) {
    const i = target.atom, ns = around(i);
    if (ns.length >= 2) return frameOf([ns[0], i, ns[1]].map((k) => at3(m, k)));
    if (ns.length === 1) { const k = around(ns[0]).find((x) => x !== i); return k !== undefined ? frameOf([i, ns[0], k].map((x) => at3(m, x))) : undefined; }
  }
  return undefined;
}

// Every atom in the frame's coordinates (the plane becomes the drawing plane), and back.
export const toFrame = (m: Molecule, f: Frame): Molecule => ({ ...m, atoms: m.atoms.map((a) => { const d = sub3(at3Of(a.location), f.o); return { ...a, location: [dot3(d, f.e1), dot3(d, f.e2), dot3(d, f.n)] as V }; }) });
export const fromFrame = (m: Molecule, f: Frame): Molecule => ({ ...m, atoms: m.atoms.map((a) => ({ ...a, location: unframe(f, at3Of(a.location)) })) });
const at3Of = (l: number[]): V => [l[0], l[1], l[2] ?? 0];
const unframe = (f: Frame, q: V): V => [0, 1, 2].map((k) => f.o[k] + q[0] * f.e1[k] + q[1] * f.e2[k] + q[2] * f.n[k]) as V;

// A point on the screen (in bond lengths) as a point of the plane, in the frame's coordinates: where the line of sight
// through it meets the plane (straight onto the plane for a plane seen nearly edge-on). And a frame point on the screen.
export function pointToFrame(f: Frame, p: P): P {
  let q: V;
  if (Math.abs(f.n[2]) > 0.15) q = [p[0], p[1], f.o[2] - (f.n[0] * (p[0] - f.o[0]) + f.n[1] * (p[1] - f.o[1])) / f.n[2]];
  else { const r: V = [p[0], p[1], f.o[2]], h = dot3(sub3(r, f.o), f.n); q = [r[0] - h * f.n[0], r[1] - h * f.n[1], r[2] - h * f.n[2]]; }
  const d = sub3(q, f.o);
  return [dot3(d, f.e1), dot3(d, f.e2)];
}
export const frameToScreen = (f: Frame, q: P): P => { const r = unframe(f, [q[0], q[1], 0]); return [r[0], r[1]]; };

// An edit made at target in the plane of the part it goes to (see the top). edit gets the molecule in the plane's
// coordinates and a function that takes screen points into them; without a plane it gets the molecule as it is.
export function inPlane(m: Molecule, target: { atom?: number; bond?: number; point?: P }, edit: (m: Molecule, map: (p: P) => P, frame?: Frame) => Molecule): Molecule {
  const f = target.point === undefined ? localFrame(m, target) : undefined;
  if (!f) return edit(m, (p) => p);
  const flat = toFrame(m, f), out = edit(flat, (p) => pointToFrame(f, p), f);
  return out === flat ? m : fromFrame(out, f);
}
