// Bonds to metals while drawing: a donor's charge and its coordinative (any) bond (core/edit.ts setAutoCharges), both molfile
// formats, and Clean Up of a π ligand bonded through an η point (chemistry.ts cleanUp).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/core/edit.ts";
import { writeMol, writeMolV3000, readMol } from "../src/mdl.ts";
import { cleanUp } from "../src/chemistry.ts";

const atom = (label, x, y) => ({ label, location: [x, y, 0] }), bond = (a, b, type = 1) => ({ atoms: [a, b], type });
// PMe2Ph: P 0, the methyls 1 and 2, the phenyl 3–8 (bonded to P through 6).
const phosphine = () => {
  const ph = Array.from({ length: 6 }, (_, k) => atom("C", 1.5 + Math.cos((k * Math.PI) / 3), Math.sin((k * Math.PI) / 3)));
  return { atoms: [atom("P", 0, 0), atom("C", -0.5, 0.87), atom("C", -0.5, -0.87), ...ph], bonds: [bond(0, 1), bond(0, 2), bond(0, 6), ...ph.map((_, k) => bond(3 + k, 3 + ((k + 1) % 6), k % 2 ? 1 : 2))] };
};
// The bond from P drawn to a new carbon, which is then typed Pd (as the editor does it: each step through setAutoCharges).
const drawnThenTyped = () => {
  const m0 = phosphine(), m1 = E.setAutoCharges(m0, { ...m0, atoms: [...m0.atoms, atom("C", 0, -1)], bonds: [...m0.bonds, bond(0, 9)] });
  return { m1, m2: E.setAutoCharges(m1, { ...m1, atoms: m1.atoms.map((a, i) => (i === 9 ? { ...a, label: "Pd" } : a)) }) };
};

test("a P bonded to a carbon that is then typed Pd loses its charge, and the bond becomes an any bond", () => {
  const { m1, m2 } = drawnThenTyped();
  assert.equal(m1.atoms[0].charge, 1, "four bonds to carbon: P+");
  assert.equal(m2.atoms[0].charge, undefined, "three bonds and one to a metal: no charge");
  assert.deepEqual(m2.bonds.at(-1), { type: 1, atoms: [0, 9], query: "any", display: "dashed" }, "as the Any bond tool draws it");
});

test("a bond drawn from a phosphine or an amine onto a metal is an any bond; from an amide N or a carbon it is not", () => {
  const p = phosphine(), withPd = { ...p, atoms: [...p.atoms, atom("Pd", 0, -1)] };
  assert.equal(E.setAutoCharges(withPd, { ...withPd, bonds: [...withPd.bonds, bond(9, 0)] }).bonds.at(-1).query, "any");
  const amine = { atoms: [atom("N", 0, 0), atom("C", 1, 0), atom("C", -1, 0), atom("C", 0, 1), atom("Pd", 0, -1)], bonds: [bond(0, 1), bond(0, 2), bond(0, 3)] };
  assert.equal(E.setAutoCharges(amine, { ...amine, bonds: [...amine.bonds, bond(0, 4)] }).bonds.at(-1).query, "any");
  const amide = { atoms: [atom("N", 0, 0), atom("C", 1, 0), atom("Pd", 0, -1)], bonds: [bond(0, 1)] };
  assert.equal(E.setAutoCharges(amide, { ...amide, bonds: [...amide.bonds, bond(0, 2)] }).bonds.at(-1).query, undefined, "an NH (amide) keeps a σ bond");
  const methyl = { atoms: [atom("C", 0, 0), atom("Pd", 0, -1)], bonds: [] };
  assert.equal(E.setAutoCharges(methyl, { ...methyl, bonds: [bond(0, 1)] }).bonds.at(-1).query, undefined);
});

