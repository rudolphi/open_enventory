import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLayout } from '../src/core/layout.ts';

// Deterministic noise for messy drawings.
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

// Builds atoms from ring polygons (shared vertices merged) and their edges as single bonds.
function fromRings(rings) {
  const pts = [], bonds = [], seen = new Set();
  const idx = (x, y) => {
    const k = pts.findIndex(p => Math.hypot(p[0] - x, p[1] - y) < 0.05);
    if (k >= 0) return k;
    pts.push([x, y]);
    return pts.length - 1;
  };
  for (const { cx, cy, n, start } of rings) {
    const R = 1 / (2 * Math.sin(Math.PI / n));
    const ids = [];
    for (let k = 0; k < n; k++) {
      const a = ((start + (360 * k) / n) * Math.PI) / 180;
      ids.push(idx(cx + R * Math.cos(a), cy + R * Math.sin(a)));
    }
    ids.forEach((a, k) => {
      const b = ids[(k + 1) % n], key = Math.min(a, b) + ',' + Math.max(a, b);
      if (!seen.has(key)) { seen.add(key); bonds.push({ atoms: [a, b], order: 1 }); }
    });
  }
  return { pts, bonds };
}

// Noise, rotation, scaling and shift: a messy hand drawing of the same thing.
function mess(pts, noise = 0.2, rot = 37, scale = 1.7) {
  const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
  return pts.map(([x, y]) => {
    const u = x + (rand() - 0.5) * 2 * noise, v = y + (rand() - 0.5) * 2 * noise;
    return [scale * (c * u - s * v) + 5, scale * (s * u + c * v) - 3];
  });
}

const B = (a, b, order = 1) => ({ atoms: [a, b], order });
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const angleAt = (o, a, b, c) => {
  const u = [o[a][0] - o[b][0], o[a][1] - o[b][1]], v = [o[c][0] - o[b][0], o[c][1] - o[b][1]];
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)))) * 180) / Math.PI;
};
const medianBond = (o, bonds) => {
  const l = bonds.map(b => dist(o[b.atoms[0]], o[b.atoms[1]])).sort((a, b) => a - b);
  return l[l.length >> 1];
};

// Common checks: bonds within 3% of the median, nothing closer than half a bond.
function checkGeneral(o, bonds, name = '') {
  const m = medianBond(o, bonds);
  for (const b of bonds) {
    const l = dist(o[b.atoms[0]], o[b.atoms[1]]) / m;
    assert.ok(Math.abs(l - 1) < 0.03, `${name} bond ${b.atoms} length ${l.toFixed(3)}`);
  }
  for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++)
    assert.ok(dist(o[i], o[j]) / m > 0.5, `${name} atoms ${i} and ${j} overlap (${(dist(o[i], o[j]) / m).toFixed(3)})`);
  return m;
}

// Interior angles of a ring given as atoms in order.
function checkRing(o, cyc, expect, tol = 2) {
  for (let k = 0; k < cyc.length; k++) {
    const a = angleAt(o, cyc[(k + cyc.length - 1) % cyc.length], cyc[k], cyc[(k + 1) % cyc.length]);
    assert.ok(Math.abs(a - expect) < tol, `ring angle ${a.toFixed(1)} at ${cyc[k]}, expected ${expect}`);
  }
}

// E/Z sign of a–b with substituents c (on a) and d (on b): -1 trans, +1 cis.
function ez(o, a, b, c, d) {
  const ex = o[b][0] - o[a][0], ey = o[b][1] - o[a][1];
  const s1 = ex * (o[c][1] - o[a][1]) - ey * (o[c][0] - o[a][0]), s2 = ex * (o[d][1] - o[b][1]) - ey * (o[d][0] - o[b][0]);
  return Math.sign(s1) * Math.sign(s2);
}

// Polygon atoms in ring order, for fromRings output.
function cycleOf(pts, cx, cy, n, start) {
  const R = 1 / (2 * Math.sin(Math.PI / n)), out = [];
  for (let k = 0; k < n; k++) {
    const a = ((start + (360 * k) / n) * Math.PI) / 180;
    out.push(pts.findIndex(p => Math.hypot(p[0] - cx - R * Math.cos(a), p[1] - cy - R * Math.sin(a)) < 0.05));
  }
  return out;
}

