// Chelating ligands grouped (Ctrl+G with both bonds leaving the group going to one metal): drawn as their two donors
// joined by an arc (P^N), written to the molfile as a superatom with all their atoms, read back as the arc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/core/edit.ts';
import { drawMolecule } from '../src/core/draw.ts';
import { readMol, writeMol } from '../src/mdl.ts';
import { expandResidues } from '../src/chemistry.ts';

const STYLE = { bond: 19.2, line: 0.8, bold: 2.67, spacing: 3.46, hash: 3.33, margin: 1.7, size: 13.33, font: 'Arial' };
const measure = (t, s) => t.length * s * 0.6;
const atom = (label, x, y) => ({ label, location: [x, y, 0] });
const bond = (a, b, type = 1) => ({ atoms: [a, b], type });

// Me2P-CH2-CH2-NMe2 on PdCl2: Pd 0, P 1, C 2, C 3, N 4, Me 5 6 on P, Me 7 8 on N, Cl 9 10.
const complex = () => ({
  atoms: [atom('Pd', 0, 0), atom('P', -1, 1), atom('C', -1, 2.2), atom('C', 0.6, 2.4), atom('N', 1, 1), atom('C', -2.2, 1.2),
    atom('C', -1.6, 0), atom('C', 2.2, 1.4), atom('C', 1.6, 0.2), atom('Cl', -0.8, -1.2), atom('Cl', 1, -1)],
  bonds: [bond(0, 1), bond(1, 2), bond(2, 3), bond(3, 4), bond(4, 0), bond(1, 5), bond(1, 6), bond(4, 7), bond(4, 8), bond(0, 9), bond(0, 10)],
});
const ligand = new Set([1, 2, 3, 4, 5, 6, 7, 8]);

test('a group with both bonds leaving it on one metal is a chelating ligand; on two atoms it is not', () => {
  const m = complex();
  assert.deepEqual(E.chelateDonors(m, ligand), [1, 4]);
  assert.equal(E.chelateDonors(m, new Set([2, 3])), undefined); // C-C: bonds go to P and N, a repeat unit's case
  assert.equal(E.chelateDonors(m, new Set([5, 1])), undefined); // more than two bonds leave
});

test('grouped, the ligand is its two donors and an arc; ungrouped, it is all back', () => {
  const m = complex(), g = E.createBridge(m, [1, 4], ligand, 'L');
  assert.deepEqual(g.atoms.map((a) => a.label), ['Pd', 'P', 'N', 'Cl', 'Cl']);
  const arc = g.bonds.find((b) => b.inner);
  assert.ok(arc && arc.text === 'L' && arc.inner.atoms.length === 8);
  assert.deepEqual(arc.atoms.map((i) => g.atoms[i].label), ['P', 'N']);
  assert.equal(g.atoms[1].implicitHCount, 0); // no PH or NH drawn while grouped
  const d = drawMolecule(g, STYLE, measure);
  assert.ok(d.strokes.some((s) => (s.d.match(/L/g) ?? []).length > 10), 'the arc');
  assert.ok(d.texts.some((t) => t.runs.map((r) => r.text).join('') === 'L'), 'its label');
  assert.ok(!d.texts.some((t) => t.runs.some((r) => r.text === 'H')), 'no hydrogens on the donors');
  const back = E.expandBridge(g, g.bonds.indexOf(arc));
  assert.equal(back.atoms.length, 11);
  assert.equal(back.bonds.length, 11);
  assert.ok(!back.bonds.some((b) => b.inner));
  assert.ok(back.atoms.every((a) => a.implicitHCount === undefined));
  // The backbone lies on the side away from the metal.
  const y = (i) => back.atoms[i].location[1];
  const backbone = back.atoms.map((a, i) => i).filter((i) => !['Pd', 'P', 'N', 'Cl'].includes(back.atoms[i].label) && back.bonds.some((b) => b.atoms.includes(i) && b.atoms.some((j) => back.atoms[j].label === 'C' && j !== i)));
  assert.ok(backbone.every((i) => y(i) > 0.5), 'backbone above the P-N line, the metal below');
});

test('the molfile holds every atom, the ligand as a superatom bonded twice to the metal, and reads back as the arc', () => {
  const g = E.createBridge(complex(), [1, 4], ligand, 'L');
  const text = writeMol(g);
  const lines = text.split('\n'), counts = lines[3];
  assert.equal(+counts.slice(0, 3), 11);
  assert.ok(lines.some((l) => /^M  STY  1   1 SUP/.test(l)));
  assert.ok(lines.some((l) => /^M  SAL   1  8/.test(l)));
  assert.ok(lines.some((l) => /^M  SBL   1  2/.test(l)), 'two bonds leave it, both to Pd');
  assert.ok(lines.some((l) => l === 'M  SMT   1 L'));
  const read = readMol(text);
  const arc = read.bonds.find((b) => b.inner);
  assert.ok(arc && arc.text === 'L');
  assert.equal(read.atoms.length, 5);
});

test('a ligand without a label is written as its donors, P^N, and read back without one', () => {
  const g = E.createBridge(complex(), [1, 4], ligand, '');
  const { residues } = expandResidues(g);
  assert.equal(residues[0].label, 'P^N');
  const read = readMol(writeMol(g));
  const arc = read.bonds.find((b) => b.inner);
  assert.ok(arc && !arc.text);
});

test('an ordinary superatom (one bond leaving) reads as before', () => {
  const m = { atoms: [atom('C', 0, 0), atom('O', 1, 0), atom('C', 2, 0), atom('C', -1, 0)], bonds: [bond(0, 1), bond(1, 2), bond(0, 3)] };
  const g = E.createGroup(m, 1, new Set([1, 2]), 'OMe');
  const read = readMol(writeMol(g));
  assert.ok(read.atoms.some((a) => a.text === 'OMe'));
  assert.ok(!read.bonds.some((b) => b.inner));
});

