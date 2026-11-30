// Rewrites src/templates.json with coordinates computed by VectorMol 2's own code: `node scripts/templates.mjs`.
//
// The chemistry (categories, names, search terms, atoms in their order, bonds, charges, labels, η centres) is read from
// the current file; every coordinate is computed afresh, none is taken over:
// - organic structures: a seed from our SMILES reader's layout (chemistry.ts smilesMol, the structure written as SMILES
//   from atom 0), cleaned up by our layout (core/layout.ts cleanLayout), turned flat as Clean Up turns it (edit.ts
//   getCleanUpRotation) and scaled to bond length 1 (edit.ts normalise); a structure whose wedges would now mean the other
//   configuration is mirrored;
// - complexes and the drawn-in-perspective ligands: small geometry builders below (π rings in perspective with their
//   centre atom at the middle, square-planar and tetrahedral metals, the paddlewheel, the cod tub).
// Atom 0 stays atom 0 (a template is placed by its first atom). Coordinates are rounded to 3 decimals.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cleanLayout } from '../src/core/layout.ts';
import { normaliseMolecule, getCleanUpRotation } from '../src/core/edit.ts';
import { smilesMol } from '../src/chemistry.ts';

const FILE = fileURLToPath(new URL('../src/templates.json', import.meta.url));
const DEG = Math.PI / 180;
const library = JSON.parse(readFileSync(FILE, 'utf8'));

// ---- Small helpers ----
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const unit = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const dir = (deg) => [Math.cos(deg * DEG), Math.sin(deg * DEG)];
const rotate = (p, deg) => { const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };
const nbrs = (mol) => { const l = mol.atoms.map(() => []); for (const b of mol.bonds) { l[b.atoms[0]].push(b.atoms[1]); l[b.atoms[1]].push(b.atoms[0]); } return l; };
const withPoints = (mol, pts, z) => ({ ...mol, atoms: mol.atoms.map((a, i) => ({ ...a, location: [pts[i][0], pts[i][1], z ? z[i] : 0] })) });
const points = (mol) => mol.atoms.map((a) => [a.location[0], a.location[1]]);

// ---- Organic structures ----

// The structure as SMILES, depth first from atom 0 (every atom bracketed, every bond written), and the atoms in the
// order the SMILES names them: smilesMol numbers its atoms in that order.
function toSmiles(mol) {
  const n = mol.atoms.length, nb = nbrs(mol).map((l) => [...l].sort((a, b) => a - b));
  const bondOf = (i, j) => mol.bonds.find((b) => (b.atoms[0] === i && b.atoms[1] === j) || (b.atoms[0] === j && b.atoms[1] === i));
  const sym = (i, j) => { const t = bondOf(i, j).type; return t === 2 ? '=' : t === 3 ? '#' : '-'; };
  const order = [], seen = new Array(n).fill(false), parent = new Array(n).fill(-1), kids = mol.atoms.map(() => []);
  const closures = mol.atoms.map(() => []); // [digit, bond symbol or '']
  let digit = 0;
  const visit = (i) => {
    seen[i] = true; order.push(i);
    for (const j of nb[i]) {
      if (j === parent[i]) continue;
      if (!seen[j]) { parent[j] = i; kids[i].push(j); visit(j); }
      else if (!kids[j].includes(i) && order.indexOf(j) < order.indexOf(i) && !closures[i].some((c) => c.to === j)) {
        digit++;
        closures[j].push({ d: digit, s: sym(i, j), to: i });
        closures[i].push({ d: digit, s: '', to: j });
      }
    }
  };
  visit(0);
  if (order.length !== n) throw new Error('not connected');
  const ring = (d) => (d < 10 ? String(d) : `%${d}`);
  const write = (i) => {
    let s = `[${mol.atoms[i].label}]` + closures[i].map((c) => c.s + ring(c.d)).join('');
    kids[i].forEach((j, k) => { const part = sym(i, j) + write(j); s += k < kids[i].length - 1 ? `(${part})` : part; });
    return s;
  };
  return { smiles: write(0), order };
}

