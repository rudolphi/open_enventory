// Clean Up in 3D: each structure given a 3D shape by a small force field of our own (bond lengths, angles, double
// bonds kept cis or trans, the metal of a π complex on its ring's axis, atoms kept apart), then turned back to the view
// it was drawn in. Coordinates in bond lengths, y up, z towards the viewer (as a molfile's).
//
// - Bonds 1 long; a metal's bond to a π ring's middle (an η bond) ETA long.
// - Angles: 180° at an sp atom (a triple bond, or two double bonds), 120° at an sp2 atom (a double or aromatic bond),
//   109.5° otherwise; a metal's, or an atom's with more than four neighbours, as drawn (square planar stays square
//   planar, octahedral octahedral).
// - X–C=C–Y kept cis or trans as drawn; a π ring's atoms square to the axis from its metal through its middle.
// - Atoms neither bonded nor sharing a neighbour kept 1.6 apart at least.
// A structure drawn flat is first lifted out of the plane: the wide end of a wedge towards the viewer, of a hashed wedge
// away (so each stereocentre keeps its configuration), every atom a little (so rings can pucker); a π ring drawn in its
// metal's plane is tipped up on the side towards the metal. Wedges are then set from the depth they have: a wedge whose
// wide end ended up behind its narrow end becomes hashed, and the other way round, so the molfile (open enventory
// reads wedges) keeps every configuration.
import { AROMATIC, HBOND, type Molecule } from "./model.ts";
import { getMolecules, isMetal } from "./edit.ts";
import { findRings } from "./rings.ts";

type V = [number, number, number];
const ETA = 1.12; // a metal to the middle of its π ring (ferrocene's Fe–Cp against C–C: 1.16)
const TILT = Math.asin(0.45); // a π ring tipped so it shows 0.45 as deep as wide, as the templates' (scripts/templates.mjs)
const NEAR = 1.6; // atoms not bonded (and not 1,3) no nearer than this
const STEPS = 3000, RATE = 0.03;

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const mean = (pts: V[]): V => mul(pts.reduce((s, p) => add(s, p), [0, 0, 0] as V), 1 / (pts.length || 1));
// p turned by `angle` about the axis `a` (unit) through `o` (Rodrigues).
function turn(p: V, o: V, a: V, angle: number): V {
  const v = sub(p, o), c = Math.cos(angle), s = Math.sin(angle);
  const x: V = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]];
  return add(o, add(add(mul(v, c), mul(x, s)), mul(a, dot(a, v) * (1 - c))));
}

// The proper rotation (no mirror: configurations stay) that best lays the points `x` on `y` (both about their middles),
// by Horn's quaternion method: the 4×4 matrix's leading eigenvector, by power iteration.
function bestTurn(x: V[], y: V[]): (p: V) => V {
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  x.forEach((p, k) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += p[i] * y[k][j]; });
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const shift = N.reduce((s, r) => s + r.reduce((t, v) => t + Math.abs(v), 0), 0) + 1e-9; // makes it positive definite
  let q = [1, 0.1, 0.1, 0.1];
  for (let it = 0; it < 300; it++) {
    const n = N.map((r, i) => r.reduce((s, v, j) => s + v * q[j], 0) + shift * q[i]), l = Math.hypot(...n) || 1;
    q = n.map((v) => v / l);
  }
  const [w, a, b, c] = q;
  const R = [
    [w * w + a * a - b * b - c * c, 2 * (a * b - w * c), 2 * (a * c + w * b)],
    [2 * (a * b + w * c), w * w - a * a + b * b - c * c, 2 * (b * c - w * a)],
    [2 * (a * c - w * b), 2 * (b * c + w * a), w * w - a * a - b * b + c * c],
  ];
  return (p) => [0, 1, 2].map((i) => R[i][0] * p[0] + R[i][1] * p[1] + R[i][2] * p[2]) as V;
}

// Each structure (or those with a selected atom) cleaned up in 3D. Structures of one atom or more than 500 stay.
export function clean3d(mol: Molecule, ids?: Set<number>): Molecule {
  const atoms = mol.atoms.map((a) => ({ ...a })), bonds = mol.bonds.map((b) => ({ ...b }));
  for (const f of getMolecules(mol, true)) {
    if (f.length < 2 || f.length > 500 || (ids?.size && !f.some((i) => ids.has(i)))) continue;
    shape(mol, f, atoms, bonds);
  }
  return { ...mol, atoms, bonds };
}

