// The engine's own parts: labels, rings, editing, drawing, valence and the V3000 reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLabelSmiles, isElementSymbol, isQueryLabel } from '../src/core/labels.ts';
import { findRings, findRingBonds, getKekuleBonds } from '../src/core/rings.ts';
import * as E from '../src/core/edit.ts';
import { drawMolecule, reverseLabel, drawArrow } from '../src/core/draw.ts';
import { getImplicitHydrogens } from '../src/core/chem.ts';
import { readMolfileV3000 } from '../src/v3000.ts';
import { writeMolV3000 } from '../src/mdl.ts';

const STYLE = { bond: 19.2, line: 0.8, bold: 2.67, spacing: 3.46, hash: 3.33, margin: 1.7, size: 13.33, font: 'Arial' };
const measure = (t, s) => t.length * s * 0.6;
const atom = (label, x, y, rest = {}) => ({ label, location: [x, y, 0], ...rest });
const angleAt = (m, i, j, k) => { const a = m.atoms[i].location, b = m.atoms[j].location, c = m.atoms[k].location; const u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]]; return Math.acos((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v)) * 180 / Math.PI; };

test('written labels read as chemists write them, the attaching atom first', () => {
  const want = { OMe: 'OC', CO2Et: 'C(=O)OCC', COOH: 'C(=O)O', CHO: 'C=O', COMe: 'C(=O)C', 'C(O)Me': 'C(=O)C', NHBoc: 'NC(=O)OC(C)(C)C', CF3: 'C(F)(F)F',
    NO2: '[N+](=O)[O-]', CN: 'C#N', 'SO3-': 'S(=O)(=O)[O-]', 'COO-': 'C(=O)[O-]', 'BF3-': '[B-](F)(F)F', SO2Me: 'S(=O)(=O)C', C6H5: 'c1ccccc1', C2H5: 'CC',
    NC: '[N+]#[C-]', OCN: 'OC#N', MeO: 'OC', PhCH2: 'Cc1ccccc1', F3C: 'C(F)(F)F', HO: 'O', H2N: 'N', MeO2C: 'C(=O)OC', 'CH(CH3)2': 'C(C)C', 'B(OH)2': 'B(O)O', 'CH=CH2': 'C=C', 'Fe3+': '[Fe+3]' };
  for (const [label, smiles] of Object.entries(want)) assert.equal(getLabelSmiles(label), smiles, label);
  for (const label of ['Xyz', 'C(', '()', 'qq']) assert.equal(getLabelSmiles(label), undefined, label);
  assert.ok(isElementSymbol('Pd') && !isElementSymbol('Me') && isQueryLabel('R1') && isQueryLabel('ALK') && !isQueryLabel('Ph'));
});

test('labels written from the right', () => {
  const want = { OMe: 'MeO', CO2Et: 'EtO2C', NH2: 'H2N', COOH: 'HOOC', NO2: 'O2N', CF3: 'F3C', 'B(OH)2': '(HO)2B', 'SO3-': 'O3S-', NHBoc: 'BocHN', OtBu: 'tBuO', OTBS: 'TBSO', 'NMe3+': 'Me3N+' };
  for (const [label, reversed] of Object.entries(want)) assert.equal(reverseLabel(label), reversed, label);
});

test('rings, ring bonds and Kekulé structures', () => {
  const naph = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [4, 6], [6, 7], [7, 8], [8, 9], [9, 5]];
  assert.equal(findRings(10, naph).length, 2);
  assert.deepEqual(findRingBonds(11, [...naph, [0, 10]]).at(-1), false);
  const pick = getKekuleBonds(naph, [...Array(10).keys()]);
  assert.equal(pick.filter(Boolean).length, 5);
  const count = new Array(10).fill(0);
  naph.forEach((b, k) => { if (pick[k]) b.forEach((i) => count[i]++); });
  assert.ok(count.every((c) => c === 1));
});

test('valence: hydrogens from element, charge and bonds', () => {
  assert.equal(getImplicitHydrogens('C', 0, 1), 3); assert.equal(getImplicitHydrogens('N', 1, 1), 3); assert.equal(getImplicitHydrogens('O', -1, 1), 0);
  assert.equal(getImplicitHydrogens('B', -1, 0), 4); assert.equal(getImplicitHydrogens('S', 0, 4), 0); assert.equal(getImplicitHydrogens('C', 0, 1, 1), 2); assert.equal(getImplicitHydrogens('Pd', 0, 2), 0);
});