// Configuration at each wedge's narrow end: the sign of the volume its neighbours span, the wedged one raised (wedge)
// or lowered (hash). Depends on the drawing, so it is the same before and after only if the wedges still mean the same.
function parities(mol) {
  const nb = nbrs(mol);
  return mol.bonds.filter((b) => b.stereo === 1 || b.stereo === 6).map((b) => {
    const c = b.atoms[0], p = mol.atoms[c].location;
    const v = [...nb[c]].sort((x, y) => x - y).map((j) => {
      const q = mol.atoms[j].location, z = j === b.atoms[1] ? (b.stereo === 1 ? 1 : -1) : 0;
      return [q[0] - p[0], q[1] - p[1], z];
    });
    const det = (a, b2, c2) => a[0] * (b2[1] * c2[2] - b2[2] * c2[1]) - a[1] * (b2[0] * c2[2] - b2[2] * c2[0]) + a[2] * (b2[0] * c2[1] - b2[1] * c2[0]);
    if (v.length === 3) return Math.sign(det(v[0], v[1], v[2]));
    if (v.length === 4) return Math.sign(det(sub3(v[1], v[0]), sub3(v[2], v[0]), sub3(v[3], v[0])));
    return 0;
  });
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// Seed (our SMILES reader's layout), our clean-up, crowded branches turned (untangle), the flat turn, bond length 1;
// then wedges that would now mean the other configuration are put right (mirror, or two branches swapped).
function organic(mol, wanted = parities(mol)) {
  const { smiles, order } = toSmiles(mol);
  const seeded = smilesMol(smiles);
  if (!seeded || seeded.atoms.length !== mol.atoms.length) throw new Error(`no seed for ${smiles}`);
  const seed = new Array(mol.atoms.length);
  order.forEach((orig, k) => { seed[orig] = [seeded.atoms[k].location[0], seeded.atoms[k].location[1]]; });
  const out = cleanLayout(seed, mol.bonds.map((b) => ({ atoms: b.atoms, order: b.type === 4 ? 1 : Math.min(b.type, 3) })), 400);
  let m = normaliseMolecule(withPoints(mol, untangle(mol, out)));
  m = normaliseMolecule(withPoints(m, points(m).map((p) => rotate(p, turnOf(m)))));
  // Every wedge the wrong way: mirrored top to bottom. Some: those centres get two branches swapped.
  if (parities(m).every((s, k) => s !== wanted[k]) && wanted.length) m = withPoints(m, points(m).map((p) => [p[0], -p[1]]));
  const stereo = mol.bonds.filter((b) => b.stereo === 1 || b.stereo === 6);
  parities(m).forEach((s, k) => { if (s !== wanted[k]) m = swapBranches(m, stereo[k].atoms[0], new Set(stereo.map((b) => b.atoms[0]))); });
  if (parities(m).some((s, k) => s !== wanted[k])) throw new Error('wedges cannot keep their meaning');
  return m;
}

// Clean Up's turn (edit.ts getCleanUpRotation), then of it and the turns 60°, 120°… on (which keep hexagons upright and bonds
// on the 30° grid) the widest for its height: naphthalene and biphenyl lie flat rather than diagonal.
function turnOf(m) {
  const all = m.atoms.map((_, i) => i), t0 = getCleanUpRotation(m, all);
  const ring = m.bonds.map((b) => isInCycleWith(m, b.atoms[1], b.atoms[0]));
  const upright = (t) => m.bonds.filter((b, k) => { if (!ring[k]) return false; const d = rotate(sub(points(m)[b.atoms[1]], points(m)[b.atoms[0]]), t); return Math.abs(d[0]) < 0.02; }).length;
  const aspect = (t) => { const ps = points(m).map((p) => rotate(p, t)), xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]); return Math.round(((Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys) + 1e-3)) * 100) / 100; };
  const need = ring.some(Boolean) ? 1 : 0;
  let best = t0, score = [aspect(t0), upright(t0)];
  for (let k = 1; k < 6; k++) {
    const t = t0 + 60 * k;
    if (upright(t) < need) continue;
    const s = [aspect(t), upright(t)];
    if (s[0] > score[0] + 0.05 || (Math.abs(s[0] - score[0]) <= 0.05 && s[1] > score[1])) { best = t; score = s; }
  }
  return best;
}