for (const [name, n, angle] of [['benzene', 6, 120], ['cyclopentane', 5, 108], ['cyclopropane', 3, 60], ['cyclobutane', 4, 90], ['cyclooctane', 8, 135]]) {
  test(`${name}: regular polygon`, () => {
    const { pts, bonds } = fromRings([{ cx: 0, cy: 0, n, start: 90 }]);
    const o = cleanLayout(mess(pts, 0.25), bonds, 100);
    checkGeneral(o, bonds, name);
    checkRing(o, [...Array(n).keys()], angle);
  });
}

test('naphthalene, anthracene and phenanthrene: regular fused hexagons', () => {
  const s3 = Math.sqrt(3);
  for (const centres of [[[0, 0], [s3, 0]], [[0, 0], [s3, 0], [2 * s3, 0]], [[0, 0], [s3, 0], [1.5 * s3, 1.5]]]) {
    const rings = centres.map(([cx, cy]) => ({ cx, cy, n: 6, start: 30 }));
    const { pts, bonds } = fromRings(rings);
    const o = cleanLayout(mess(pts), bonds, 100);
    checkGeneral(o, bonds);
    for (const r of rings) checkRing(o, cycleOf(pts, r.cx, r.cy, 6, 30), 120);
  }
});

test('steroid skeleton (gonane)', () => {
  const s3 = Math.sqrt(3), apo = 1 / (2 * Math.tan(Math.PI / 5));
  const rings = [{ cx: 0, cy: 0, n: 6, start: 30 }, { cx: s3, cy: 0, n: 6, start: 30 }, { cx: 1.5 * s3, cy: 1.5, n: 6, start: 30 }, { cx: 2 * s3 + apo, cy: 1.5, n: 5, start: 144 }];
  const { pts, bonds } = fromRings(rings);
  assert.equal(pts.length, 17);
  const o = cleanLayout(mess(pts), bonds, 100);
  checkGeneral(o, bonds, 'steroid');
  for (const r of rings) checkRing(o, cycleOf(pts, r.cx, r.cy, r.n, r.start), r.n === 6 ? 120 : 108);
});

test('spiro[4.5]decane', () => {
  const R5 = 1 / (2 * Math.sin(Math.PI / 5)), a = Math.PI / 6;
  const sp = [Math.cos(a), Math.sin(a)];
  const rings = [{ cx: 0, cy: 0, n: 6, start: 30 }, { cx: sp[0] + R5 * Math.cos(a), cy: sp[1] + R5 * Math.sin(a), n: 5, start: 210 }];
  const { pts, bonds } = fromRings(rings);
  assert.equal(pts.length, 10);
  const o = cleanLayout(mess(pts), bonds, 100);
  checkGeneral(o, bonds, 'spiro');
  checkRing(o, cycleOf(pts, 0, 0, 6, 30), 120);
  checkRing(o, cycleOf(pts, rings[1].cx, rings[1].cy, 5, 210), 108);
});

test('hexane: zig-zag with 120° angles from a straight, messy line', () => {
  const pts = [...Array(6).keys()].map(k => [k * 1.1, 0]);
  const bonds = [0, 1, 2, 3, 4].map(k => B(k, k + 1));
  const o = cleanLayout(mess(pts, 0.05), bonds, 100);
  checkGeneral(o, bonds, 'hexane');
  for (let k = 1; k < 5; k++) assert.ok(Math.abs(angleAt(o, k - 1, k, k + 1) - 120) < 1, `angle at ${k}`);
  assert.ok(dist(o[0], o[3]) / medianBond(o, bonds) > 2.5, 'chain zig-zags (1,4 trans)');
});

