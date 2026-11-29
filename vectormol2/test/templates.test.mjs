// The template library (src/templates.json, made by scripts/templates.mjs): the same templates, in the same order, with
// the same numbers of atoms and bonds, and geometry fit to place: bonds of length 1, no atoms on top of each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const library = JSON.parse(readFileSync(new URL('../src/templates.json', import.meta.url), 'utf8'));

// Category, then [name, atoms, bonds] per template.
const FROZEN = [
  ["Aromatics", [["Benzene", 6, 6], ["Toluene", 7, 7], ["Biphenyl", 12, 13], ["Naphthalene", 10, 11], ["Anthracene", 14, 16], ["Phenanthrene", 14, 16], ["Indene", 9, 10], ["Fluorene", 13, 15]]],
  ["Heterocycles", [["Pyridine", 6, 6], ["Pyrrole", 5, 5], ["Furan", 5, 5], ["Thiophene", 5, 5], ["Imidazole", 5, 5], ["Pyrazole", 5, 5], ["Oxazole", 5, 5], ["Thiazole", 5, 5], ["Pyrimidine", 6, 6], ["Pyrazine", 6, 6], ["Indole", 9, 10], ["Benzofuran", 9, 10], ["Quinoline", 10, 11], ["Isoquinoline", 10, 11], ["Purine", 9, 10], ["Piperidine", 6, 6], ["Piperazine", 6, 6], ["Morpholine", 6, 6], ["Pyrrolidine", 5, 5], ["Tetrahydrofuran", 5, 5], ["Tetrahydropyran", 6, 6], ["Oxirane", 3, 3]]],
  ["Amino acids", [["Glycine", 5, 4], ["Alanine", 6, 5], ["Valine", 8, 7], ["Leucine", 9, 8], ["Isoleucine", 9, 8], ["Proline", 8, 8], ["Phenylalanine", 12, 12], ["Tryptophan", 15, 16], ["Methionine", 9, 8], ["Serine", 7, 6], ["Threonine", 8, 7], ["Cysteine", 7, 6], ["Tyrosine", 13, 13], ["Asparagine", 9, 8], ["Glutamine", 10, 9], ["Aspartic acid", 9, 8], ["Glutamic acid", 10, 9], ["Lysine", 10, 9], ["Arginine", 12, 11], ["Histidine", 11, 11]]],
  ["Organometallics", [["Ferrocene", 13, 12], ["Cp2ZrCl2", 15, 14], ["Cp*M", 12, 11], ["(η6-Benzene)M", 8, 7], ["(η6-p-Cymene)M", 12, 11], ["(Benzene)Cr(CO)3", 14, 13], ["(tBu3P)Pd(Ph)Br", 9, 9], ["(Cy3P)Pd(Ph)Cl", 9, 9], ["(tBu3P)Pd(Ph)X", 9, 9], ["[(η3-Allyl)PdCl]2", 12, 10], ["(η3-Allyl)PdCl(PPh3)", 7, 5], ["PEPPSI-IPr", 39, 42], ["(IMes)Pd(η3-allyl)Cl", 29, 30], ["NiCl2(PPh3)2 (tetrahedral)", 5, 4], ["Ni(CO)4", 9, 8], ["Rh2(OAc)4", 18, 21]]],
  ["Ligands", [["PPh3", 19, 21], ["PCy3", 19, 21], ["P(t-Bu)3", 13, 12], ["dppe", 28, 31], ["dppf", 15, 14], ["BINAP", 46, 53], ["Xantphos", 42, 48], ["XPhos", 34, 37], ["SPhos", 29, 32], ["bpy", 12, 13], ["phen", 14, 16], ["cod", 8, 8], ["nbd", 7, 8], ["coe", 8, 8], ["dba", 18, 19], ["acacH", 7, 6], ["IMes", 23, 25], ["IPr", 29, 31], ["DMAP", 9, 9], ["TMEDA", 8, 7]]],
];
// Drawn in perspective (a 3D build projected, depth kept): its bonds are foreshortened.
const PERSPECTIVE = new Set(["Rh2(OAc)4"]);

const items = library.flatMap((c) => c.items);
const d = (m, i, j) => Math.hypot(m.atoms[i].location[0] - m.atoms[j].location[0], m.atoms[i].location[1] - m.atoms[j].location[1]);
// A bond to a π centre, or between two atoms of one π ring (drawn in perspective): not of length 1.
const eta = (m, b) => b.atoms.some((i) => m.atoms[i].centre) || m.atoms.some((a) => a.centre && b.atoms.every((i) => a.centre.atoms.includes(i)));

test('same categories, names and order, same numbers of atoms and bonds', () => {
  assert.deepEqual(library.map((c) => c.en), FROZEN.map(([en]) => en));
  library.forEach((c, k) => {
    assert.equal(typeof c.de, 'string');
    assert.deepEqual(c.items.map((i) => [i.name, i.mol.atoms.length, i.mol.bonds.length]), FROZEN[k][1]);
  });
});

test('every coordinate is a finite number', () => {
  for (const { name, mol } of items) for (const a of mol.atoms) {
    assert.equal(a.location.length, 3, name);
    assert.ok(a.location.every(Number.isFinite), name);
  }
});

test('bonds have length 1 (within 5%), π bonds and perspective drawings aside', () => {
  for (const { name, mol } of items) {
    if (PERSPECTIVE.has(name)) continue;
    for (const b of mol.bonds) if (!eta(mol, b)) {
      const l = d(mol, ...b.atoms);
      assert.ok(Math.abs(l - 1) <= 0.05, `${name}: bond ${b.atoms} has length ${l.toFixed(3)}`);
    }
  }
});

test('perspective drawings have median bond length 1', () => {
  for (const { name, mol } of items) if (PERSPECTIVE.has(name)) {
    const ls = mol.bonds.map((b) => d(mol, ...b.atoms)).sort((p, q) => p - q);
    assert.ok(Math.abs(ls[ls.length >> 1] - 1) < 0.01, name);
  }
});

test('no two atoms closer than 0.45 (a π centre and its own ring atoms aside)', () => {
  for (const { name, mol } of items) {
    const n = mol.atoms.length;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const own = mol.atoms[i].centre?.atoms.includes(j) || mol.atoms[j].centre?.atoms.includes(i);
      if (!own) assert.ok(d(mol, i, j) >= 0.45, `${name}: atoms ${i} and ${j} are ${d(mol, i, j).toFixed(3)} apart`);
    }
  }
});

test('π centres sit at the middle of their atoms', () => {
  for (const { name, mol } of items) mol.atoms.forEach((a) => {
    if (!a.centre) return;
    const ps = a.centre.atoms.map((i) => mol.atoms[i].location);
    const mx = ps.reduce((s, p) => s + p[0], 0) / ps.length, my = ps.reduce((s, p) => s + p[1], 0) / ps.length;
    assert.ok(Math.hypot(a.location[0] - mx, a.location[1] - my) < 0.01, name);
  });
});