// Atoms crowding each other: a structure's branches turned over (each side of a chain bond reflected in that bond)
// while that makes it less crowded (atoms closer than 1 that are not bonded or 1,3, and crossing bonds), greedily.
function untangle(mol, pts, movable = () => true) {
  const n = mol.atoms.length, nb = nbrs(mol), near = new Set();
  for (let i = 0; i < n; i++) { near.add(i * n + i); for (const j of nb[i]) { near.add(i * n + j); for (const k of nb[j]) near.add(i * n + k); } }
  const cross = (p, q, r, s) => { const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); return d(p, q, r) * d(p, q, s) < -1e-9 && d(r, s, p) * d(r, s, q) < -1e-9; };
  const cost = (P) => {
    let c = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!near.has(i * n + j)) { const d = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]); if (d < 1) c += (1 - d) ** 2 * 10; }
    for (let a = 0; a < mol.bonds.length; a++) for (let b = a + 1; b < mol.bonds.length; b++) {
      const [i, j] = mol.bonds[a].atoms, [k, l] = mol.bonds[b].atoms;
      if (i === k || i === l || j === k || j === l) continue;
      if (cross(P[i], P[j], P[k], P[l])) c += 1;
    }
    return c;
  };
  // Moves on each chain bond's smaller side: turned over (reflected in the bond; not across a double bond, whose E/Z it
  // would change), or swung round the bond's other atom by 30° or 60° (a bent angle, paid for in the cost).
  const moves = mol.bonds.flatMap((b, k) => {

    const s = side(mol, b.atoms[0], b.atoms[1]);
    if (!s || s.size < 2 && n - s.size < 2) return [];
    const small = s.size <= n - s.size ? s : new Set([...Array(n).keys()].filter((x) => !s.has(x)));
    if (!movable(b, small)) return [];
    const pivot = small.has(b.atoms[1]) ? b.atoms[0] : b.atoms[1], tip = pivot === b.atoms[0] ? b.atoms[1] : b.atoms[0];
    const out = [-60, -30, 30, 60].map((deg) => ({ k, deg, pivot, set: small }));
    if (b.type !== 2 && b.type !== 3 && small.size > 1) out.push({ k, flip: true, pivot, tip, set: small });
    return out;
  });
  const apply = (P, mv) => {
    const o = P[mv.pivot];
    if (mv.flip) { const u = unit(sub(P[mv.tip], o)); return P.map((p, i) => { if (!mv.set.has(i)) return p; const d = sub(p, o), t = 2 * (d[0] * u[0] + d[1] * u[1]); return add(o, sub(mul(u, t), d)); }); }
    return P.map((p, i) => (mv.set.has(i) ? add(o, rotate(sub(p, o), mv.deg)) : p));
  };
  const bend = (B) => [...B.values()].reduce((s, d) => s + (Math.abs(d) / 30) * 0.8, 0);
  const total = (P, B) => cost(P) + bend(B);
  const step = (B, mv) => { if (mv.flip) return B; const C = new Map(B); const d = (C.get(mv.k) ?? 0) + mv.deg; if (d) C.set(mv.k, d); else C.delete(mv.k); return Math.abs(d) > 60 ? null : C; };
  let P = pts.map((p) => [p[0], p[1]]), B = new Map(), c = total(P, B);
  for (let round = 0; round < 30 && cost(P) > 0; round++) {
    let best = null;
    for (const mv of moves) {
      const B1 = step(B, mv);
      if (!B1) continue;
      const Q = apply(P, mv), cq = total(Q, B1);
      if (cq < c - 1e-6 && (!best || cq < best.c - 1e-9)) best = { Q, B: B1, c: cq };
    }
    if (!best) {
      // Stuck: two moves at once (a binaphthyl turned over and its phosphine with it).
      for (const m1 of moves) {
        const B1 = step(B, m1);
        if (!B1) continue;
        const Q1 = apply(P, m1);
        for (const m2 of moves) {
          if (m2.k === m1.k) continue;
          const B2 = step(B1, m2);
          if (!B2) continue;
          const Q = apply(Q1, m2), cq = total(Q, B2);
          if (cq < c - 1e-6 && (!best || cq < best.c - 1e-9)) best = { Q, B: B2, c: cq };
        }
      }
    }
    if (!best) break;
    P = best.Q; B = best.B; c = best.c;
  }
  return P;
}

// The atoms on j's side of the bond c–j (null when the bond is in a ring).
function side(mol, c, j) {
  const nb = nbrs(mol), seen = new Set([j]), todo = [j];
  while (todo.length) for (const x of nb[todo.pop()]) if (x !== c && !seen.has(x)) { seen.add(x); todo.push(x); }
  // A ring: some atom on j's side other than j is bonded to c.
  for (const x of seen) if (x !== j && nb[x].includes(c)) return null;
  return seen;
}

// Inverts the drawn configuration at c: two of its branches (the smallest pair holding no other stereocentre) trade
// places by a reflection in the line halfway between them.
function swapBranches(m, c, centresSet) {
  const nb = nbrs(m)[c], P = points(m);
  let best = null;
  for (let a = 0; a < nb.length; a++) for (let b = a + 1; b < nb.length; b++) {
    const sa = side(m, c, nb[a]), sb = side(m, c, nb[b]);
    if (!sa || !sb || [...sa, ...sb].some((x) => centresSet.has(x))) continue;
    if (!best || sa.size + sb.size < best.size) best = { sa, sb, ja: nb[a], jb: nb[b], size: sa.size + sb.size };
  }
  if (!best) throw new Error('no branches to swap');
  const ua = unit(sub(P[best.ja], P[c])), ub = unit(sub(P[best.jb], P[c])), axis = unit(add(ua, ub));
  const reflect = (p) => { const d = sub(p, P[c]), t = 2 * (d[0] * axis[0] + d[1] * axis[1]); return add(P[c], sub(mul(axis, t), d)); };
  return withPoints(m, P.map((p, i) => (best.sa.has(i) || best.sb.has(i) ? reflect(p) : p)));
}

// ---- π rings in 3D ----

// 3D helpers.
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const unit3 = (a) => mul3(a, 1 / (len3(a) || 1));
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at3 = (p, z = 0) => [p[0], p[1], p[2] ?? z];
// The whole complex tipped towards the viewer about the level axis, once it is built upright (π rings edge on): by this
// much a ring shows as an ellipse 0.45 as deep as wide. One rigid turn, so each ring stays square to its metal's axis
// and the complex keeps its shape when it is turned further in 3D.
const TILT = Math.asin(0.45) / DEG;

