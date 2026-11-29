// Our own 2D structure clean-up. It keeps the drawing's arrangement (which side a branch is on, E/Z of double bonds,
// where substituents sit on rings, rough orientation) and makes the geometry regular: bonds of length 1, 120° angles,
// linear sp atoms, rings as regular polygons, fused rings sharing edges.
//
// Steps: ring perception (SSSR); every ring system is built once in its own frame from regular polygons (bridged
// systems that polygons cannot express keep the drawn shape, relaxed); then the molecule is grown outwards from the
// largest ring system (or the busiest atom), choosing every angle's side from the drawn coordinates; a short
// deterministic relaxation removes atom clashes; finally each fragment is rotated and moved back onto the drawing.

type Pt = [number, number];
interface LayoutBond { readonly atoms: readonly [number, number]; readonly order: number }
interface Con { i: number; j: number; d: number; w: number }
interface Fit { c: number; s: number; ax: number; ay: number; bx: number; by: number; rms: number }

const TAU = 2 * Math.PI;
const SIDE_TOLERANCE = (10 * Math.PI) / 180;
const CLASH = 0.9;

// Puts an angle into [0, 2π).
function norm(a: number): number {
  a %= TAU;
  return a < 0 ? a + TAU : a;
}

// One number for an unordered atom pair.
function key(i: number, j: number, n: number): number {
  return i < j ? i * n + j : j * n + i;
}