test('rings and chains are drawn regular', () => {
  const b = E.insertRing({ atoms: [], bonds: [] }, 6, true, { point: [0, 0] });
  assert.equal(b.atoms.length, 6);
  assert.deepEqual(b.bonds.map((x) => x.type), [2, 1, 2, 1, 2, 1]);
  for (let k = 0; k < 6; k++) assert.ok(Math.abs(angleAt(b, k, (k + 1) % 6, (k + 2) % 6) - 120) < 1e-6);
  const n = E.insertRing(b, 6, true, { bond: 0 });
  assert.equal(n.atoms.length, 10); assert.equal(n.bonds.length, 11);
  let c = E.addBond({ atoms: [], bonds: [] }, [0, 0]);
  c = E.addBond(c, 1); c = E.addBond(c, 2);
  assert.ok(Math.abs(angleAt(c, 0, 1, 2) - 120) < 1e-6 && Math.abs(angleAt(c, 1, 2, 3) - 120) < 1e-6);
  assert.ok((c.atoms[1].location[1] - c.atoms[0].location[1]) * (c.atoms[2].location[1] - c.atoms[1].location[1]) < 0, 'zig-zag');
  const chain = E.drawChain({ atoms: [], bonds: [] }, [0, 0], [4, 0]);
  assert.equal(chain.bonds, 4);
});

test('a click on a plain bond raises its order as far as its atoms allow', () => {
  let m = { atoms: [atom('C', 0, 0), atom('C', 1, 0)], bonds: [{ atoms: [0, 1], type: 1 }] };
  const orders = [];
  for (let k = 0; k < 4; k++) { m = E.cycleBondOrder(m, 0); orders.push(m.bonds[0].type); }
  assert.deepEqual(orders, [2, 3, 1, 2]);
  const o = { atoms: [atom('C', 0, 0), atom('O', 1, 0), atom('C', -1, 0)], bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [0, 2], type: 1 }] };
  assert.deepEqual([E.cycleBondOrder(o, 0).bonds[0].type, E.cycleBondOrder(E.cycleBondOrder(o, 0), 0).bonds[0].type], [2, 1]);
});

test('wedges point from the atom with more bonds; the same key turns them round', () => {
  const m = { atoms: [atom('C', 0, 0), atom('C', 1, 0), atom('C', -1, 0), atom('C', 0, 1)], bonds: [{ atoms: [1, 0], type: 1 }, { atoms: [0, 2], type: 1 }, { atoms: [0, 3], type: 1 }] };
  const w = E.setBondByKey(m, 0, { type: 1, stereo: 1 });
  assert.deepEqual(w.bonds[0].atoms, [0, 1]);
  assert.deepEqual(E.setBondByKey(w, 0, { type: 1, stereo: 1 }).bonds[0].atoms, [1, 0]);
});

test('charges follow the bonds; a charge set by hand stays', () => {
  const n = { atoms: [atom('N', 0, 0), atom('C', 1, 0), atom('C', -1, 0), atom('C', 0, 1)], bonds: [[0, 1], [0, 2], [0, 3]].map((a) => ({ atoms: a, type: 1 })) };
  const four = E.setAutoCharges(n, E.addBond(n, 0));
  assert.equal(four.atoms[0].charge, 1);
  assert.equal(E.setAutoCharges(four, E.removeAtom(four, 4)).atoms[0].charge, undefined);
  const hand = { ...n, atoms: n.atoms.map((a, i) => (i === 0 ? { ...a, charge: -1 } : a)) };
  assert.equal(E.setAutoCharges(hand, E.addBond(hand, 0)).atoms[0].charge, -1);
});

test('deleting an atom takes the bare carbons it leaves alone; a π centre goes with its ligand', () => {
  const m = { atoms: [atom('O', 0, 0), atom('C', 1, 0)], bonds: [{ atoms: [0, 1], type: 1 }] };
  assert.equal(E.removeAtom(m, 0).atoms.length, 0);
  const cp = E.insertRing({ atoms: [], bonds: [] }, 5, false, { point: [0, 0] });
  const fe = { ...cp, atoms: [...cp.atoms, atom('Fe', 0, -2), atom('C', 0, 0, { centre: { atoms: [0, 1, 2, 3, 4] } })], bonds: [...cp.bonds, { atoms: [5, 6], type: 1 }] };
  const left = E.removeAtoms(fe, new Set([0, 1, 2, 3]));
  assert.ok(!left.atoms.some((a) => a.centre), 'centre with one atom left goes');
  assert.ok(left.atoms.some((a) => a.label === 'Fe'));
});