// A regular ring of n atoms (bond length 1) round `centre`, square to `normal` (its axis towards the metal, in the
// picture plane): spanning the across axis and the depth, so it is seen edge on until the complex is tipped (TILT). A
// bond is in front (an atom for an odd ring: its back, towards a metal above, a bond, not an atom whose substituent,
// Cp*'s methyl, would run into the metal); of the n ways round, the one that puts substituted atoms (p-cymene's methyl
// and isopropyl, dppf's PPh2) at the sides, the right first. Returns the ring's points, a radial direction per atom
// (unit, for substituents) and the ring's two axes.
function piRing(mol, ringAtoms, centre, normal, turn = 0) {
  const set = new Set(ringAtoms), n = ringAtoms.length, R = 1 / (2 * Math.sin(Math.PI / n));
  const rb = mol.bonds.filter((b) => set.has(b.atoms[0]) && set.has(b.atoms[1]));
  const ringNb = (i) => rb.flatMap((b) => (b.atoms[0] === i ? [b.atoms[1]] : b.atoms[1] === i ? [b.atoms[0]] : [])).sort((x, y) => x - y);
  // The across axis at right angles to the normal, left to right (or upwards); the depth axis towards the viewer.
  const major = unit([normal[1], -normal[0]]), across = major[0] < -1e-9 || (Math.abs(major[0]) < 1e-9 && major[1] < 0) ? mul(major, -1) : major;
  const e1 = [across[0], across[1], 0], e2 = [0, 0, -1];
  const a = Math.min(...ringAtoms), b = ringNb(a)[0];
  const seq = [a];
  for (let p = b, c = a; seq.length < n;) { const nx = ringNb(c).find((x) => x !== p); seq.push(nx); p = c; c = nx; }
  const base = n % 2 ? -90 : -90 - 180 / n, nb = nbrs(mol), out = (i) => nb[i].some((j) => !set.has(j) && !mol.atoms[j].centre);
  const fit = (s) => seq.reduce((t, i, j) => { const c = Math.cos((s - (360 * j) / n) * DEG); return t + (out(i) ? 10 * Math.abs(c) + c : 0); }, 0);
  const start = range(0, n - 1, 1).map((k) => base + turn - (360 * k) / n).reduce((best, s) => (fit(s) > fit(best) + 1e-9 ? s : best));
  const c3 = at3(centre), pts = new Map(), radial = new Map();
  seq.forEach((i, j) => {
    const t = (start - (360 * j) / n) * DEG, r = add3(mul3(e1, Math.cos(t)), mul3(e2, Math.sin(t)));
    pts.set(i, add3(c3, mul3(r, R)));
    radial.set(i, r);
  });
  return { pts, radial, e1, e2 };
}

// The centre atom bonded to `metal` for each η ring: its ring atoms.
const centres = (mol) => mol.atoms.map((a, i) => (a.centre ? i : -1)).filter((i) => i >= 0);

// A π ring with its centre atom at `centre`; substituents radial, in the ring's plane (an isopropyl's two methyls at
// ±60° from its ring bond, also in that plane).
function placeRing(mol, P, c, centre, normal, turn = 0) {
  const { pts, radial, e1, e2 } = piRing(mol, mol.atoms[c].centre.atoms, centre, normal, turn);
  P[c] = at3(centre);
  for (const [i, p] of pts) P[i] = p;
  const nb = nbrs(mol), ring = new Set(mol.atoms[c].centre.atoms);
  for (const i of ring) for (const j of nb[i]) if (!ring.has(j) && j !== c && !P[j]) {
    const r = radial.get(i), phi = Math.atan2(dot3(r, e2), dot3(r, e1));
    P[j] = add3(P[i], r);
    const rest = nb[j].filter((x) => x !== i && !P[x]);
    rest.forEach((x, q) => { const t = phi + (rest.length === 1 || !q ? 60 : -60) * DEG; P[x] = add3(P[j], add3(mul3(e1, Math.cos(t)), mul3(e2, Math.sin(t)))); });
  }
}
// The ring bonds of a π ligand plain: no bold front, no wedges (the depth is real now).
function plainRings(mol) {
  const inRing = (b) => mol.atoms.some((a) => a.centre && b.atoms.every((i) => a.centre.atoms.includes(i)));
  return { ...mol, bonds: mol.bonds.map((b) => { if (!inRing(b)) return b; const { display: _, stereo: __, ...rest } = b; return rest; }) };
}

// ---- 3D builds: relaxed, then the view chosen ----