test("V2000 and V3000 both write the phosphine on Pd neutral and coordinative, and read it back so", () => {
  const { m2 } = drawnThenTyped();
  const v2 = writeMol(m2), v3 = writeMolV3000(m2);
  assert.ok(!/M  CHG/.test(v2), "V2000: no charge");
  assert.ok(v2.split("\n").some((l) => /^ {2}1 10 {2}8 /.test(l)), "V2000: P–Pd as open enventory's coordinative bond (type 8)");
  assert.ok(!/CHG=/.test(v3), "V3000: no charge");
  assert.ok(v3.split("\n").some((l) => /^M {2}V30 \d+ 9 1 10$/.test(l)), "V3000: P–Pd as a coordinative bond (type 9) from P to Pd");
  for (const t of [v2, v3]) {
    const r = readMol(t), p = r.atoms.findIndex((a) => a.label === "P"), pd = r.atoms.findIndex((a) => a.label === "Pd");
    assert.equal(r.atoms[p].charge, undefined);
    assert.ok(r.bonds.some((b) => b.atoms.includes(p) && b.atoms.includes(pd)), "the bond is there");
  }
});

test("Clean Up keeps an η3 ligand turned as drawn, so it still faces its metal", () => {
  // An allyl drawn at 50° (slightly irregular), its η point, and Pd below the point, bonded to it.
  const t = (50 * Math.PI) / 180, rot = ([x, y]) => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
  const pts = [[-0.9, 0.1], [0, 0.6], [0.95, 0.05]].map(rot);
  const m = { atoms: [...pts.map(([x, y]) => atom("C", x, y)), { label: "C", location: [0, 0.2, 0], centre: { atoms: [0, 1, 2] } }, atom("Pd", 0, -1.2)],
    bonds: [bond(0, 1, 2), bond(1, 2), bond(3, 4)] };
  const out = cleanUp(m);
  const dir = (mol) => Math.atan2(mol.atoms[2].location[1] - mol.atoms[0].location[1], mol.atoms[2].location[0] - mol.atoms[0].location[0]);
  const turned = Math.abs(((dir(out) - dir(m) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  assert.ok(turned < 0.2, `the allyl kept its turn (${((turned * 180) / Math.PI).toFixed(1)}° off)`);
  const len = Math.hypot(out.atoms[1].location[0] - out.atoms[0].location[0], out.atoms[1].location[1] - out.atoms[0].location[1]);
  assert.ok(Math.abs(len - Math.hypot(out.atoms[2].location[0] - out.atoms[1].location[0], out.atoms[2].location[1] - out.atoms[1].location[1])) < 0.05, "tidied: both bonds alike");
});

test("Clean Up of Pd(η3-benzyl)(P^N): Pd at a realistic distance from the allyl, P and N on its far side", async () => {
  const { arrangeMetal } = await import("../src/complex.ts");
  // Benzene 0–5 (ipso 0), CH2 6, the η point 7, Pd 8 drawn on top of the ring, P 9 and N 10 (the chelate, bonded P–N).
  const ring = Array.from({ length: 6 }, (_, k) => atom("C", Math.cos((k * Math.PI) / 3 + Math.PI), Math.sin((k * Math.PI) / 3 + Math.PI)));
  const m = { atoms: [...ring, atom("C", -2, 0), { label: "C", location: [-1.2, -0.4, 0], centre: { atoms: [6, 0, 1] } }, atom("Pd", 0.2, 0.1), atom("P", 0.5, 0.6), atom("N", 0.7, -0.2)],
    bonds: [...ring.map((_, k) => bond(k, (k + 1) % 6, k % 2 ? 1 : 2)), bond(6, 0), bond(7, 8), bond(8, 9), bond(8, 10), bond(9, 10)] };
  const out = arrangeMetal(m, 8, 7);
  assert.ok(out);
  const d = (i, j) => Math.hypot(out.atoms[i].location[0] - out.atoms[j].location[0], out.atoms[i].location[1] - out.atoms[j].location[1]);
  assert.ok(Math.abs(d(8, 6) - 1.5) < 0.02 && Math.abs(d(8, 1) - 1.5) < 0.02, `Pd–C ends 1.5 (${d(8, 6).toFixed(2)}, ${d(8, 1).toFixed(2)})`);
  assert.ok(d(8, 0) > 1.6, "Pd away from the ipso carbon");
  assert.ok(Math.abs(d(8, 9) - 1) < 1e-6 && Math.abs(d(8, 10) - 1) < 1e-6, "P and N one bond from Pd");
  for (const i of [8, 9, 10]) for (const j of [0, 1, 2, 3, 4, 5, 6]) assert.ok(d(i, j) > 1.2, `atom ${i} clear of carbon ${j} (${d(i, j).toFixed(2)})`);
  const dot = (out.atoms[9].location[0] - out.atoms[8].location[0]) * (out.atoms[10].location[0] - out.atoms[8].location[0]) + (out.atoms[9].location[1] - out.atoms[8].location[1]) * (out.atoms[10].location[1] - out.atoms[8].location[1]);
  assert.ok(Math.abs(dot) < 1e-6, "P–Pd–N 90°");
});

test("an η3 ligand grouped as R keeps its η bond to the metal as the bond leaving R; Ungroup brings the η point back", () => {
  // Allyl 0–2, its η point 3, Pd 4, Cl 5.
  const m = { atoms: [atom("C", -0.9, 1.4), atom("C", 0, 1.9), atom("C", 0.9, 1.4), { label: "C", location: [0, 1.5, 0], centre: { atoms: [0, 1, 2] } }, atom("Pd", 0, 0), atom("Cl", 0, -1)],
    bonds: [bond(0, 1, 2), bond(1, 2), bond(3, 4), bond(4, 5)] };
  const g = E.createGroup(m, 3, new Set([0, 1, 2, 3]), "R");
  assert.equal(g.atoms.length, 3);
  const r = g.atoms.findIndex((a) => a.text === "R");
  assert.ok(r >= 0 && !g.atoms[r].centre, "R is a superatom, no η point");
  assert.ok(g.bonds.some((b) => b.atoms.includes(r) && b.atoms.includes(g.atoms.findIndex((a) => a.label === "Pd"))), "R bonded to Pd");
  for (const write of [writeMol, writeMolV3000]) assert.doesNotThrow(() => write(g));
  const back = E.expandGroup(g, r, g.atoms[r].inner);
  const pt = back.atoms.findIndex((a) => a.centre);
  assert.ok(pt >= 0, "the η point is back");
  assert.deepEqual(back.atoms[pt].centre.atoms.map((i) => back.atoms[i].label), ["C", "C", "C"]);
  assert.equal(back.bonds.length, 4);
});

test("a lasso round a chelating ligand that also takes the metal, or misses a methyl, still finds the ligand", () => {
  // Backbone 0–2, P 3 (methyl 4), N 5 (methyl 6), Pd 7, Cl 8.
  const m = { atoms: [atom("C", 0, 1), atom("C", 1, 1.5), atom("C", 2, 1), atom("P", 0, 0), atom("C", -1, 0), atom("N", 2, 0), atom("C", 3, 0), atom("Pd", 1, -0.5), atom("Cl", 1, -1.5)],
    bonds: [bond(0, 1), bond(1, 2), bond(0, 3), bond(3, 4), bond(2, 5), bond(5, 6), bond(3, 7), bond(5, 7), bond(7, 8)] };
  for (const sel of [[0, 1, 2, 3, 5], [0, 1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 5, 7]]) {
    const c = E.chelateOf(m, new Set(sel));
    assert.ok(c, `found for ${sel}`);
    assert.deepEqual([...c.donors].sort(), [3, 5]);
    assert.deepEqual([...c.group].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6]);
  }
  assert.equal(E.chelateOf(m, new Set([0, 1, 3])), undefined, "one donor only: no chelate");
});

test("a group folded to its label and drawn out again comes back at its angle (OMe stays bent)", () => {
  // CH3–CH2–O–CH3, bent: C 0, C 1, O 2, C 3.
  const m = { atoms: [atom("C", 0, 0), atom("C", 0.866, 0.5), atom("O", 1.732, 0), atom("C", 2.598, 0.5)], bonds: [bond(0, 1), bond(1, 2), bond(2, 3)] };
  const g = E.createGroup(m, 2, new Set([2, 3]), "OMe");
  const back = E.expandGroup(g, 2, g.atoms[2].inner, E.LAID);
  const me = back.atoms.length - 1;
  assert.ok(Math.hypot(back.atoms[me].location[0] - 2.598, back.atoms[me].location[1] - 0.5) < 1e-6, `the methyl where it was (${back.atoms[me].location.slice(0, 2).map((v) => v.toFixed(3))})`);
});