// Milliseconds from some fixed point, for the time budget.
function clock(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// Median of a list of numbers (0 when empty).
function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

// Best rotation and translation (no mirroring, no scaling) taking src onto dst, and the remaining RMS distance.
function kabsch(src: Pt[], dst: Pt[]): Fit {
  const m = src.length;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (let k = 0; k < m; k++) { ax += src[k][0]; ay += src[k][1]; bx += dst[k][0]; by += dst[k][1]; }
  ax /= m; ay /= m; bx /= m; by /= m;
  let dot = 0, crs = 0;
  for (let k = 0; k < m; k++) {
    const px = src[k][0] - ax, py = src[k][1] - ay, qx = dst[k][0] - bx, qy = dst[k][1] - by;
    dot += px * qx + py * qy;
    crs += px * qy - py * qx;
  }
  const t = dot === 0 && crs === 0 ? 0 : Math.atan2(crs, dot);
  const f: Fit = { c: Math.cos(t), s: Math.sin(t), ax, ay, bx, by, rms: 0 };
  let e = 0;
  for (let k = 0; k < m; k++) {
    const p = applyFit(f, src[k][0], src[k][1]);
    e += (p[0] - dst[k][0]) ** 2 + (p[1] - dst[k][1]) ** 2;
  }
  f.rms = Math.sqrt(e / Math.max(1, m));
  return f;
}

// Applies a fit from kabsch() to one point.
function applyFit(f: Fit, x: number, y: number): Pt {
  const dx = x - f.ax, dy = y - f.ay;
  return [f.c * dx - f.s * dy + f.bx, f.s * dx + f.c * dy + f.by];
}

// The largest empty angular sector between the given directions: its start angle and its size.
function largestGap(angles: number[]): { start: number; size: number } {
  if (angles.length === 0) return { start: 0, size: TAU };
  if (angles.length === 1) return { start: angles[0], size: TAU };
  const a = angles.map(norm).sort((p, q) => p - q);
  let start = a[a.length - 1], size = a[0] + TAU - a[a.length - 1];
  for (let k = 0; k + 1 < a.length; k++) if (a[k + 1] - a[k] > size + 1e-9) { start = a[k]; size = a[k + 1] - a[k]; }
  return { start, size };
}

// Cleans up a 2D structure drawing; returns the input points unchanged when anything goes wrong.
export function cleanLayout(points: readonly (readonly number[])[], bonds: readonly { atoms: readonly [number, number]; order: number }[], ms: number): [number, number][] {
  const inp: Pt[] = points.map(p => [Number(p[0]), Number(p[1])]);
  const unchanged = (): [number, number][] => inp.map(p => [p[0], p[1]]);
  if (!inp.length) return [];
  try {
    return clean(inp, bonds, Number.isFinite(ms) && ms > 0 ? ms : 100) ?? unchanged();
  } catch {
    return unchanged();
  }
}

// The whole clean-up; null on failure.
function clean(inp: Pt[], bonds: readonly LayoutBond[], ms: number): Pt[] | null {
  const n = inp.length;
  if (inp.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;

  // Neighbour lists and bond orders (duplicates merged, self-bonds and stacked bonded atoms refused).
  const nbr: number[][] = Array.from({ length: n }, () => []);
  const ord = new Map<number, number>();
  for (const b of bonds) {
    const i = b.atoms[0], j = b.atoms[1];
    if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= n || j >= n || i === j) return null;
    const k = key(i, j, n), o = Number(b.order) || 1, old = ord.get(k);
    if (old !== undefined) { if (o > old) ord.set(k, o); continue; }
    if (Math.hypot(inp[i][0] - inp[j][0], inp[i][1] - inp[j][1]) < 1e-6) return null;
    ord.set(k, o);
    nbr[i].push(j);
    nbr[j].push(i);
  }
  for (const l of nbr) l.sort((a, b) => a - b);
  const order = (i: number, j: number): number => ord.get(key(i, j, n)) ?? 0;

  // Connected fragments.
  const comp = new Int32Array(n).fill(-1);
  const comps: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const list = [s];
    comp[s] = comps.length;
    for (let q = 0; q < list.length; q++) for (const v of nbr[list[q]]) if (comp[v] < 0) { comp[v] = comps.length; list.push(v); }
    comps.push(list);
  }

  // The drawing in bond-length units, per fragment.
  const scale = comps.map(list => {
    const lens: number[] = [];
    for (const a of list) for (const b of nbr[a]) if (a < b) lens.push(Math.hypot(inp[a][0] - inp[b][0], inp[a][1] - inp[b][1]));
    const m = median(lens);
    return m > 1e-9 ? m : 1;
  });
  const sx = new Float64Array(n), sy = new Float64Array(n);
  for (let a = 0; a < n; a++) { sx[a] = inp[a][0] / scale[comp[a]]; sy[a] = inp[a][1] / scale[comp[a]]; }
  const inAng = (c: number, u: number): number => Math.atan2(sy[u] - sy[c], sx[u] - sx[c]);

  // Atoms drawn straight: a triple bond or two double bonds (allenes, CO2) at a two-neighbour atom.
  const linear = new Uint8Array(n);
  for (let a = 0; a < n; a++) {
    if (nbr[a].length !== 2) continue;
    const o1 = order(a, nbr[a][0]), o2 = order(a, nbr[a][1]);
    if (o1 === 3 || o2 === 3 || (o1 === 2 && o2 === 2)) linear[a] = 1;
  }

  // Bridges (bonds in no ring), found with Tarjan's low-link numbers, iteratively.
  const disc = new Int32Array(n).fill(-1), low = new Int32Array(n);
  const bridge = new Set<number>();
  let time = 0;
  for (let s = 0; s < n; s++) {
    if (disc[s] >= 0) continue;
    disc[s] = low[s] = time++;
    const stack: [number, number, number][] = [[s, -1, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1], v = top[0], p = top[1];
      if (top[2] < nbr[v].length) {
        const w = nbr[v][top[2]++];
        if (w === p) continue;
        if (disc[w] < 0) { disc[w] = low[w] = time++; stack.push([w, v, 0]); }
        else if (disc[w] < low[v]) low[v] = disc[w];
      } else {
        stack.pop();
        if (p >= 0) {
          if (low[v] < low[p]) low[p] = low[v];
          if (low[v] > disc[p]) bridge.add(key(v, p, n));
        }
      }
    }
  }

  // Ring systems: atoms joined by ring bonds (fused, bridged and spiro rings form one system).
  const rn: number[][] = nbr.map((l, a) => l.filter(b => !bridge.has(key(a, b, n))));
  const sys = new Int32Array(n).fill(-1);
  const systems: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (sys[s] >= 0 || !rn[s].length) continue;
    const list = [s];
    sys[s] = systems.length;
    for (let q = 0; q < list.length; q++) for (const v of rn[list[q]]) if (sys[v] < 0) { sys[v] = systems.length; list.push(v); }
    systems.push(list);
  }

  // Pairs that never repel: bonded and 1,3 pairs.
  const excl = new Set<number>();
  for (let c = 0; c < n; c++) {
    const l = nbr[c];
    for (let p = 0; p < l.length; p++) {
      excl.add(key(c, l[p], n));
      for (let q = p + 1; q < l.length; q++) excl.add(key(l[p], l[q], n));
    }
  }

  const deadline = (): number => clock() + ms;

  // Template coordinates of every ring system, in its own frame.
  const tx = new Float64Array(n), ty = new Float64Array(n), tp = new Uint8Array(n);

  // Shortest path from a to b over ring bonds, not using the bond a–b itself.
  function ringPath(a: number, b: number): number[] | null {
    const prev = new Map<number, number>([[a, -1]]);
    const q = [a];
    for (let h = 0; h < q.length; h++) {
      const v = q[h];
      for (const w of rn[v]) {
        if (prev.has(w) || (v === a && w === b)) continue;
        prev.set(w, v);
        if (w === b) {
          const path = [b];
          for (let x = v; x >= 0; x = prev.get(x)!) path.push(x);
          return path.reverse();
        }
        q.push(w);
      }
    }
    return null;
  }

  // Smallest set of smallest rings of one ring system (atoms in ring order), or null.
  function sssr(atoms: number[]): number[][] | null {
    const eIdx = new Map<number, number>();
    for (const a of atoms) for (const b of rn[a]) if (a < b) eIdx.set(key(a, b, n), eIdx.size);
    const need = eIdx.size - atoms.length + 1, words = (eIdx.size + 31) >> 5;
    const toVec = (cyc: number[]): Uint32Array => {
      const v = new Uint32Array(words);
      for (let k = 0; k < cyc.length; k++) {
        const e = eIdx.get(key(cyc[k], cyc[(k + 1) % cyc.length], n))!;
        v[e >> 5] ^= 1 << (e & 31);
      }
      return v;
    };
    const pick = (cands: number[][]): number[][] => {
      const seen = new Set<string>();
      const uniq = cands.filter(c => {
        const k = [...c].sort((p, q) => p - q).join(',');
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).sort((p, q) => p.length - q.length);
      const basis: { v: Uint32Array; pivot: number }[] = [];
      const rings: number[][] = [];
      for (const c of uniq) {
        if (rings.length >= need) break;
        const v = toVec(c);
        for (const r of basis) if (v[r.pivot >> 5] & (1 << (r.pivot & 31))) for (let w = 0; w < words; w++) v[w] ^= r.v[w];
        let pivot = -1;
        for (let w = 0; w < words && pivot < 0; w++) if (v[w]) pivot = w * 32 + (31 - Math.clz32(v[w] & -v[w]));
        if (pivot < 0) continue;
        basis.push({ v, pivot });
        rings.push(c);
      }
      return rings;
    };
    const cands: number[][] = [];
    for (const a of atoms) for (const b of rn[a]) if (a < b) { const p = ringPath(a, b); if (p) cands.push(p); }
    let rings = pick(cands);
    if (rings.length < need && atoms.length <= 300) {
      // Horton's candidates: shortest paths from every atom to both ends of every bond.
      for (const r of atoms) {
        const prev = new Map<number, number>([[r, -1]]);
        const q = [r];
        for (let h = 0; h < q.length; h++) for (const w of rn[q[h]]) if (!prev.has(w)) { prev.set(w, q[h]); q.push(w); }
        const toRoot = (x: number): number[] => { const p: number[] = []; for (; x >= 0; x = prev.get(x)!) p.push(x); return p; };
        for (const a of atoms) for (const b of rn[a]) {
          if (a > b || prev.get(a) === b || prev.get(b) === a) continue;
          const pa = toRoot(a), pb = toRoot(b), set = new Set(pa);
          if (pb.some(x => x !== r && set.has(x))) continue;
          cands.push([...pa.reverse(), ...pb.slice(0, -1)]);
        }
      }
      rings = pick(cands);
    }
    return rings.length === need ? rings : null;
  }

  // Sign of the drawn winding of a ring: +1 anticlockwise, -1 clockwise.
  function winding(cyc: number[]): number {
    let a = 0;
    for (let k = 0; k < cyc.length; k++) {
      const p = cyc[k], q = cyc[(k + 1) % cyc.length];
      a += sx[p] * sy[q] - sx[q] * sy[p];
    }
    return a < 0 ? -1 : 1;
  }

  // Builds a ring system from regular polygons: fused rings share an edge, spiro rings an atom, peri-fused rings
  // fit onto their placed atoms. False when the system is bridged in a way polygons cannot express.
  function buildFused(rings: number[][]): boolean {
    const m = rings.length;
    const placedList: number[] = [];
    const put = (a: number, x: number, y: number): void => { tx[a] = x; ty[a] = y; tp[a] = 1; placedList.push(a); };
    const crowd = (pts: Pt[]): number => {
      let s = 0;
      for (const p of pts) for (const a of placedList) s += 1 / ((tx[a] - p[0]) ** 2 + (ty[a] - p[1]) ** 2 + 0.05);
      return s;
    };
    const shares = rings.map((r, i) => rings.reduce((acc, q, j) => acc + (i !== j && q.filter(a => r.includes(a)).length >= 2 ? 1 : 0), 0));
    let first = 0;
    for (let i = 1; i < m; i++) {
      const d = shares[i] - shares[first];
      if (d > 0 || (d === 0 && Math.abs(rings[i].length - 6) < Math.abs(rings[first].length - 6))) first = i;
    }
    {
      const r = rings[first], L = r.length, R = 1 / (2 * Math.sin(Math.PI / L)), w = winding(r);
      r.forEach((a, k) => put(a, R * Math.cos((w * k * TAU) / L), R * Math.sin((w * k * TAU) / L)));
    }
    const done = new Uint8Array(m);
    done[first] = 1;
    for (;;) {
      let best = -1, bestK = 0;
      for (let i = 0; i < m; i++) {
        if (done[i]) continue;
        const k = rings[i].reduce((acc, a) => acc + tp[a], 0);
        if (k === rings[i].length) { done[i] = 1; continue; }
        if (k > bestK) { best = i; bestK = k; }
      }
      if (best < 0) return done.every(Boolean);
      const ring = rings[best], L = ring.length;
      let start = -1, runs = 0;
      for (let k = 0; k < L; k++) if (tp[ring[k]] && !tp[ring[(k + L - 1) % L]]) { runs++; start = k; }
      if (runs !== 1) return false;
      const cyc = ring.slice(start).concat(ring.slice(0, start));
      const R = 1 / (2 * Math.sin(Math.PI / L));
      if (bestK === 1) {
        // Spiro: the new ring goes into the widest gap at the shared atom, with its drawn winding.
        const s = cyc[0];
        const gap = largestGap(rn[s].filter(v => tp[v]).map(v => Math.atan2(ty[v] - ty[s], tx[v] - tx[s])));
        const dir = gap.start + gap.size / 2, cx = tx[s] + R * Math.cos(dir), cy = ty[s] + R * Math.sin(dir);
        const w = winding(cyc), th = dir + Math.PI;
        for (let k = 1; k < L; k++) put(cyc[k], cx + R * Math.cos(th + (w * k * TAU) / L), cy + R * Math.sin(th + (w * k * TAU) / L));
      } else if (bestK === 2) {
        // Fused: a regular polygon on the shared edge, on the less crowded side.
        const p0: Pt = [tx[cyc[0]], ty[cyc[0]]], p1: Pt = [tx[cyc[1]], ty[cyc[1]]];
        const ex = p1[0] - p0[0], ey = p1[1] - p0[1], len = Math.hypot(ex, ey) || 1;
        const apo = len / (2 * Math.tan(Math.PI / L)), rad = len / (2 * Math.sin(Math.PI / L));
        let bestPts: Pt[] | null = null, bestScore = Infinity;
        for (const side of [1, -1]) {
          const cx = (p0[0] + p1[0]) / 2 - (side * apo * ey) / len, cy = (p0[1] + p1[1]) / 2 + (side * apo * ex) / len;
          const a0 = Math.atan2(p0[1] - cy, p0[0] - cx), a1 = Math.atan2(p1[1] - cy, p1[0] - cx);
          const step = norm(a1 - a0) < Math.PI ? TAU / L : -TAU / L;
          const pts: Pt[] = [];
          for (let k = 2; k < L; k++) pts.push([cx + rad * Math.cos(a0 + k * step), cy + rad * Math.sin(a0 + k * step)]);
          const sc = crowd(pts);
          if (sc < bestScore - 1e-9) { bestScore = sc; bestPts = pts; }
        }
        bestPts!.forEach((p, k) => put(cyc[k + 2], p[0], p[1]));
      } else {
        // Peri-fused (pyrene, phenalene): the regular polygon must fit the placed atoms.
        // A fit that lands on placed atoms (norbornane's second ring) means the system is bridged.
        let bestPts: Pt[] | null = null, bestRms = Infinity;
        for (const w of [1, -1]) {
          const Q: Pt[] = cyc.map((_, k) => [R * Math.cos((w * k * TAU) / L), R * Math.sin((w * k * TAU) / L)]);
          const f = kabsch(Q.slice(0, bestK), cyc.slice(0, bestK).map(a => [tx[a], ty[a]] as Pt));
          if (f.rms > 0.15 || f.rms >= bestRms) continue;
          const pts = Q.slice(bestK).map(q => applyFit(f, q[0], q[1]));
          if (pts.some(p => placedList.some(a => Math.hypot(tx[a] - p[0], ty[a] - p[1]) < 0.5))) continue;
          bestPts = pts;
          bestRms = f.rms;
        }
        if (!bestPts) return false;
        bestPts.forEach((p, k) => put(cyc[k + bestK], p[0], p[1]));
      }
      done[best] = 1;
    }
  }

  // A bridged system keeps its drawn shape, relaxed to unit bonds with the drawn angles.
  function bridgedTemplate(atoms: number[]): void {
    const inSys = new Set(atoms);
    const hard: Con[] = [], soft: Con[] = [];
    for (const a of atoms) { tx[a] = sx[a]; ty[a] = sy[a]; tp[a] = 1; }
    for (const c of atoms) {
      const l = nbr[c].filter(v => inSys.has(v));
      for (let p = 0; p < l.length; p++) {
        if (c < l[p]) hard.push({ i: c, j: l[p], d: 1, w: 1 });
        for (let q = p + 1; q < l.length; q++) {
          const th = Math.abs(norm(inAng(c, l[p]) - inAng(c, l[q]) + Math.PI) - Math.PI);
          soft.push({ i: l[p], j: l[q], d: 2 * Math.sin(Math.max(th, Math.PI / 3) / 2), w: 0.2 });
        }
      }
    }
    relax(tx, ty, atoms, hard, soft, excl, n, deadline());
  }

  for (const atoms of systems) {
    const rings = sssr(atoms);
    if (!rings || !buildFused(rings)) bridgedTemplate(atoms);
  }

  // Growing the molecule.
  const X = new Float64Array(n), Y = new Float64Array(n), done = new Uint8Array(n), sysDone = new Uint8Array(systems.length);
  const queue: number[] = [];

  // How crowded a spot is by the atoms placed so far.
  const crowdAt = (x: number, y: number, skip: number): number => {
    let s = 0;
    for (const a of queue) if (a !== skip) s += 1 / ((X[a] - x) ** 2 + (Y[a] - y) ** 2 + 0.1);
    return s;
  };

  // Distance from a spot to the nearest atom placed so far.
  const nearest = (x: number, y: number, skip: number): number => {
    let m = Infinity;
    for (const a of queue) if (a !== skip) m = Math.min(m, Math.hypot(X[a] - x, Y[a] - y));
    return m;
  };

  // Directions for the unplaced neighbours of c, spread evenly in the widest gap between its placed neighbours,
  // in the drawn order.
  function gapAngles(c: number, placed: { v: number; ang: number }[], todo: number[]): Map<number, number> {
    const gap = largestGap(placed.map(p => p.ang));
    let startAtom = placed[0].v;
    for (const p of placed) if (Math.abs(norm(p.ang - gap.start)) < 1e-9 || Math.abs(norm(p.ang - gap.start) - TAU) < 1e-9) startAtom = p.v;
    const base = inAng(c, startAtom);
    const sorted = [...todo].sort((u, v) => norm(inAng(c, u) - base) - norm(inAng(c, v) - base) || u - v);
    const out = new Map<number, number>();
    sorted.forEach((u, k) => out.set(u, gap.start + (gap.size * (k + 1)) / (sorted.length + 1)));
    return out;
  }

  // Directions for the children of c when only its parent p is placed (in direction alpha): 120°, 90° or 180°
  // steps, each child on the side where it was drawn.
  function slotAngles(c: number, p: number, alpha: number, todo: number[]): Map<number, number> {
    const deg = nbr[c].length, base = inAng(c, p), out = new Map<number, number>();
    const sorted = [...todo].sort((u, v) => norm(inAng(c, u) - base) - norm(inAng(c, v) - base) || u - v);
    if (deg === 2) {
      const u = sorted[0];
      if (linear[c]) { out.set(u, alpha + Math.PI); return out; }
      const phi = norm(inAng(c, u) - base);
      const drawn = phi < Math.PI - SIDE_TOLERANCE ? alpha + TAU / 3 : phi > Math.PI + SIDE_TOLERANCE ? alpha - TAU / 3 : NaN;
      if (!Number.isNaN(drawn)) {
        // The drawn side, unless that lands on a placed atom and no double bond's E/Z depends on it.
        const other = 2 * alpha - drawn;
        const near = (a: number): number => nearest(X[c] + Math.cos(a), Y[c] + Math.sin(a), c);
        const free = order(c, p) !== 2 && order(c, u) !== 2;
        out.set(u, free && near(drawn) < 0.7 && near(other) > near(drawn) ? other : drawn);
      } else {
        // Drawn straight: zig-zag away from what is already there.
        const a1 = alpha + TAU / 3, a2 = alpha - TAU / 3;
        const s1 = crowdAt(X[c] + Math.cos(a1), Y[c] + Math.sin(a1), c), s2 = crowdAt(X[c] + Math.cos(a2), Y[c] + Math.sin(a2), c);
        out.set(u, s2 < s1 - 1e-9 ? a2 : a1);
      }
      return out;
    }
    const steps = deg === 3 ? [1 / 3, 2 / 3] : deg === 4 ? [1 / 4, 2 / 4, 3 / 4] : sorted.map((_, k) => (k + 1) / deg);
    sorted.forEach((u, k) => out.set(u, alpha + steps[k] * TAU));
    return out;
  }

  // Places a ring system's template so that its atom b sits at (x, y), bonded to the placed atom a (or fitted to the
  // drawing when a is -1).
  function placeSystem(id: number, b: number, x: number, y: number, a: number): void {
    const atoms = systems[id];
    sysDone[id] = 1;
    if (a < 0) {
      const f = kabsch(atoms.map(v => [tx[v], ty[v]] as Pt), atoms.map(v => [sx[v], sy[v]] as Pt));
      for (const v of atoms) { const p = applyFit(f, tx[v], ty[v]); X[v] = p[0]; Y[v] = p[1]; }
    } else {
      const inner = nbr[b].filter(v => sys[v] === id).map(v => ({ v, ang: Math.atan2(ty[v] - ty[b], tx[v] - tx[b]) }));
      const outer = nbr[b].filter(v => sys[v] !== id);
      const slot = gapAngles(b, inner, outer).get(a)!;
      const phi = Math.atan2(Y[a] - y, X[a] - x) - slot, c = Math.cos(phi), s = Math.sin(phi);
      for (const v of atoms) {
        const dx = tx[v] - tx[b], dy = ty[v] - ty[b];
        X[v] = x + c * dx - s * dy;
        Y[v] = y + s * dx + c * dy;
      }
    }
    const rest = atoms.filter(v => v !== b);
    for (const v of [b, ...rest]) { done[v] = 1; queue.push(v); }
  }

  // Places one atom (or the ring system it belongs to).
  function placeAt(u: number, x: number, y: number, from: number): void {
    if (sys[u] >= 0 && !sysDone[sys[u]]) { placeSystem(sys[u], u, x, y, from); return; }
    X[u] = x; Y[u] = y; done[u] = 1; queue.push(u);
  }

  for (const list of comps) {
    let root = -1;
    for (const a of list) if (sys[a] >= 0 && (root < 0 || systems[sys[a]].length > systems[sys[root]].length)) root = a;
    if (root >= 0) placeSystem(sys[root], root, 0, 0, -1);
    else {
      root = list[0];
      for (const a of list) if (nbr[a].length > nbr[root].length) root = a;
      placeAt(root, sx[root], sy[root], -1);
    }
    for (let q = queue.indexOf(root); q < queue.length; q++) {
      const c = queue[q];
      const P = nbr[c].filter(v => done[v]), U = nbr[c].filter(v => !done[v]);
      if (!U.length) continue;
      let angles: Map<number, number>;
      if (P.length === 0) {
        const sorted = [...U].sort((u, v) => inAng(c, u) - inAng(c, v) || u - v);
        const first = sorted[0], a0 = inAng(c, first);
        angles = slotAngles(c, first, a0, sorted.slice(1));
        angles.set(first, a0);
      } else if (P.length === 1) {
        angles = slotAngles(c, P[0], Math.atan2(Y[P[0]] - Y[c], X[P[0]] - X[c]), U);
      } else {
        angles = gapAngles(c, P.map(v => ({ v, ang: Math.atan2(Y[v] - Y[c], X[v] - X[c]) })), U);
      }
      for (const u of U) if (!done[u]) placeAt(u, X[c] + Math.cos(angles.get(u)!), Y[c] + Math.sin(angles.get(u)!), c);
    }
  }
  if (!done.every(Boolean)) return null;

  // Clashes: relax with unit bonds, the built angles (soft) and repulsion; keep it only if no E/Z flipped.
  if (minContact(X, Y, n, excl) < CLASH) {
    const hard: Con[] = [], soft: Con[] = [];
    for (let c = 0; c < n; c++) {
      const l = nbr[c];
      for (let p = 0; p < l.length; p++) {
        if (c < l[p]) hard.push({ i: c, j: l[p], d: 1, w: 1 });
        for (let q = p + 1; q < l.length; q++) {
          const d = Math.hypot(X[l[p]] - X[l[q]], Y[l[p]] - Y[l[q]]);
          if (d > 0.3) soft.push({ i: l[p], j: l[q], d, w: 0.25 });
        }
      }
    }
    const bx = Float64Array.from(X), by = Float64Array.from(Y);
    relax(X, Y, Array.from({ length: n }, (_, k) => k), hard, soft, excl, n, deadline());
    if (!sameStereo(bx, by, X, Y, nbr, order, n) || !sane(X, Y, nbr)) { X.set(bx); Y.set(by); }
  }
  if (!sane(X, Y, nbr)) return null;

  // Back onto the drawing: per fragment, the drawn scale, then the best rotation and translation.
  const out: Pt[] = inp.map(p => [p[0], p[1]]);
  comps.forEach((list, k) => {
    const s = scale[k];
    const src = list.map(a => [X[a] * s, Y[a] * s] as Pt), dst = list.map(a => inp[a]);
    const f = kabsch(src, dst);
    list.forEach((a, m) => { out[a] = applyFit(f, src[m][0], src[m][1]); });
  });
  if (out.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  return out;
}

// Finite coordinates and no bonded atoms on one point.
function sane(X: Float64Array, Y: Float64Array, nbr: number[][]): boolean {
  for (let a = 0; a < X.length; a++) {
    if (!Number.isFinite(X[a]) || !Number.isFinite(Y[a])) return false;
    for (const b of nbr[a]) if (Math.hypot(X[a] - X[b], Y[a] - Y[b]) < 1e-3) return false;
  }
  return true;
}

// Calls fn for every pair of atoms in the list closer than r (via a grid).
function nearPairs(X: Float64Array, Y: Float64Array, atoms: number[], r: number, fn: (i: number, j: number) => void): void {
  const cells = new Map<number, number[]>();
  const cell = (x: number, y: number): number => Math.floor(x / r) * 1000003 + Math.floor(y / r);
  for (const a of atoms) {
    const k = cell(X[a], Y[a]);
    const l = cells.get(k);
    if (l) l.push(a); else cells.set(k, [a]);
  }
  for (const a of atoms) {
    const cx = Math.floor(X[a] / r), cy = Math.floor(Y[a] / r);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const l = cells.get((cx + dx) * 1000003 + cy + dy);
      if (!l) continue;
      for (const b of l) if (b > a && (X[a] - X[b]) ** 2 + (Y[a] - Y[b]) ** 2 < r * r) fn(a, b);
    }
  }
}