// Points moved until each listed pair is at its distance (bonds 1, angles as 1–3 distances, …) and no two other atoms
// are nearer than `near`: plain gradient steps on the squared misfits, from a starting guess.
function relax(X, pairs, near = 1.5, steps = 4000) {
  const pts = X.map((p) => [...p]), n = pts.length, listed = new Set(pairs.map(([i, j]) => `${Math.min(i, j)} ${Math.max(i, j)}`));
  for (let s = 0; s < steps; s++) {
    const move = pts.map(() => [0, 0, 0]);
    const pull = (i, j, want, w) => {
      const d = sub3(pts[j], pts[i]), l = len3(d) || 1e-6, f = (w * (l - want)) / l;
      move[i] = add3(move[i], mul3(d, f)); move[j] = sub3(move[j], mul3(d, f));
    };
    for (const [i, j, want, w = 1] of pairs) pull(i, j, want, w);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!listed.has(`${i} ${j}`) && len3(sub3(pts[i], pts[j])) < near) pull(i, j, near, 0.3);
    for (let i = 0; i < n; i++) pts[i] = add3(pts[i], mul3(move[i], 0.04));
  }
  return pts;
}
// Bonds of length 1 and each angle as wanted: 120° at an atom in a double bond, 109.5° at any other.
function shapePairs(mol, extra = []) {
  const nb = nbrs(mol), sp2 = new Set(mol.bonds.filter((b) => b.type === 2).flatMap((b) => b.atoms));
  const pairs = mol.bonds.map((b) => [b.atoms[0], b.atoms[1], 1, 4]); // bonds held firmer than angles
  nb.forEach((l, c) => { for (let p = 0; p < l.length; p++) for (let q = p + 1; q < l.length; q++) pairs.push([l[p], l[q], 2 * Math.sin(((sp2.has(c) ? 120 : 109.47) * DEG) / 2)]); });
  return [...pairs, ...extra];
}
// Points turned about y by a, then tipped about x by t (degrees).
function turned(X, a, t) {
  const ca = Math.cos(a * DEG), sa = Math.sin(a * DEG), ct = Math.cos(t * DEG), st = Math.sin(t * DEG);
  return X.map(([x, y, z]) => { const x1 = x * ca + z * sa, z1 = -x * sa + z * ca; return [x1, y * ct - z1 * st, y * st + z1 * ct]; });
}
// Of the views turned by a (over `spins`) and tipped by t (over `tilts`), the one whose picture keeps atoms that are not
// bonded farthest apart and no bond seen nearly end on.
function bestView(mol, X, spins, tilts) {
  const nb = nbrs(mol);
  let best = null;
  for (const a of spins) for (const t of tilts) {
    const R = turned(X, a, t), d = (i, j) => Math.hypot(R[i][0] - R[j][0], R[i][1] - R[j][1]);
    let near = Infinity;
    for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) if (!nb[i].includes(j)) near = Math.min(near, d(i, j));
    const score = Math.min(near, 1.2 * Math.min(...mol.bonds.map((b) => d(...b.atoms))));
    if (!best || score > best.score + 1e-9) best = { R, score };
  }
  return best.R;
}
const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, k) => from + k * step);
// Points framed so `up` points up (+y) and `right` (made square to it) to the right.
function framed(X, up, right) {
  const y = unit3(up), x = unit3(sub3(right, mul3(y, dot3(right, y)))), z = cross3(x, y);
  return X.map((p) => [dot3(p, x), dot3(p, y), dot3(p, z)]);
}
const mean3 = (X, ids) => mul3(ids.reduce((s, i) => add3(s, X[i]), [0, 0, 0]), 1 / ids.length);

// ---- Builders for the complexes and the ligands drawn in perspective ----

// Metallocenes, Cp*/arene half-sandwiches: the metal (atom 0) and its rings, built upright (rings edge on, square to
// their axis through the metal), then the whole complex tipped towards the viewer (TILT). A ring's centre is
// 1/cos(TILT) from the metal (1.12 bond lengths, near ferrocene's Fe–Cp against C–C), so it shows one bond length away.
function sandwich(mol, o = {}) {
  const P = new Array(mol.atoms.length), cs = centres(mol), k = 1 / Math.cos(TILT * DEG);
  P[0] = [0, 0, 0];
  if (cs.length === 2 && !o.bent) {
    placeRing(mol, P, cs[0], [0, -k], [0, 1]);
    placeRing(mol, P, cs[1], [0, k], [0, -1]);
  } else if (cs.length === 2) {
    // Bent metallocene: the rings up and down on the left, the two other ligands on the right; each ring turned 18°
    // (mirror images), half way between an atom and a bond in front, so tipped no ring bond is seen end on.
    const d = 1.3, a = 130;
    placeRing(mol, P, cs[0], mul(dir(-a), d), dir(180 - a), 18);
    placeRing(mol, P, cs[1], mul(dir(a), d), dir(a - 180), -18);
    const rest = nbrs(mol)[0].filter((j) => !P[j]).sort((x, y) => x - y);
    rest.forEach((j, q) => { P[j] = at3(dir(q ? -35 : 35)); });
  } else {
    // Half-sandwich: the ring above the metal (o.below: below it, the metal on top).
    const up = o.below ? -1 : 1;
    placeRing(mol, P, cs[0], [0, up * k], [0, -up]);
    const rest = nbrs(mol)[0].filter((j) => !P[j]).sort((x, y) => x - y);
    // Three carbonyls under Cr: a piano stool, 55° off the axis and 120° apart round it, one in front; each C≡O straight
    // on. Other numbers of ligands fanned out below in the picture's plane.
    const legs = rest.length === 3
      ? [90, 210, 330].map((phi) => [Math.sin(55 * DEG) * Math.cos(phi * DEG), -Math.cos(55 * DEG), Math.sin(55 * DEG) * Math.sin(phi * DEG)])
      : rest.map((_, q) => at3(dir(-90 - 40 * (rest.length - 1) + 80 * q)));
    rest.forEach((j, q) => {
      P[j] = legs[q];
      for (const x of nbrs(mol)[j]) if (!P[x]) P[x] = mul3(legs[q], 2);
    });
  }
  return finish(plainRings(mol), turned(P.map((p) => at3(p)), 0, TILT));
}

