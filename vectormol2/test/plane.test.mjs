// Drawing onto a structure turned in space (core/plane.ts): what is added goes into the plane of the part it is added
// to, at true bond lengths; a flat drawing is edited exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/core/edit.ts";
import { inPlane, localFrame } from "../src/core/plane.ts";

const benzene = (deg, turnZ = 0) => {
  const t = (deg * Math.PI) / 180, w = (turnZ * Math.PI) / 180;
  const atoms = Array.from({ length: 6 }, (_, k) => {
    const a = (k * Math.PI) / 3, x0 = Math.cos(a), y0 = Math.sin(a) * Math.cos(t), z = Math.sin(a) * Math.sin(t);
    return { label: "C", location: [x0 * Math.cos(w) - y0 * Math.sin(w), x0 * Math.sin(w) + y0 * Math.cos(w), z] };
  });
  return { atoms, bonds: atoms.map((_, k) => ({ atoms: [k, (k + 1) % 6], type: k % 2 ? 1 : 2 })) };
};
const v = (m, i) => [m.atoms[i].location[0], m.atoms[i].location[1], m.atoms[i].location[2] ?? 0];
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Distance of point p from the plane through a, b, c.
const offPlane = (a, b, c, p) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
  return Math.abs((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] + (p[2] - a[2]) * n[2]) / l;
};

test("a ring fused to a bond of a turned ring lies in that ring's plane, on the far side, its bonds one long", () => {
  for (const [deg, turn] of [[70, 0], [50, 30], [85, -20]]) {
    const m = benzene(deg, turn), out = inPlane(m, { bond: 0 }, (d) => E.insertRing(d, 6, false, { bond: 0 }));
    assert.equal(out.atoms.length, 10);
    const [a, b, c] = [v(out, 0), v(out, 2), v(out, 4)];
    for (let i = 0; i < 10; i++) assert.ok(offPlane(a, b, c, v(out, i)) < 1e-6, `atom ${i} in the plane (${deg}°)`);
    for (const bd of out.bonds.slice(6)) assert.ok(Math.abs(d3(v(out, bd.atoms[0]), v(out, bd.atoms[1])) - 1) < 1e-6, "one bond length in space");
    // The old atoms stay where they were.
    for (let i = 0; i < 6; i++) assert.ok(d3(v(out, i), v(m, i)) < 1e-9);
    // The new ring is on the side of bond 0 away from the old ring's middle.
    const mid = [0, 1, 2].map((k) => (v(m, 0)[k] + v(m, 1)[k]) / 2), centre = [0, 1, 2].map((k) => m.atoms.reduce((t, x) => t + (x.location[k] ?? 0), 0) / 6);
    const nc = [0, 1, 2].map((k) => out.atoms.slice(6).reduce((t, x) => t + x.location[k], 0) / 4);
    assert.ok(d3(nc, centre) > d3(mid, centre), "on the far side");
  }
});

test("a bond added to an atom of a turned ring points out of the ring, in its plane", () => {
  const m = benzene(70), out = inPlane(m, { atom: 1 }, (d) => E.addBond(d, 1, { type: 1 }));
  assert.equal(out.atoms.length, 7);
  const p = v(out, 6);
  assert.ok(offPlane(v(out, 0), v(out, 2), v(out, 4), p) < 1e-6);
  assert.ok(Math.abs(d3(p, v(out, 1)) - 1) < 1e-6);
  assert.ok(d3(p, [0, 0, 0]) > 1.9, "outwards");
});

test("a flat drawing is edited exactly as before", () => {
  const m = benzene(0);
  assert.equal(localFrame(m, { bond: 0 }), undefined);
  assert.deepEqual(inPlane(m, { bond: 0 }, (d) => E.insertRing(d, 6, false, { bond: 0 })), E.insertRing(m, 6, false, { bond: 0 }));
  assert.deepEqual(inPlane(m, { atom: 1 }, (d) => E.addBond(d, 1, { type: 1 })), E.addBond(m, 1, { type: 1 }));
});