test('neopentane: cross at the four-neighbour atom; isobutane 120°', () => {
  const pts = [[0, 0], [1, 0.2], [-0.1, 1], [-1, -0.2], [0.1, -0.9]];
  const bonds = [B(0, 1), B(0, 2), B(0, 3), B(0, 4)];
  const o = cleanLayout(mess(pts, 0.1), bonds, 100);
  checkGeneral(o, bonds);
  for (const [a, c] of [[1, 2], [2, 3], [3, 4], [4, 1]]) assert.ok(Math.abs(angleAt(o, a, 0, c) - 90) < 1);
  const o2 = cleanLayout([[0, 0], [1, 0.3], [-0.6, 0.9], [-0.4, -1]], [B(0, 1), B(0, 2), B(0, 3)], 100);
  for (const [a, c] of [[1, 2], [2, 3], [3, 1]]) assert.ok(Math.abs(angleAt(o2, a, 0, c) - 120) < 1);
});

test('toluene and 1,2-dimethylcyclopentane: substituents point away from the ring', () => {
  const { pts, bonds } = fromRings([{ cx: 0, cy: 0, n: 6, start: 90 }]);
  pts.push([0.2, 1.6]); // methyl drawn off the bisector
  bonds.push(B(0, 6));
  const o = cleanLayout(mess(pts, 0.1), bonds, 100);
  checkGeneral(o, bonds, 'toluene');
  assert.ok(Math.abs(angleAt(o, 1, 0, 6) - 120) < 1 && Math.abs(angleAt(o, 5, 0, 6) - 120) < 1);
  const r5 = fromRings([{ cx: 0, cy: 0, n: 5, start: 90 }]);
  r5.pts.push([0, 0.3], [0.9, 1.1]); // first methyl drawn inside the ring
  r5.bonds.push(B(0, 5), B(1, 6));
  const o2 = cleanLayout(r5.pts, r5.bonds, 100);
  checkGeneral(o2, r5.bonds, 'dimethylcyclopentane');
  assert.ok(Math.abs(angleAt(o2, 1, 0, 5) - 126) < 1 && Math.abs(angleAt(o2, 0, 1, 6) - 126) < 1);
});

test('alkyne, nitrile and allene are linear', () => {
  // hex-2-yne
  const pts = [[0, 0], [1, 0.6], [2, 0.1], [3, 0.7], [4, 0], [5, 0.5]];
  const bonds = [B(0, 1), B(1, 2, 3), B(2, 3), B(3, 4), B(4, 5)];
  const o = cleanLayout(mess(pts, 0.1), bonds, 100);
  checkGeneral(o, bonds, 'hexyne');
  assert.ok(angleAt(o, 0, 1, 2) > 179 && angleAt(o, 1, 2, 3) > 179);
  assert.ok(Math.abs(angleAt(o, 2, 3, 4) - 120) < 1);
  // propa-1,2-diene with substituents and CO2
  const o2 = cleanLayout([[0, 0], [1, 0.4], [2, 0], [3, 0.4]], [B(0, 1), B(1, 2, 2), B(2, 3, 2)], 100);
  assert.ok(angleAt(o2, 1, 2, 3) > 179);
  const o3 = cleanLayout([[0, 0], [1, 0.5], [2, 0]], [B(0, 1, 2), B(1, 2, 2)], 100);
  assert.ok(angleAt(o3, 0, 1, 2) > 179);
});

test('2-butene: E stays E, Z stays Z', () => {
  for (const zy of [-0.866, 0.866]) {
    const pts = [[-0.5, 0.866], [0, 0], [1, 0], [1.5, zy]];
    const bonds = [B(0, 1), B(1, 2, 2), B(2, 3)];
    const input = mess(pts, 0.15);
    const o = cleanLayout(input, bonds, 100);
    checkGeneral(o, bonds, 'butene');
    assert.equal(ez(o, 1, 2, 0, 3), ez(input, 1, 2, 0, 3));
    assert.equal(ez(o, 1, 2, 0, 3), zy < 0 ? -1 : 1);
    for (const k of [1, 2]) assert.ok(Math.abs(angleAt(o, k - 1, k, k + 1) - 120) < 1);
  }
});

