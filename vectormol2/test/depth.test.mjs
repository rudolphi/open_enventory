// Depth (Style.depth, the setting "Depth for molecules turned in 3D"): front bonds thicker, rear ones paler; a flat
// drawing, and any drawing with the setting off, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawMolecule } from "../src/core/draw.ts";

const STYLE = { bond: 19.2, line: 0.8, bold: 2.67, spacing: 3.46, hash: 3.33, margin: 1.7, size: 13.33, font: "Arial" };
const measure = (t, s) => t.length * s * 0.6;
const atom = (label, x, y, z = 0) => ({ label, location: [x, y, z] });
// A chain going away from the viewer: C(front) - C - C - O(rear).
const turned = () => ({ atoms: [atom("C", 0, 0, 1), atom("C", 1, 0, 0.3), atom("C", 2, 0, -0.3), atom("O", 3, 0, -1)],
  bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [1, 2], type: 1 }, { atoms: [2, 3], type: 1 }] });

test("turned in space, the front bond is bold and the rear bond and its label pale", () => {
  const d = drawMolecule(turned(), { ...STYLE, depth: true }, measure);
  const [front, , rear] = d.strokes;
  assert.ok(front.width > STYLE.line * 1.5, `front ${front.width}`);
  assert.ok(front.opacity === undefined || front.opacity > 0.8, `front ${front.opacity}`);
  assert.ok(rear.width < front.width);
  assert.ok(rear.opacity !== undefined && rear.opacity < 0.6, `rear ${rear.opacity}`);
  const o = d.texts.find((t) => t.runs.map((r) => r.text).join("").startsWith("O") || t.runs.some((r) => r.text.includes("O")));
  assert.ok(o && o.opacity !== undefined && o.opacity < 0.5, "the O at the back is pale");
});

test("with the setting off, or a flat drawing, nothing changes", () => {
  const plain = drawMolecule(turned(), STYLE, measure);
  assert.ok(plain.strokes.every((x) => x.width === STYLE.line && x.opacity === undefined));
  const flat = turned();
  flat.atoms.forEach((a) => { a.location[2] = 0; });
  const d = drawMolecule(flat, { ...STYLE, depth: true }, measure);
  assert.ok(d.strokes.every((x) => x.width === STYLE.line && x.opacity === undefined));
  assert.ok(d.texts.every((t) => t.opacity === undefined));
});

// Kekulé benzene turned 70° about the x axis (seen at a slant, as after a 3D turn).
const tilted = (deg) => {
  const t = (deg * Math.PI) / 180;
  const atoms = Array.from({ length: 6 }, (_, k) => { const a = (k * Math.PI) / 3, x = Math.cos(a), y = Math.sin(a); return atom("C", x, y * Math.cos(t), y * Math.sin(t)); });
  return { atoms, bonds: atoms.map((_, k) => ({ atoms: [k, (k + 1) % 6], type: k % 2 ? 1 : 2 })) };
};
const pts = (d) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);

test("in a ring turned in space, the second lines lie in its plane, near their bonds, and are never bold", () => {
  for (const depth of [false, true]) {
    const m = tilted(70), d = drawMolecule(m, { ...STYLE, depth }, measure), L = STYLE.bond;
    const ring = m.atoms.map((a) => [a.location[0] * L, -a.location[1] * L]);
    const c = ring.reduce((t, p) => [t[0] + p[0] / 6, t[1] + p[1] / 6], [0, 0]);
    // Each double bond: its own line (from atom to atom), then its second line (ending at no atom).
    const atAtom = (q) => ring.some((a) => Math.hypot(a[0] - q[0], a[1] - q[1]) < 0.05);
    const lines = d.strokes.map((x) => ({ x, p: pts(x.d) })).filter((s) => s.p.length === 2);
    assert.equal(lines.length, 9, "six bond lines and three second lines");
    const mid = (s) => [(s.p[0][0] + s.p[1][0]) / 2, (s.p[0][1] + s.p[1][1]) / 2], r = (q) => Math.hypot(q[0] - c[0], q[1] - c[1]);
    let seen = 0;
    lines.forEach((s, n) => {
      if (s.p.every(atAtom)) return;
      seen++;
      const own = lines[n - 1], gap = Math.hypot(mid(own)[0] - mid(s)[0], mid(own)[1] - mid(s)[1]);
      assert.ok(own.p.every(atAtom), "after its bond");
      assert.ok(gap <= STYLE.spacing * 1.01, `second line ${gap.toFixed(2)} px from its bond`);
      assert.ok(r(mid(s)) < r(mid(own)), "inside the ring");
      assert.equal(s.x.width, STYLE.line, "a second line keeps its width");
    });
    assert.equal(seen, 3);
  }
});

test("a flat ring's second lines are as they were", () => {
  const flat = tilted(0), d = drawMolecule(flat, STYLE, measure), withDepth = drawMolecule(flat, { ...STYLE, depth: true }, measure);
  assert.deepEqual(withDepth.strokes, d.strokes);
});