// A regular hexagon hung on atom `ipso` at `at`, its middle one bond further along `way`; from ipso round the ring
// clockwise, its lower-numbered ring neighbour first. Returns the ring atoms in that order.
function hexagonOn(mol, P, ipso, at, way) {
  const nb = nbrs(mol), inRing = (x) => !P[x] && isInCycleWith(mol, x, ipso);
  const seq = [ipso, nb[ipso].filter(inRing).sort((x, y) => x - y)[0]];
  while (seq.length < 6) seq.push(nb[seq[seq.length - 1]].find((x) => x !== seq[seq.length - 2] && inRing(x)));
  const centre = add(at, way), a0 = Math.atan2(-way[1], -way[0]) / DEG;
  seq.forEach((i, j) => { P[i] = add(centre, dir(a0 - 60 * j)); });
  return seq;
}
// True when x lies on a ring through `a` (a path back to a without the bond a–x).
function isInCycleWith(mol, x, a) {
  const nb = nbrs(mol), seen = new Set([a, x]), todo = [x];
  while (todo.length) { const c = todo.pop(); for (const y of nb[c]) { if (y === a && c !== x) return true; if (!seen.has(y)) { seen.add(y); todo.push(y); } } }
  return false;
}

// T-shaped / square-planar Pd(Ph): the phosphine left, the halide right, the phenyl below.
function palladiumPhenyl(mol) {
  const P = new Array(mol.atoms.length);
  P[0] = [0, 0]; P[1] = [-1, 0]; P[2] = [1, 0]; P[3] = [0, -1];
  hexagonOn(mol, P, 3, [0, -1], [0, -1]);
  return finish(mol, P);
}

// An η3 allyl: its centre atom at `centre`, the allyl's middle carbon pointing along `out`, its ends across.
function allyl(mol, P, c, centre, out) {
  const [a, m, b] = (() => { const at = mol.atoms[c].centre.atoms, nb = nbrs(mol); const mid = at.find((i) => nb[i].filter((j) => at.includes(j)).length === 2); const ends = at.filter((i) => i !== mid).sort((x, y) => x - y); return [ends[0], mid, ends[1]]; })();
  const across = [-out[1], out[0]]; // left of out
  // Ends at ±0.866 across, the middle 0.5 further out; the centre is their mean.
  const base = sub(centre, mul(out, 0.5 / 3));
  P[c] = centre;
  P[a] = add(base, mul(across, -0.866));
  P[b] = add(base, mul(across, 0.866));
  P[m] = add(base, mul(out, 0.5));
}

function allylDimer(mol) {
  const P = new Array(mol.atoms.length), s = Math.SQRT1_2;
  P[0] = [0, 0]; P[1] = [2 * s, 0]; P[2] = [s, s]; P[3] = [s, -s];
  const [c1, c2] = centres(mol);
  allyl(mol, P, c1, [-1, 0], [-1, 0]);
  allyl(mol, P, c2, [2 * s + 1, 0], [1, 0]);
  return finish(mol, P);
}

function allylPdClP(mol) {
  const P = new Array(mol.atoms.length);
  P[0] = [0, 0];
  allyl(mol, P, centres(mol)[0], [0, 1], [0, 1]);
  const rest = nbrs(mol)[0].filter((j) => !P[j]).sort((x, y) => x - y);
  P[rest[0]] = dir(210); P[rest[1]] = dir(330);
  return finish(mol, P);
}

// An NHC complex: the carbene ligand laid out as an organic structure with its carbene carbon's free direction pointing
// right, the metal one bond further on, then the metal's other ligands round it.
function nhcComplex(mol, o) {
  const pd = mol.atoms.findIndex((a) => a.label === 'Pd'), nb = nbrs(mol);
  const carbene = nb[pd].find((j) => mol.atoms[j].label === 'C' && nb[j].filter((x) => mol.atoms[x].label === 'N').length === 2);
  // The carbene's ligand: everything reached from the carbene without passing the metal; carbene first.
  const lig = [carbene];
  for (let q = 0; q < lig.length; q++) for (const j of nb[lig[q]]) if (j !== pd && !lig.includes(j)) lig.push(j);
  const local = new Map(lig.map((i, k) => [i, k]));
  const sub_ = { atoms: lig.map((i) => ({ ...mol.atoms[i] })), bonds: mol.bonds.filter((b) => local.has(b.atoms[0]) && local.has(b.atoms[1])).map((b) => ({ ...b, atoms: [local.get(b.atoms[0]), local.get(b.atoms[1])] })) };
  const m = organic(sub_);
  const lp = points(m), c0 = lp[0], ns = nbrs(sub_)[0].map((k) => lp[k]);
  const free = unit(sub(c0, mul(add(ns[0], ns[1]), 0.5)));
  const turn = -Math.atan2(free[1], free[0]) / DEG;
  const P = new Array(mol.atoms.length);
  lig.forEach((i, k) => { P[i] = rotate(sub(lp[k], c0), turn); });
  P[pd] = [1, 0];
  o(P, pd);
  // The ligand's aryls turned (round their N) where they crowd the metal's other ligands; the metal's bonds stay.
  const metalSide = new Set([pd, ...nb[pd].filter((j) => !lig.includes(j))]);
  P.splice(0, P.length, ...untangle(mol, P, (b, moved) => [...moved].every((i) => lig.includes(i)) && !metalSide.has(b.atoms[0]) && !metalSide.has(b.atoms[1])));
  return finish(mol, P);
}