test('stilbene: E stays E, Z stays Z', () => {
  for (const trans of [true, false]) {
    const pts = [[0, 0], [1, 0]];
    const bonds = [B(0, 1, 2)];
    const ring = (from, ipso) => {
      const dx = ipso[0] - from[0], dy = ipso[1] - from[1], cx = ipso[0] + dx, cy = ipso[1] + dy;
      const a0 = Math.atan2(-dy, -dx), first = pts.length;
      for (let k = 0; k < 6; k++) pts.push([cx + Math.cos(a0 + (k * Math.PI) / 3), cy + Math.sin(a0 + (k * Math.PI) / 3)]);
      for (let k = 0; k < 6; k++) bonds.push(B(first + k, first + ((k + 1) % 6), k % 2 ? 1 : 2));
      return first;
    };
    const i1 = ring(pts[0], [-0.5, 0.866]);
    const i2 = ring(pts[1], [1.5, trans ? -0.866 : 0.866]);
    bonds.push(B(0, i1), B(1, i2));
    const input = mess(pts, 0.15);
    const o = cleanLayout(input, bonds, 100);
    checkGeneral(o, bonds, 'stilbene');
    assert.equal(ez(o, 0, 1, i1, i2), trans ? -1 : 1);
    checkRing(o, [i1, i1 + 1, i1 + 2, i1 + 3, i1 + 4, i1 + 5], 120);
    checkRing(o, [i2, i2 + 1, i2 + 2, i2 + 3, i2 + 4, i2 + 5], 120);
  }
});

test('norbornane keeps a sensible shape', () => {
  const pts = [...Array(6).keys()].map(k => [Math.cos((k * Math.PI) / 3), Math.sin((k * Math.PI) / 3)]);
  pts.push([0, 0.25]);
  const bonds = [0, 1, 2, 3, 4, 5].map(k => B(k, (k + 1) % 6)).concat([B(0, 6), B(3, 6)]);
  const o = cleanLayout(mess(pts, 0.1), bonds, 100);
  checkGeneral(o, bonds, 'norbornane');
});

test('adamantane keeps a sensible shape', () => {
  const p3 = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1], [2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 2], [0, 0, -2]];
  const bonds = [];
  for (let c = 4; c < 10; c++) for (let h = 0; h < 4; h++) {
    const axis = (c - 4) >> 1, sign = c % 2 ? -1 : 1;
    if (Math.sign(p3[h][axis]) === sign) bonds.push(B(h, c));
  }
  assert.equal(bonds.length, 12);
  const ay = 0.45, ax = 0.3;
  const pts = p3.map(([x, y, z]) => {
    const x1 = x * Math.cos(ay) + z * Math.sin(ay), z1 = -x * Math.sin(ay) + z * Math.cos(ay);
    const y1 = y * Math.cos(ax) - z1 * Math.sin(ax);
    return [x1 / 1.7, y1 / 1.7];
  });
  const o = cleanLayout(mess(pts, 0.05), bonds, 100);
  checkGeneral(o, bonds, 'adamantane');
});

test('pyrene (peri-fused) is regular', () => {
  const s3 = Math.sqrt(3);
  const rings = [[0, 0], [s3, 0], [s3 / 2, 1.5], [s3 / 2, -1.5]].map(([cx, cy]) => ({ cx, cy, n: 6, start: 30 }));
  const { pts, bonds } = fromRings(rings);
  assert.equal(pts.length, 16);
  const o = cleanLayout(mess(pts), bonds, 100);
  checkGeneral(o, bonds, 'pyrene');
  for (const r of rings) checkRing(o, cycleOf(pts, r.cx, r.cy, 6, 30), 120);
});

test('keeps orientation and position roughly', () => {
  const pts = [[0, 0], [1, 0.6], [2, 0], [3, 0.6], [4, 0]];
  const bonds = [B(0, 1), B(1, 2), B(2, 3), B(3, 4)];
  const o = cleanLayout(pts, bonds, 100);
  for (let k = 0; k < 5; k++) assert.ok(dist(o[k], pts[k]) < 0.3, `atom ${k} moved ${dist(o[k], pts[k])}`);
});