// The shortest distance between atoms that are neither bonded nor 1,3 (Infinity when none is under 2).
function minContact(X: Float64Array, Y: Float64Array, n: number, excl: Set<number>): number {
  let m = Infinity;
  const all = Array.from({ length: n }, (_, k) => k);
  nearPairs(X, Y, all, 2, (i, j) => {
    if (!excl.has(key(i, j, n))) m = Math.min(m, Math.hypot(X[i] - X[j], Y[i] - Y[j]));
  });
  return m;
}

// Moves two atoms towards distance d (only apart when min is set); returns how far off they were.
function project(X: Float64Array, Y: Float64Array, i: number, j: number, d: number, w: number, min: boolean): number {
  let dx = X[j] - X[i], dy = Y[j] - Y[i], len = Math.hypot(dx, dy);
  if (min && len >= d) return 0;
  if (len < 1e-9) {
    const a = ((i * 7 + j * 13) % 360) * (Math.PI / 180);
    dx = Math.cos(a) * 1e-3; dy = Math.sin(a) * 1e-3; len = 1e-3;
  }
  const f = ((len - d) / len) * w * 0.5;
  X[i] += dx * f; Y[i] += dy * f;
  X[j] -= dx * f; Y[j] -= dy * f;
  return Math.abs(len - d);
}