function peppsi(mol) {
  return nhcComplex(mol, (P, pd) => {
    const nb = nbrs(mol), rest = nb[pd].filter((j) => !P[j]);
    const cls = rest.filter((j) => mol.atoms[j].label === 'Cl').sort((x, y) => x - y), n = rest.find((j) => mol.atoms[j].label === 'N');
    P[cls[0]] = [1, 1]; P[cls[1]] = [1, -1]; P[n] = [2, 0];
    const seq = hexagonOn(mol, P, n, [2, 0], [1, 0]);
    for (const i of seq) for (const j of nb[i]) if (!P[j]) P[j] = add(P[i], unit(sub(P[i], [3, 0])));
  });
}

function imesPdAllyl(mol) {
  return nhcComplex(mol, (P, pd) => {
    const rest = nbrs(mol)[pd].filter((j) => !P[j]);
    const cl = rest.find((j) => mol.atoms[j].label === 'Cl'), c = rest.find((j) => mol.atoms[j].centre);
    // Cl below, the allyl across from the carbene (its centre one bond on, its middle carbon pointing away).
    P[cl] = [1, -1];
    allyl(mol, P, c, [2, 0], [1, 0]);
  });
}

// Tetrahedral metal with four ligands, in 3D: two up left and up right, one down in front, one down behind (the ligands
// in the order of their numbers); carbonyls straight on. Turned 25° and tipped 12° so the two below part; plain bonds
// (the depth is real, no wedges).
function tetrahedral(mol) {
  const nb = nbrs(mol), s = Math.sqrt(2 / 3), c = Math.sqrt(1 / 3);
  const ligands = nb[0].sort((x, y) => x - y), dirs = [[-s, c, 0], [s, c, 0], [0, -c, s], [0, -c, -s]];
  const X = new Array(mol.atoms.length);
  X[0] = [0, 0, 0];
  ligands.forEach((j, q) => { X[j] = dirs[q]; for (const x of nb[j]) if (!X[x]) X[x] = mul3(dirs[q], 2); });
  const P = turned(X, 25, 12); // a fixed view: seen straight down an axis of its own, a tetrahedron reads as square planar
  return finish({ ...mol, bonds: mol.bonds.map(({ stereo: _, ...b }) => b) }, P);
}

// Rh2(OAc)4: the paddlewheel built in 3D (Rh–Rh upright, each acetate a regular pentagon on it, four at 90°), turned
// and tilted so all four show, projected; depth kept as z so Clean Up leaves the perspective alone.
function paddlewheel(mol) {
  const X = new Array(mol.atoms.length), nb = nbrs(mol);
  X[0] = [0, 0.5, 0]; X[1] = [0, -0.5, 0];
  // Each acetate: the O on Rh0, the O on Rh1, the carboxyl C, the methyl.
  const os = nb[0].filter((j) => j !== 1).sort((x, y) => x - y);
  os.forEach((oa, q) => {
    const c = nb[oa].find((x) => x !== 0), ob = nb[c].find((x) => x !== oa && nb[x].includes(1)), me = nb[c].find((x) => x !== oa && x !== ob);
    const phi = 90 * q * DEG, at = (r, y) => [r * Math.cos(phi), y, r * Math.sin(phi)];
    const r1 = Math.cos(18 * DEG), y1 = 0.5 + Math.sin(18 * DEG), r2 = r1 + Math.sin(36 * DEG);
    X[oa] = at(r1, y1); X[ob] = at(r1, -y1); X[c] = at(r2, 0); X[me] = at(r2 + 1, 0);
  });
  // The view: turned round the Rh–Rh axis by a, then tilted towards the viewer by t (5° grid); bonds stay length 1 in 3D.
  return finish(mol, bestView(mol, X, range(0, 85, 5), range(0, 60, 5)));
}