test('failures and odd input give the input back or stay robust', () => {
  const pts = [[0, 0], [1, 0], [NaN, 2]];
  assert.deepEqual(cleanLayout(pts, [B(0, 1)], 100), [[0, 0], [1, 0], [NaN, 2]]);
  const same = [[0, 0], [0, 0], [1, 1]];
  assert.deepEqual(cleanLayout(same, [B(0, 1), B(1, 2)], 100), same);
  assert.deepEqual(cleanLayout([[0, 0], [1, 1]], [B(0, 5)], 100), [[0, 0], [1, 1]]);
  assert.deepEqual(cleanLayout([], [], 100), []);
  assert.deepEqual(cleanLayout([[3, 4]], [], 100), [[3, 4]]);
  // Two fragments: each cleaned, both stay where they were.
  const two = [[0, 0], [1, 0.3], [2, 0], [10, 10], [11, 10.2]];
  const o = cleanLayout(two, [B(0, 1), B(1, 2), B(3, 4)], 100);
  assert.ok(Math.abs(angleAt(o, 0, 1, 2) - 120) < 1);
  assert.ok(dist(o[3], two[3]) < 0.5 && dist(o[4], two[4]) < 0.5);
});

test('crowded: hexamethylbenzene and a long chain curling onto itself', () => {
  const { pts, bonds } = fromRings([{ cx: 0, cy: 0, n: 6, start: 90 }]);
  for (let k = 0; k < 6; k++) {
    const a = ((90 + 60 * k) * Math.PI) / 180;
    pts.push([2 * Math.cos(a), 2 * Math.sin(a)]);
    bonds.push(B(k, 6 + k));
  }
  checkGeneral(cleanLayout(mess(pts), bonds, 100), bonds, 'hexamethylbenzene');
  // A chain drawn as a tight spiral: all turns the same way.
  const sp = [], sb = [];
  for (let k = 0; k < 14; k++) {
    const a = k * 1.05, r = 1.2 + k * 0.06;
    sp.push([r * Math.cos(a), r * Math.sin(a)]);
    if (k) sb.push(B(k - 1, k));
  }
  checkGeneral(cleanLayout(sp, sb, 100), sb, 'spiral');
});

test('large molecules are fast', () => {
  // para-polyphenylene, 100 rings (600 atoms)
  const pts = [], bonds = [];
  for (let r = 0; r < 100; r++) {
    for (let k = 0; k < 6; k++) pts.push([3 * r + Math.cos((k * Math.PI) / 3), Math.sin((k * Math.PI) / 3)]);
    for (let k = 0; k < 6; k++) bonds.push(B(6 * r + k, 6 * r + ((k + 1) % 6), k % 2 ? 1 : 2));
    if (r) bonds.push(B(6 * (r - 1), 6 * r + 3));
  }
  let t = performance.now();
  const o = cleanLayout(mess(pts, 0.1, 0, 1), bonds, 100);
  const tPoly = performance.now() - t;
  checkGeneral(o, bonds, 'polyphenylene');
  // 300-atom alkane
  const cp = [...Array(300).keys()].map(k => [k * 0.9, (k % 2) * 0.4]);
  const cb = cp.slice(1).map((_, k) => B(k, k + 1));
  t = performance.now();
  const o2 = cleanLayout(cp, cb, 100);
  const tChain = performance.now() - t;
  checkGeneral(o2, cb, 'chain');
  // benzene, many times
  const { pts: bp, bonds: bb } = fromRings([{ cx: 0, cy: 0, n: 6, start: 90 }]);
  t = performance.now();
  for (let k = 0; k < 200; k++) cleanLayout(bp, bb, 100);
  const tBenz = (performance.now() - t) / 200;
  console.log(`  polyphenylene ${tPoly.toFixed(1)} ms, 300-chain ${tChain.toFixed(1)} ms, benzene ${tBenz.toFixed(3)} ms`);
  assert.ok(tPoly < 300 && tChain < 300 && tBenz < 5);
});