test('Group and Ungroup: a group comes back as it was drawn', () => {
  let m = E.addChainAtoms({ atoms: [], bonds: [] }, [0, 0], 4).mol;
  const g = E.createGroup(m, 1, new Set([1, 2, 3]), 'Pr');
  assert.equal(g.atoms.length, 2); assert.equal(g.atoms[1].text, 'Pr');
  const back = E.expandGroup(g, 1, g.atoms[1].inner);
  assert.equal(back.atoms.length, 4); assert.equal(back.bonds.length, 3);
  for (const b of back.bonds) assert.ok(Math.abs(Math.hypot(back.atoms[b.atoms[0]].location[0] - back.atoms[b.atoms[1]].location[0], back.atoms[b.atoms[0]].location[1] - back.atoms[b.atoms[1]].location[1]) - 1) < 1e-6);
});

test('moved atoms on top of others join them', () => {
  const m = { atoms: [atom('C', 0, 0), atom('C', 1, 0), atom('O', 1.05, 0), atom('C', 2, 0)], bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [2, 3], type: 1 }] };
  const r = E.mergeOverlappingAtoms(m, new Set([2, 3]));
  assert.ok(r.joined); assert.equal(r.mol.atoms.length, 3); assert.equal(r.mol.atoms[1].label, 'O');
});

test('normalise: median bond 1, centred', () => {
  const m = E.normaliseMolecule({ atoms: [atom('C', 10, 10), atom('C', 13, 10), atom('C', 16, 10)], bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [1, 2], type: 1 }] });
  assert.deepEqual(m.atoms.map((a) => a.location[0]), [-1, 0, 1]);
});

test('the drawing: bonds stop at labels, double bonds sit inside rings, no NaN', () => {
  const b = E.insertRing({ atoms: [], bonds: [] }, 6, true, { point: [0, 0] });
  const d = drawMolecule(b, STYLE, measure);
  assert.equal(d.strokes.length, 9, 'six bonds and three inner lines');
  const m = { atoms: [atom('C', 0, 0), atom('O', 1, 0)], bonds: [{ atoms: [0, 1], type: 1 }] };
  const dm = drawMolecule(m, STYLE, measure);
  const end = dm.strokes[0].d.match(/L([-\d.]+)/)[1];
  assert.ok(+end < 19.2 - 3, 'the bond stops short of O');
  assert.ok(dm.texts.some((t) => t.runs.map((r) => r.text).join('') === 'OH'));
  for (const s of [...d.strokes, ...dm.strokes]) assert.ok(!s.d.includes('NaN'));
  for (const kind of ['reaction', 'equilibrium', 'resonance', 'retro', 'nogo', 'curved', 'line']) assert.ok(drawArrow({ id: 1, kind, from: [0, 0], to: [3, 0] }, STYLE, 19.2).length > 0, kind);
});

test('V3000: written and read back, with charges, stereo and a π ligand', () => {
  const cp = E.insertRing({ atoms: [], bonds: [] }, 5, false, { point: [0, 0] });
  const m = { ...cp, atoms: [...cp.atoms, atom('Fe', 0, -2), atom('C', 0, 0, { centre: { atoms: [0, 1, 2, 3, 4] } }), atom('N', 3, 0, { charge: 1 }), atom('C', 4, 0)], bonds: [...cp.bonds, { atoms: [5, 6], type: 1 }, { atoms: [7, 8], type: 1, stereo: 1 }] };
  const text = writeMolV3000(m);
  const back = readMolfileV3000(text);
  assert.ok(back.atoms.some((a) => a.label === 'N' && a.charge === 1));
  assert.ok(back.bonds.some((b) => b.stereo === 1));
  assert.throws(() => readMolfileV3000('garbage'));
});

test('an atom of an η group counts its bond to the metal: the O of an η3 enolate has no H', () => {
  const m = { atoms: [atom('C', 0, 0), atom('C', 1, 0.5), atom('O', 1, 1.8), atom('Pd', -0.5, 2), atom('C', 0.6, 0.8, { centre: { atoms: [0, 1, 2] } })],
    bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [1, 2], type: 1 }, { atoms: [3, 4], type: 1 }] };
  const d = drawMolecule(m, STYLE, measure);
  assert.ok(d.texts.some((t) => t.runs.map((r) => r.text).join('') === 'O'));
  assert.ok(!d.texts.some((t) => t.runs.map((r) => r.text).join('') === 'OH'));
});