// cod in 3D as it sits on a metal: a tub, both C=C below and parallel (ring order 0=1-2-3-4=5-6-7-0; the two C=C
// cis about each other). Relaxed to bonds of length 1 and its angles, framed with the C=C at the bottom (the metal's
// side), the one C=C on the left and the other on the right, then tipped 50° towards the viewer: the tub from the
// side and above, its C=C as the two legs.
function cod(mol) {
  const guess = [[-1.2, 0, 0.5], [-1.2, 0, -0.5], [-0.5, 0.7, -1.1], [0.5, 0.7, -1.1], [1.2, 0, -0.5], [1.2, 0, 0.5], [0.5, 0.7, 1.1], [-0.5, 0.7, 1.1]];
  const X = relax(guess, shapePairs(mol, [[7, 2, 2], [3, 6, 2]]));
  const F = framed(X, sub3(mean3(X, [2, 3, 6, 7]), mean3(X, [0, 1, 4, 5])), sub3(mean3(X, [4, 5]), mean3(X, [0, 1])));
  return finish(mol, turned(F, 0, 50));
}

// nbd in 3D: bridgeheads 0 and 3, C=C 1=2 and 4=5 below, the CH2 bridge 6 above; relaxed, then seen from 70° above:
// the bridge over the middle, one C=C at the top and one at the bottom of the picture.
function nbd(mol) {
  const guess = [[-1.1, 0, 0], [-0.5, -0.6, 0.8], [0.5, -0.6, 0.8], [1.1, 0, 0], [0.5, -0.6, -0.8], [-0.5, -0.6, -0.8], [0, 0.8, 0]];
  const X = relax(guess, shapePairs(mol), 1.4);
  const F = framed(X, sub3(X[6], mean3(X, [1, 2, 4, 5])), sub3(X[3], X[0]));
  return finish(mol, turned(F, 0, 70));
}

// Ferrocene with substituents (dppf): the sandwich, the PPh2 labels radial.
const dppf = (mol) => sandwich(mol);

// Points into the molecule (each [x, y] or [x, y, z]), centred on the middle of its extent.
function finish(mol, P, Z) {
  if (P.length !== mol.atoms.length || P.some((p) => !p)) throw new Error('an atom was not placed');
  return normaliseKeep(withPoints(mol, P, Z ?? P.map((p) => p[2] ?? 0)));
}
// Centred like normalise, but not scaled (builders already draw in bond lengths; their η bonds are not 1); the depth
// centred on its middle too.
function normaliseKeep(m) {
  const mid = (k) => { const v = m.atoms.map((a) => a.location[k]); return (Math.min(...v) + Math.max(...v)) / 2; };
  const [cx, cy, cz] = [mid(0), mid(1), mid(2)];
  return { ...m, atoms: m.atoms.map((a) => ({ ...a, location: [a.location[0] - cx, a.location[1] - cy, a.location[2] - cz] })) };
}

const BUILDERS = {
  'Ferrocene': (m) => sandwich(m),
  'Cp2ZrCl2': (m) => sandwich(m, { bent: true }),
  'Cp*M': (m) => sandwich(m, { below: true }),
  '(η6-Benzene)M': (m) => sandwich(m),
  '(η6-p-Cymene)M': (m) => sandwich(m),
  '(Benzene)Cr(CO)3': (m) => sandwich(m),
  '(tBu3P)Pd(Ph)Br': palladiumPhenyl,
  '(Cy3P)Pd(Ph)Cl': palladiumPhenyl,
  '(tBu3P)Pd(Ph)X': palladiumPhenyl,
  '[(η3-Allyl)PdCl]2': allylDimer,
  '(η3-Allyl)PdCl(PPh3)': allylPdClP,
  'PEPPSI-IPr': peppsi,
  '(IMes)Pd(η3-allyl)Cl': imesPdAllyl,
  'NiCl2(PPh3)2 (tetrahedral)': tetrahedral,
  'Ni(CO)4': tetrahedral,
  'Rh2(OAc)4': paddlewheel,
  'dppf': dppf,
  'cod': cod,
  'nbd': nbd,
};

const r3 = (x) => { const v = Math.round(x * 1000) / 1000; return Object.is(v, -0) ? 0 : v; };
const out = library.map((cat) => ({
  ...cat,
  items: cat.items.map((item) => {
    const chem = { atoms: item.mol.atoms.map((a) => ({ ...a })), bonds: item.mol.bonds.map((b) => ({ ...b })) };
    let built;
    try { built = (BUILDERS[item.name] ?? ((m) => organic(m)))(chem); } catch (e) { throw new Error(`${item.name}: ${e.message}`); }
    const atoms = item.mol.atoms.map((a, i) => ({ ...a, location: built.atoms[i].location.map(r3) }));
    // A builder may take a bond's bold or wedge off (a π ring or metal in real 3D); nothing else of the bonds changes.
    const bonds = item.mol.bonds.map((b, k) => { const n = built.bonds[k], out = { ...b }; for (const f of ['display', 'stereo']) if (!(f in n)) delete out[f]; return out; });
    return { ...item, mol: { ...item.mol, atoms, bonds } };
  }),
}));
writeFileSync(FILE, JSON.stringify(out));
console.log(`templates: ${out.reduce((s, c) => s + c.items.length, 0)} items written to src/templates.json`);