function shape(mol: Molecule, frag: number[], atoms: Molecule["atoms"], bonds: Molecule["bonds"]) {
  const local = new Map(frag.map((i, k) => [i, k])), n = frag.length;
  const at = (k: number) => mol.atoms[frag[k]], dummy = frag.map((i) => !!mol.atoms[i].centre);
  const own = mol.bonds.flatMap((b) => { const p = local.get(b.atoms[0]), q = local.get(b.atoms[1]); return p === undefined || q === undefined || b.type === HBOND ? [] : [{ b, p, q }]; });
  const nb: number[][] = frag.map(() => []);
  for (const { p, q } of own) { nb[p].push(q); nb[q].push(p); }
  const X: V[] = frag.map((i) => [...mol.atoms[i].location] as V);
  const centres = frag.flatMap((i, k) => { const c = mol.atoms[i].centre; if (!c) return []; const g = c.atoms.flatMap((j) => (local.has(j) ? [local.get(j)!] : [])); return g.length >= 2 ? [{ k, g, metal: nb[k].filter((x) => !dummy[x]) }] : []; });

  // ---- The start: a flat structure lifted out of the plane, a π ring drawn in its metal's plane tipped up ----
  const zs = X.map((p) => p[2]), flat = Math.max(...zs) - Math.min(...zs) < 1e-3;
  if (flat) for (const { b, p, q } of own) if (b.stereo === 1 || b.stereo === 6) X[q][2] = X[p][2] + (b.stereo === 1 ? 0.7 : -0.7);
  for (const c of centres) {
    const mid = mean(c.g.map((k) => X[k])), metal = c.metal[0];
    if (metal === undefined || c.g.length < 3) continue;
    const spread = Math.max(...c.g.map((k) => Math.abs(X[k][2] - mid[2]))), off = sub(X[metal], mid);
    if (spread > 0.15 || Math.abs(off[2]) > 0.3 || Math.hypot(off[0], off[1]) < 1e-6) continue;
    // The ligand: its ring and all bonded to it short of a metal or a π point, turned about the level axis across the
    // metal's direction so its face looks at the metal (its axis then TILT off the picture's plane).
    const ligand = new Set(c.g);
    for (const todo = [...c.g]; todo.length;) { const k = todo.pop()!; for (const x of nb[k]) if (!ligand.has(x) && !dummy[x] && !isMetal(at(x))) { ligand.add(x); todo.push(x); } }
    const u = Math.hypot(off[0], off[1]), axis: V = [-off[1] / u, off[0] / u, 0];
    for (const k of ligand) X[k] = turn(X[k], mid, axis, Math.PI / 2 - TILT);
  }
  for (const c of centres) X[c.k] = mean(c.g.map((k) => X[k]));
  // The view to turn back to, then every atom of a flat structure a little out of the plane (a fixed pattern, so the
  // same drawing always gives the same shape), so rings can pucker.
  const ref = X.map((p) => [...p] as V);
  if (flat) X.forEach((p, k) => { if (!dummy[k]) p[2] += 0.08 * Math.sin(k * 12.9898 + 1); });

  // ---- The terms: pairs at a distance, π rings square to their axis ----
  const pairs: [number, number, number, number][] = []; // i, j, distance, weight
  const linked = new Set<string>(), key = (i: number, j: number) => (i < j ? `${i} ${j}` : `${j} ${i}`);
  const length = (p: number, q: number) => (dummy[p] || dummy[q] ? ETA : 1);
  for (const { p, q } of own) { pairs.push([p, q, length(p, q), 4]); linked.add(key(p, q)); }
  const orders = frag.map(() => [] as number[]);
  for (const { b, p, q } of own) { orders[p].push(b.type); orders[q].push(b.type); }
  // The smallest ring with p–c–q in it (its size), for ring angles: 60° in three, 90° in four, and a flat ring's polygon
  // angle at an sp2 atom (108° in a Cp or furan, 128.6° in C7H7+).
  const rings = findRings(n, own.filter(({ p, q }) => !dummy[p] && !dummy[q]).map(({ p, q }) => [p, q] as [number, number]));
  const ringOf = (p: number, c: number, q: number) => {
    let best: number | undefined;
    for (const r of rings) {
      const i = r.indexOf(c);
      if (i < 0) continue;
      const x = r[(i + 1) % r.length], y = r[(i + r.length - 1) % r.length];
      if (((x === p && y === q) || (x === q && y === p)) && (best === undefined || r.length < best)) best = r.length;
    }
    return best;
  };
  const wanted = new Map<string, number>(); // each angle's aim (radians), for the cis/trans distances below
  for (let c = 0; c < n; c++) {
    const l = nb[c];
    if (dummy[c] || l.length < 2) continue;
    const kept = isMetal(at(c)) || l.length > 4;
    const sp = orders[c].includes(3) || (l.length === 2 && orders[c].filter((t) => t === 2).length === 2);
    const sp2 = orders[c].some((t) => t === 2 || t === AROMATIC) && l.length <= 3;
    const plain = sp ? Math.PI : sp2 ? (2 * Math.PI) / 3 : Math.acos(-1 / 3);
    const polygon = (size: number) => (Math.PI * (size - 2)) / size;
    // A ring's angle at c, then (sp2, three neighbours) the other two sharing what is left of 360°.
    const inRing = (p: number, q: number) => { const r = ringOf(p, c, q); return r === undefined ? undefined : r <= 4 ? polygon(r) : sp2 && r <= 8 ? polygon(r) : undefined; };
    const fixed = l.length === 3 && sp2 ? [[0, 1], [0, 2], [1, 2]].map(([s, t]) => inRing(l[s], l[t])).find((x) => x !== undefined) : undefined;
    for (let s = 0; s < l.length; s++) for (let t = s + 1; t < l.length; t++) {
      const p = l[s], q = l[t], a = length(c, p), b = length(c, q), ring = inRing(p, q);
      let cos = Math.cos(ring ?? (fixed !== undefined ? Math.PI - fixed / 2 : plain));
      if (kept) { const u = sub(ref[p], ref[c]), v = sub(ref[q], ref[c]); cos = dot(u, v) / (len(u) * len(v) || 1); }
      wanted.set(`${c} ${Math.min(p, q)} ${Math.max(p, q)}`, Math.acos(Math.max(-1, Math.min(1, cos))));
      pairs.push([p, q, Math.sqrt(a * a + b * b - 2 * a * b * cos), 1]);
      linked.add(key(p, q));
    }
  }
  // X–C=C–Y cis or trans as drawn, all four in one plane: X and Y as far apart as the two angles make them (with 120°
  // each, 2 cis and √7 trans).
  const aim = (c: number, p: number, q: number) => wanted.get(`${c} ${Math.min(p, q)} ${Math.max(p, q)}`) ?? (2 * Math.PI) / 3;
  // Every bond of a ring whose atoms are all sp2 (a Kekulé benzene's single bonds too) is held flat the same way.
  // sp2: a double or aromatic bond, at most three neighbours, not a metal, not sp (C=C=C, M=C=O).
  const sp2At = frag.map((_, c) => !dummy[c] && !isMetal(at(c)) && orders[c].some((t) => t === 2 || t === AROMATIC) && nb[c].length <= 3 && !(orders[c].includes(3) || (nb[c].length === 2 && orders[c].filter((t) => t === 2).length === 2)));
  const flatRing = new Set(rings.filter((r) => r.length <= 8 && r.every((c) => sp2At[c])).flatMap((r) => r.map((c, i) => key(c, r[(i + 1) % r.length]))));
  for (const { b, p, q } of own) {
    if (!sp2At[p] || !sp2At[q] || (b.type !== 2 && b.type !== AROMATIC && !flatRing.has(key(p, q)))) continue;
    const axis = sub(ref[q], ref[p]), across = (v: V) => sub(v, mul(axis, dot(v, axis) / (dot(axis, axis) || 1)));
    for (const x of nb[p]) for (const y of nb[q]) {
      if (x === q || y === p || x === y || dummy[x] || dummy[y]) continue;
      const cis = dot(across(sub(ref[x], ref[p])), across(sub(ref[y], ref[q]))) > 0;
      const s = aim(p, x, q), t = aim(q, p, y), lx = length(p, x), ly = length(q, y);
      // p at 0, q at 1 along the bond: X at angle s from the bond, Y at angle t from it backwards, same side if cis.
      const X0: [number, number] = [lx * Math.cos(s), lx * Math.sin(s)], Y0: [number, number] = [1 - ly * Math.cos(t), (cis ? 1 : -1) * ly * Math.sin(t)];
      pairs.push([x, y, Math.hypot(Y0[0] - X0[0], Y0[1] - X0[1]), 0.5]);
      linked.add(key(x, y));
    }
  }
  // Groups held in one plane: each flat ring (in ring order), each sp2 atom with its three neighbours, each double or
  // aromatic bond with the atoms on it.
  const planes: number[][] = rings.filter((r) => r.length <= 8 && r.every((c) => sp2At[c]));
  for (let c = 0; c < n; c++) if (sp2At[c] && !dummy[c]) { const l = nb[c].filter((x) => !dummy[x]); if (l.length === 3) planes.push([l[0], l[1], l[2], c]); }
  for (const { b, p, q } of own) if ((b.type === 2 || b.type === AROMATIC) && sp2At[p] && sp2At[q]) {
    const g = [...new Set([...nb[p], ...nb[q]])].filter((x) => !dummy[x]);
    if (g.length >= 4) planes.push(g);
  }
  // A metal and the atoms of its own π group are not pushed apart.
  // Nor the metal's other ligands and that group (1,3 through the metal: a piano stool's CO and its arene).
  for (const c of centres) for (const m of c.metal) for (const k of c.g) { linked.add(key(m, k)); for (const x of nb[m]) if (x !== c.k && !dummy[x]) linked.add(key(x, k)); }

  // ---- Gradient steps ----
  let near: [number, number][] = [];
  for (let step = 0; step < STEPS; step++) {
    if (step % 25 === 0) {
      near = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!dummy[i] && !dummy[j] && !linked.has(key(i, j)) && len(sub(X[i], X[j])) < NEAR + 1) near.push([i, j]);
    }
    const move: V[] = X.map(() => [0, 0, 0]);
    const pull = (i: number, j: number, want: number, w: number) => {
      const d = sub(X[j], X[i]), l = len(d) || 1e-6, f = (w * (l - want)) / l;
      move[i] = add(move[i], mul(d, f)); move[j] = sub(move[j], mul(d, f));
    };
    for (const [i, j, want, w] of pairs) pull(i, j, want, w);
    for (const [i, j] of near) if (len(sub(X[i], X[j])) < NEAR) pull(i, j, NEAR, 0.3);
    // A π group square to the axis from its metal through its middle: (metal − middle)·(atom − middle) = 0.
    for (const c of centres) for (const m of c.metal) {
      const mid = X[c.k], am = sub(X[m], mid);
      for (const k of c.g) { const ak = sub(X[k], mid), s = dot(am, ak) / (len(am) * len(ak) || 1); move[m] = sub(move[m], mul(ak, 0.5 * s)); move[k] = sub(move[k], mul(am, 0.5 * s)); }
    }
    // Each plane group pulled onto its plane round its middle; the normal from the cross products of all pairs of
    // atoms (each turned to one side), so the atoms' order does not matter.
    for (const g of planes) {
      const mid = mean(g.map((k) => X[k]));
      let nrm: V = [0, 0, 0];
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
        const a = sub(X[g[i]], mid), b = sub(X[g[j]], mid), c: V = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        nrm = add(nrm, dot(c, nrm) < 0 ? mul(c, -1) : c);
      }
      const l = len(nrm);
      if (l < 1e-9) continue;
      const u = mul(nrm, 1 / l);
      for (const k of g) move[k] = sub(move[k], mul(u, 2 * dot(sub(X[k], mid), u)));
    }
    for (let k = 0; k < n; k++) if (!dummy[k]) X[k] = add(X[k], mul(move[k], RATE));
    for (const c of centres) X[c.k] = mean(c.g.map((k) => X[k]));
  }

  // ---- Back to the view it was drawn in (turned only), the π points on their groups, wedges from the depth ----
  const real = X.flatMap((_, k) => (dummy[k] ? [] : [k]));
  const c0 = mean(real.map((k) => X[k])), c1 = mean(real.map((k) => ref[k]));
  const R = bestTurn(real.map((k) => sub(X[k], c0)), real.map((k) => sub(ref[k], c1)));
  const out = X.map((p) => add(R(sub(p, c0)), c1));
  for (const c of centres) out[c.k] = mean(c.g.map((k) => out[k]));
  frag.forEach((i, k) => { atoms[i] = { ...atoms[i], location: out[k] }; });
  for (const { b, p, q } of own) {
    if (b.stereo !== 1 && b.stereo !== 6) continue;
    const dz = out[q][2] - out[p][2], k = mol.bonds.indexOf(b);
    if (Math.abs(dz) > 0.05) bonds[k] = { ...bonds[k], stereo: dz > 0 ? 1 : 6 };
  }
}