// Short deterministic relaxation (position-based): soft angle targets and repulsion of non-1,2/1,3 pairs closer than
// one bond, then the bond lengths, repeated until nothing moves or the time is up.
function relax(X: Float64Array, Y: Float64Array, atoms: number[], hard: Con[], soft: Con[], excl: Set<number>, n: number, deadline: number): void {
  for (let it = 0; it < 600; it++) {
    let err = 0;
    for (const c of soft) project(X, Y, c.i, c.j, c.d, c.w, false);
    nearPairs(X, Y, atoms, 1, (i, j) => {
      if (!excl.has(key(i, j, n))) err = Math.max(err, project(X, Y, i, j, 1, 0.5, true));
    });
    for (let r = 0; r < 3; r++) for (const c of hard) {
      const e = project(X, Y, c.i, c.j, c.d, c.w, false);
      if (r === 0) err = Math.max(err, e);
    }
    if (it > 20 && err < 2e-3) break;
    if ((it & 7) === 7 && clock() > deadline) break;
  }
}

// True when no double bond's E/Z (first neighbours on each side) differs between two layouts.
function sameStereo(ax: Float64Array, ay: Float64Array, bx: Float64Array, by: Float64Array, nbr: number[][], order: (i: number, j: number) => number, n: number): boolean {
  const side = (X: Float64Array, Y: Float64Array, a: number, b: number, c: number, d: number): number => {
    const ex = X[b] - X[a], ey = Y[b] - Y[a];
    const s1 = ex * (Y[c] - Y[a]) - ey * (X[c] - X[a]), s2 = ex * (Y[d] - Y[b]) - ey * (X[d] - X[b]);
    return Math.abs(s1) < 0.1 || Math.abs(s2) < 0.1 ? 0 : Math.sign(s1) * Math.sign(s2);
  };
  for (let a = 0; a < n; a++) for (const b of nbr[a]) {
    if (a > b || order(a, b) !== 2) continue;
    const c = nbr[a].find(v => v !== b), d = nbr[b].find(v => v !== a);
    if (c === undefined || d === undefined) continue;
    const s = side(ax, ay, a, b, c, d);
    if (s !== 0 && side(bx, by, a, b, c, d) !== s) return false;
  }
  return true;
}