// The ligand of the screenshot: Me2P on C1 and NH on C8 of a naphthalene, both on Pd (Pd 0, P 1, Me 2 3, N 4, H 5,
// naphthalene 6–15, P on 6 and N on 13).
const naphthyl = () => {
  const ring = [[-0.5, 1.6], [-0.5, 2.6], [0.37, 3.1], [1.23, 2.6], [2.1, 3.1], [2.97, 2.6], [2.97, 1.6], [2.1, 1.1], [1.23, 1.6], [0.37, 1.1]];
  return {
    atoms: [atom('Pd', 0.6, -0.9), atom('P', -0.5, 0.6), atom('C', -1.5, 0.9), atom('C', -1.2, -0.1), atom('N', 2.1, 0.1), atom('H', 2.9, -0.4),
      ...ring.map(([x, y]) => atom('C', x, y))],
    bonds: [bond(0, 1), bond(0, 4), bond(1, 2), bond(1, 3), bond(4, 5), bond(1, 6), bond(4, 13),
      ...ring.map((_, k) => bond(6 + k, 6 + ((k + 1) % 10), k % 2 ? 1 : 2)).filter((_, k) => k !== 9), bond(14, 6), bond(14, 9)],
  };
};

test('the backbone between the donors selected: the donors and what is on them are taken in', () => {
  const m = complex(), got = E.chelateOf(m, new Set([2, 3]));
  assert.deepEqual(got?.donors.sort(), [1, 4]);
  assert.deepEqual([...got.group].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]); // the methyls on P and N too, never Pd or Cl
  assert.deepEqual(E.chelateOf(m, ligand)?.donors, [1, 4]); // all of it selected: as before
});

test('a naphthalene backbone between P and NH on Pd groups as P^N with all its atoms', () => {
  const m = naphthyl(), ring = new Set(Array.from({ length: 10 }, (_, k) => 6 + k));
  const crossing = m.bonds.filter((b) => ring.has(b.atoms[0]) !== ring.has(b.atoms[1]));
  assert.equal(crossing.length, 2, 'two bonds leave the ring: to P and to N');
  const got = E.chelateOf(m, ring);
  assert.ok(got, 'taken as a chelating ligand, not a repeat unit');
  assert.equal(got.group.size, 15); // P, 2 Me, N, H and the ten ring carbons
  assert.ok(!got.group.has(0));
  const g = E.createBridge(m, got.donors, got.group, 'L');
  assert.deepEqual(g.atoms.map((a) => a.label).sort(), ['N', 'P', 'Pd']);
  const back = readMol(writeMol(g));
  assert.equal(back.bonds.find((b) => b.inner)?.inner.atoms.length, 15);
});

test('two outside atoms with no metal in common stay a repeat unit', () => {
  // –CH2–[CH2–CH2]–CH2– : the backbone's bonds go to two carbons bonded to nothing in common.
  const m = { atoms: [atom('C', 0, 0), atom('C', 1, 0), atom('C', 2, 0), atom('C', 3, 0)], bonds: [bond(0, 1), bond(1, 2), bond(2, 3)] };
  assert.equal(E.chelateOf(m, new Set([1, 2])), undefined);
});

// An R in a chain: CH3–[CH2–O]–CH2–CH3 grouped as R keeps both bonds (Bond.joins), and Ungroup and the molfile put each
// back on its own atom.
const chain = () => ({ atoms: [atom('C', 0, 0), atom('C', 1, 0.5), atom('O', 2, 0), atom('C', 3, 0.5), atom('C', 4, 0)],
  bonds: [bond(0, 1), bond(1, 2), bond(2, 3), bond(3, 4)] });

test('a group with two bonds leaving it becomes one superatom R with both bonds', () => {
  const m = chain(), g = E.createGroup(m, 1, new Set([1, 2]), 'R');
  assert.equal(g.atoms.length, 4);
  const r = g.atoms.findIndex((a) => a.text === 'R');
  assert.equal(g.bonds.filter((b) => b.atoms.includes(r)).length, 2, 'both bonds on R');
  const back = E.expandGroup(g, r, g.atoms[r].inner);
  assert.equal(back.atoms.length, 5);
  const label = (i) => back.atoms[i].label, pairs = back.bonds.map((b) => b.atoms.map(label).sort().join('-')).sort();
  assert.deepEqual(pairs, ['C-C', 'C-C', 'C-O', 'C-O'], 'each bond back on its atom: C–C, C–O, O–C, C–C');
  assert.ok(!back.bonds.some((b) => b.joins !== undefined));
});

test('the molfile holds R as a superatom with two bonds leaving it, and reads back with both', () => {
  const g = E.createGroup(chain(), 1, new Set([1, 2]), 'R'), text = writeMol(g), lines = text.split('\n');
  assert.equal(+lines[3].slice(0, 3), 5, 'all five atoms');
  assert.ok(lines.some((l) => /^M  SBL   1  2/.test(l)), 'two crossing bonds');
  assert.ok(lines.some((l) => l === 'M  SMT   1 R'));
  const read = readMol(text), r = read.atoms.findIndex((a) => a.text === 'R');
  assert.equal(read.atoms.length, 4);
  assert.equal(read.bonds.filter((b) => b.atoms.includes(r)).length, 2);
  assert.equal(writeMol(read).split('\n')[3].slice(0, 6), lines[3].slice(0, 6), 'written again the same');
});
