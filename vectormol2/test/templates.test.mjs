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
// Built in 3D (depth kept, plain bonds): the organometallics and ligands that sit on a metal in space. Their bonds are
// length 1 in space, foreshortened in the picture.
const SPACE = new Set(["Ferrocene", "Cp2ZrCl2", "Cp*M", "(η6-Benzene)M", "(η6-p-Cymene)M", "(Benzene)Cr(CO)3", "NiCl2(PPh3)2 (tetrahedral)", "Ni(CO)4", "Rh2(OAc)4", "dppf", "cod", "nbd"]);

const items = library.flatMap((c) => c.items);
const d = (m, i, j) => Math.hypot(m.atoms[i].location[0] - m.atoms[j].location[0], m.atoms[i].location[1] - m.atoms[j].location[1]);
const d3 = (m, i, j) => Math.hypot(d(m, i, j), m.atoms[i].location[2] - m.atoms[j].location[2]);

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

test('bonds have length 1 in space (within 5%), bonds to a π centre aside', () => {
  for (const { name, mol } of items) for (const b of mol.bonds) if (!b.atoms.some((i) => mol.atoms[i].centre)) {
    const l = d3(mol, ...b.atoms);
    assert.ok(Math.abs(l - 1) <= 0.05, `${name}: bond ${b.atoms} has length ${l.toFixed(3)}`);
  }
});

// What a turn in 3D (Ctrl and the turn handle) shows: a π ring flat, square to the axis from its metal through its
// middle, its η point at its middle in space; a tetrahedral metal's bonds at 109.5°.
test('3D templates have true 3D geometry (as turning them shows)', () => {
  const v = (m, i) => m.atoms[i].location, minus = (a, b) => a.map((x, k) => x - b[k]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(...a), dotp = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
  const deg = (a, b) => (Math.acos(Math.min(1, Math.abs(dotp(a, b)) / (norm(a) * norm(b)))) * 180) / Math.PI;
  for (const { name, mol } of items) if (SPACE.has(name)) mol.atoms.forEach((a, c) => {
    if (!a.centre || a.centre.atoms.length < 5) return;
    const ring = a.centre.atoms, mid = [0, 1, 2].map((k) => ring.reduce((s, i) => s + v(mol, i)[k], 0) / ring.length);
    assert.ok(norm(minus(v(mol, c), mid)) < 0.01, `${name}: η point ${c} off its ring's middle in space`);
    const normal = cross(minus(v(mol, ring[0]), mid), minus(v(mol, ring[1]), mid));
    for (const i of ring) assert.ok(Math.abs(dotp(minus(v(mol, i), mid), normal)) / norm(normal) < 0.01, `${name}: ring of ${c} not flat`);
    const metal = mol.bonds.find((b) => b.atoms.includes(c)).atoms.find((i) => i !== c);
    assert.ok(deg(minus(v(mol, metal), mid), normal) < 1, `${name}: ring of ${c} not square to its metal's axis (${deg(minus(v(mol, metal), mid), normal).toFixed(1)}°)`);
  });
  for (const name of ["Ni(CO)4", "NiCl2(PPh3)2 (tetrahedral)"]) {
    const { mol } = items.find((i) => i.name === name), ls = mol.bonds.filter((b) => b.atoms.includes(0)).map((b) => minus(v(mol, b.atoms.find((i) => i)), v(mol, 0)));
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      const t = (Math.acos(dotp(ls[p], ls[q]) / (norm(ls[p]) * norm(ls[q]))) * 180) / Math.PI;
      assert.ok(Math.abs(t - 109.47) < 1, `${name}: ${t.toFixed(1)}°`);
    }
  }
});

test('flat templates are flat; organometallics are built in 3D, without bold bonds or wedges', () => {
  for (const { name, mol } of items) {
    const deep = mol.atoms.some((a) => Math.abs(a.location[2]) > 1e-9);
    assert.equal(deep, SPACE.has(name), name);
    if (SPACE.has(name)) assert.ok(mol.bonds.every((b) => !b.stereo && !b.display), name);
  }
});

test('no two atoms closer than 0.45 in the picture (a π centre and its own ring atoms aside; a bond seen at a slant in a 3D template 0.3)', () => {
  for (const { name, mol } of items) {
    const n = mol.atoms.length, bonded = new Set(mol.bonds.map((b) => `${Math.min(...b.atoms)} ${Math.max(...b.atoms)}`));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const own = mol.atoms[i].centre?.atoms.includes(j) || mol.atoms[j].centre?.atoms.includes(i);
      const least = SPACE.has(name) && bonded.has(`${i} ${j}`) ? 0.3 : 0.45;
      if (!own) assert.ok(d(mol, i, j) >= least, `${name}: atoms ${i} and ${j} are ${d(mol, i, j).toFixed(3)} apart`);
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
