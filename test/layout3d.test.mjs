// Clean Up in 3D (src/core/layout3d.ts): shapes that come out right, configurations and double bonds kept, π complexes
// with their metal on the ring's axis, the templates built in 3D kept as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clean3d } from '../src/core/layout3d.ts';

const library = JSON.parse(readFileSync(new URL('../src/templates.json', import.meta.url), 'utf8'));
const template = (name) => library.flatMap((c) => c.items).find((i) => i.name === name).mol;
const atom = (label, x, y, z = 0) => ({ label, location: [x, y, z] });
const bond = (a, b, type = 1, extra = {}) => ({ atoms: [a, b], type, ...extra });
const sub = (a, b) => a.map((v, k) => v - b[k]), dot = (a, b) => a.reduce((s, v, k) => s + v * b[k], 0), norm = (a) => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const loc = (m, i) => m.atoms[i].location, d = (m, i, j) => norm(sub(loc(m, i), loc(m, j)));
const angle = (m, c, p, q) => (Math.acos(dot(sub(loc(m, p), loc(m, c)), sub(loc(m, q), loc(m, c))) / (d(m, c, p) * d(m, c, q))) * 180) / Math.PI;
const hexagon = (r = 1) => Array.from({ length: 6 }, (_, k) => [r * Math.cos((k * Math.PI) / 3 + Math.PI / 6), r * Math.sin((k * Math.PI) / 3 + Math.PI / 6)]);
const ring6 = (type) => ({ atoms: hexagon().map(([x, y]) => atom('C', x, y)), bonds: [0, 1, 2, 3, 4, 5].map((k) => bond(k, (k + 1) % 6, typeof type === 'function' ? type(k) : type)) });

test('cyclohexane drawn flat becomes a chair: bonds 1, angles 109.5°', () => {
  const m = clean3d(ring6(1));
  for (const b of m.bonds) assert.ok(Math.abs(d(m, ...b.atoms) - 1) < 0.03, `bond ${d(m, ...b.atoms)}`);
  for (let k = 0; k < 6; k++) assert.ok(Math.abs(angle(m, k, (k + 5) % 6, (k + 1) % 6) - 109.5) < 3, `angle ${angle(m, k, (k + 5) % 6, (k + 1) % 6)}`);
  const zs = m.atoms.map((a) => a.location[2]);
  assert.ok(Math.max(...zs) - Math.min(...zs) > 0.3, 'puckered');
});

test('benzene stays flat and regular', () => {
  const m = clean3d(ring6((k) => (k % 2 ? 1 : 2)));
  const zs = m.atoms.map((a) => a.location[2]);
  assert.ok(Math.max(...zs) - Math.min(...zs) < 0.02);
  for (let k = 0; k < 6; k++) assert.ok(Math.abs(angle(m, k, (k + 5) % 6, (k + 1) % 6) - 120) < 1);
});

// The sign of a stereocentre from its first three neighbours: in space, or as a molfile reader sees it (x, y and the
// wedges: the wide end of a wedge towards the viewer, of a hashed wedge away).
const volume = (m, c, ns, z) => Math.sign(dot(cross(sub(z(ns[0]), z(c)), sub(z(ns[1]), z(c))), sub(z(ns[2]), z(c))));
const drawn = (m) => (i) => { const w = m.bonds.find((b) => b.atoms[1] === i && (b.stereo === 1 || b.stereo === 6)); return [loc(m, i)[0], loc(m, i)[1], w ? (w.stereo === 1 ? 1 : -1) : 0]; };

test('a stereocentre keeps its configuration, in space and as its wedges read', () => {
  // CHFClBr drawn with F on a wedge, the H on a hashed wedge.
  const m0 = { atoms: [atom('C', 0, 0), atom('F', 0, 1), atom('Cl', -0.87, -0.5), atom('Br', 0.87, -0.5), atom('H', 0.5, 0.5)],
    bonds: [bond(0, 1, 1, { stereo: 1 }), bond(0, 2), bond(0, 3), bond(0, 4, 1, { stereo: 6 })] };
  const before = volume(m0, 0, [1, 2, 3], drawn(m0));
  const m = clean3d(m0);
  assert.equal(volume(m, 0, [1, 2, 3], (i) => loc(m, i)), before, 'in space');
  assert.equal(volume(m, 0, [1, 2, 3], drawn(m)), before, 'as the wedges read');
  for (const [p, q] of [[1, 2], [1, 3], [2, 3]]) assert.ok(Math.abs(angle(m, 0, p, q) - 109.5) < 3);
});

test('a double bond stays cis or trans', () => {
  for (const cis of [true, false]) {
    const m0 = { atoms: [atom('C', -1.37, cis ? 0.5 : 0.5), atom('C', -0.5, 0), atom('C', 0.5, 0), atom('C', 1.37, cis ? 0.5 : -0.5)], bonds: [bond(0, 1), bond(1, 2, 2), bond(2, 3)] };
    const m = clean3d(m0);
    assert.ok(Math.abs(d(m, 0, 3) - (cis ? 2 : Math.sqrt(7))) < 0.05, `${cis ? 'cis' : 'trans'}: ${d(m, 0, 3)}`);
  }
});

test('an η6 arene drawn flat with its metal beside it: the metal goes onto the ring axis', () => {
  const ring = ring6((k) => 4);
  const m0 = { atoms: [...ring.atoms, { label: 'C', location: [0, 0, 0], centre: { atoms: [0, 1, 2, 3, 4, 5] } }, { label: 'Cr', location: [0, -1.6, 0] }],
    bonds: [...ring.bonds, bond(7, 6)] };
  const m = clean3d(m0), mid = [0, 1, 2].map((k) => m.atoms.slice(0, 6).reduce((s, a) => s + a.location[k], 0) / 6);
  assert.ok(norm(sub(loc(m, 6), mid)) < 1e-6, 'the η point at the ring middle');
  assert.ok(Math.abs(d(m, 7, 6) - 1.12) < 0.03, `metal to the ring middle ${d(m, 7, 6)}`);
  for (let k = 0; k < 6; k++) assert.ok(Math.abs(dot(sub(loc(m, 7), mid), sub(loc(m, k), mid))) / (d(m, 7, 6) * norm(sub(loc(m, k), mid))) < 0.03, 'square to the axis');
  // Seen tipped (not face on): the metal is still below the ring in the picture.
  assert.ok(loc(m, 7)[1] < mid[1] - 0.5);
});

test('ferrocene (built in 3D) and square planar Pd keep their shape', () => {
  for (const name of ['Ferrocene', '(tBu3P)Pd(Ph)Br']) {
    const m0 = template(name), m = clean3d(m0);
    for (const b of m0.bonds) assert.ok(Math.abs(d(m, ...b.atoms) - d(m0, ...b.atoms)) < 0.06, `${name}: bond ${b.atoms} ${d(m0, ...b.atoms).toFixed(3)} → ${d(m, ...b.atoms).toFixed(3)}`);
  }
  const pd = template('(tBu3P)Pd(Ph)Br'), m = clean3d(pd), around = m.bonds.filter((b) => b.atoms.includes(0)).map((b) => b.atoms.find((i) => i));
  for (let p = 0; p < around.length; p++) for (let q = p + 1; q < around.length; q++) {
    const t = angle(m, 0, around[p], around[q]);
    // Within 10°: with every bond drawn 1 long, the phenyl's ortho carbons crowd P and Br a little.
    assert.ok(Math.abs(t - 90) < 10 || Math.abs(t - 180) < 10, `Pd angle ${t}`);
  }
});
