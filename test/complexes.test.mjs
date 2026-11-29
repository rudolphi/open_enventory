// Metal complexes handed on to the lab journal (src/mdl.ts coordinate): the V2000 form open enventory holds them in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMol, writeMol, setPiForm } from '../src/mdl.ts';

// A V2000 molfile from [symbol, x, y] atoms and [a, b, type] bonds (1-based).
const molfile = (atoms, bonds) => ['', '  test', '', `${String(atoms.length).padStart(3)}${String(bonds.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
  ...atoms.map(([s, x, y]) => `${x.toFixed(4).padStart(10)}${y.toFixed(4).padStart(10)}    0.0000 ${s.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`),
  ...bonds.map(([a, b, t]) => `${String(a).padStart(3)}${String(b).padStart(3)}${String(t).padStart(3)}  0  0  0  0`), 'M  END', ''].join('\n');
const ring = (n, cx, cy, r) => Array.from({ length: n }, (_, k) => ['C', cx + r * Math.cos(Math.PI / 2 + 2 * Math.PI * k / n), cy + 0.45 * r * Math.sin(Math.PI / 2 + 2 * Math.PI * k / n)]);
// Bond lines of a written molfile: [a, b, type] (1-based), and its M  RAD lines.
const bondsOf = (text) => { const l = text.split('\n'), n = +l[3].slice(0, 3), m = +l[3].slice(3, 6); return l.slice(4 + n, 4 + n + m).map((s) => [+s.slice(0, 3), +s.slice(3, 6), +s.slice(6, 9)]); };
const symbolsOf = (text) => { const l = text.split('\n'), n = +l[3].slice(0, 3); return l.slice(4, 4 + n).map((s) => s.slice(31, 34).trim()); };
const toMetal = (text, metal) => { const sym = symbolsOf(text); return bondsOf(text).filter(([a, b]) => (sym[a - 1] === metal) !== (sym[b - 1] === metal)); };

// ferrocene drawn with the metal bonded to each Cp atom (as a lab journal holds it): read as η5, written back the same way
const ferrocene = molfile([['Fe', 0, 0], ...ring(5, 0, 1.6, 1), ...ring(5, 0, -1.6, 1)],
  [2, 7].flatMap((o) => [0, 1, 2, 3, 4].flatMap((k) => [[o + k, o + (k + 1) % 5, k === 0 || k === 2 ? 2 : 1], [1, o + k, 1]])));
// Ru(η3-allyl)(η4-COD): the COD's double bonds bonded side-on (type 8 to both atoms of each)
const cod = [[-1.0, -1.5], [-0.6, -2.3], [0.4, -2.8], [1.3, -2.4], [1.4, -1.5], [0.9, -0.8], [-0.1, -0.6], [-0.9, -0.8]].map(([x, y]) => ['C', x, y]);
const ruAllylCod = molfile([['Ru', 0, 0], ['C', -0.9, 1.3], ['C', 0, 1.8], ['C', 0.9, 1.3], ...cod],
  [[2, 3, 1], [3, 4, 1], [1, 2, 1], [1, 3, 1], [1, 4, 1], ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [5 + k, 5 + (k + 1) % 8, k === 0 || k === 4 ? 2 : 1]), [1, 5, 8], [1, 6, 8], [1, 9, 8], [1, 10, 8]]);
const zeise = molfile([['Pt', 0, 0], ['Cl', -1, 0], ['Cl', 1, 0], ['Cl', 0, -1], ['C', -0.4, 1], ['C', 0.4, 1]], [[1, 2, 1], [1, 3, 1], [1, 4, 1], [5, 6, 2], [1, 5, 8], [1, 6, 8]]);
const nico4 = molfile([['Ni', 0, 0], ['C', 1, 0], ['O', 2, 0], ['C', -1, 0], ['O', -2, 0], ['C', 0, 1], ['O', 0, 2], ['C', 0, -1], ['O', 0, -2]],
  [[1, 2, 1], [2, 3, 3], [1, 4, 1], [4, 5, 3], [1, 6, 1], [6, 7, 3], [1, 8, 1], [8, 9, 3]]);

test('classic: Cp bonded to the metal with a single bond from each atom, the ring single', () => {
  setPiForm('classic');
  const out = writeMol(readMol(ferrocene));
  assert.deepEqual(toMetal(out, 'Fe').map(([, , t]) => t), Array(10).fill(1));
  assert.ok(bondsOf(out).every(([, , t]) => t === 1), 'every bond single (no aromatic, no type 8)');
  assert.ok(!/^M {2}RAD/m.test(out));
});

test('classic: allyl with single bonds and no radical, the COD (η2 olefins) with no bond to the metal', () => {
  setPiForm('classic');
  const out = writeMol(readMol(ruAllylCod));
  assert.equal(toMetal(out, 'Ru').length, 3, 'the allyl\'s three bonds only');
  assert.ok(toMetal(out, 'Ru').every(([, , t]) => t === 1));
  assert.equal(bondsOf(out).filter(([, , t]) => t === 2).length, 2, 'the COD keeps its two double bonds');
  assert.ok(!/^M {2}RAD/m.test(out));
});

test('classic: an olefin side-on (Zeise) with no bond to the metal', () => {
  setPiForm('classic');
  const out = writeMol(readMol(zeise));
  assert.equal(toMetal(out, 'Pt').length, 3, 'the three chlorides only');
  assert.equal(bondsOf(out).filter(([, , t]) => t === 2).length, 1);
});

test('classic: donors keep type 8 (CO as C-#O+), so that their hydrogens stay right', () => {
  setPiForm('classic');
  const out = writeMol(readMol(nico4));
  assert.deepEqual(toMetal(out, 'Ni').map(([, , t]) => t), [8, 8, 8, 8]);
});

test('classic, read back: Cp and allyl are η again', () => {
  setPiForm('classic');
  const again = readMol(writeMol(readMol(ruAllylCod)));
  assert.equal(again.atoms.filter((a) => a.centre).length, 1, 'one bond to the middle of the allyl');
  const fc = readMol(writeMol(readMol(ferrocene)));
  assert.equal(fc.atoms.filter((a) => a.centre).length, 2, 'one to each Cp ring');
});

test('any: the earlier form (type 8 to each atom, allyl radical) stays available', () => {
  setPiForm('any');
  try {
    const out = writeMol(readMol(ruAllylCod));
    assert.ok(toMetal(out, 'Ru').every(([, , t]) => t === 8));
    assert.ok(/^M {2}RAD/m.test(out));
  } finally { setPiForm('classic'); }
});

// ---- V3000 ----
const v30lines = (text) => text.split('\n').filter((l) => l.startsWith('M  V30 ')).map((l) => l.slice(7));
const v30bonds = (text) => { const l = v30lines(text), s = l.indexOf('BEGIN BOND'), e = l.indexOf('END BOND'); return l.slice(s + 1, e).map((x) => x.split(' ')); };
// two drawings side by side as one (for a reaction): the second's atom numbers shifted
const join = (a, b) => ({ atoms: [...a.atoms, ...b.atoms.map((x) => ({ ...x, location: [x.location[0] + 10, x.location[1], 0], ...(x.centre ? { centre: { ...x.centre, atoms: x.centre.atoms.map((i) => i + a.atoms.length) } } : {}) }))],
  bonds: [...a.bonds, ...b.bonds.map((x) => ({ ...x, atoms: x.atoms.map((i) => i + a.atoms.length) }))] });

test('V3000: each Cp one multi-centre bond to a star atom (ENDPTS, ATTACH=ALL)', async () => {
  const { writeMolV3000 } = await import('../src/mdl.ts');
  const out = writeMolV3000(readMol(ferrocene));
  assert.match(out.split('\n')[3], /V3000$/);
  const multi = v30bonds(out).filter((b) => b.some((f) => f.startsWith('ENDPTS=')));
  assert.equal(multi.length, 2);
  assert.ok(multi.every((b) => b.includes('ATTACH=ALL') && b[1] === '1'));
  assert.equal(v30bonds(out).length, 12, 'ten ring bonds and two to the middles');
  assert.equal(v30lines(out).filter((l) => / \* /.test(l)).length, 2, 'two star atoms');
});

test('V3000: donors with coordinative bonds (type 9), read back as plain bonds', async () => {
  const { writeMolV3000 } = await import('../src/mdl.ts');
  const out = writeMolV3000(readMol(nico4));
  assert.equal(v30bonds(out).filter((b) => b[1] === '9').length, 4);
  const back = readMol(out);
  assert.ok(back.bonds.every((b) => !b.display && !b.query), 'no dative arrow, no query bond');
  assert.ok(back.atoms.every((a) => !a.charge), 'CO without its charges');
});

test('V3000: read back, the complex is drawn as before (η centres, allyl without radical)', async () => {
  const { writeMolV3000 } = await import('../src/mdl.ts');
  assert.equal(readMol(writeMolV3000(readMol(ferrocene))).atoms.filter((a) => a.centre).length, 2);
  const ru = readMol(writeMolV3000(readMol(ruAllylCod)));
  assert.equal(ru.atoms.filter((a) => a.centre).length, 3, 'allyl and the COD\'s two double bonds');
  assert.ok(ru.atoms.every((a) => !a.radical));
});

test('V3000 RXN: written and read back with its reactants and products', async () => {
  const { writeRxnV3000, readRxn } = await import('../src/mdl.ts');
  const a = readMol(ferrocene), b = readMol(nico4), m = join(a, b);
  const out = writeRxnV3000(m, { reactants: [a.atoms.map((_, i) => i)], products: [b.atoms.map((_, i) => i + a.atoms.length)], agents: [] });
  assert.match(out, /^\$RXN V3000/);
  assert.match(out, /M {2}V30 COUNTS 1 1\n/);
  const back = readRxn(out);
  assert.equal(back.atoms.filter((x) => x.centre).length, 2, 'the ferrocene\'s centres');
  assert.equal(back.atoms.filter((x) => x.label === 'Ni').length, 1);
  assert.equal(back.arrows?.length, 1);
});

test("η3 benzyl: Pd on CH2, C(ipso) and C(ortho), the rest of the ring a diene; read back as one η3 group, written back the same", () => {
  const text = "\n  VectorMol2\n\n  8 10  0  0  0  0  0  0  0  0999 V2000\n   -0.5505    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.8495    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.8495   -1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.5505   -2.2500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.7485   -1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.7485    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.5505    2.2500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.8495    1.9500    0.0000 Pd  0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0  0  0  0\n  2  3  2  0  0  0  0\n  3  4  1  0  0  0  0\n  4  5  2  0  0  0  0\n  5  6  1  0  0  0  0\n  6  1  1  0  0  0  0\n  1  7  1  0  0  0  0\n  8  7  1  0  0  0  0\n  8  1  1  0  0  0  0\n  8  6  1  0  0  0  0\nM  END\n";
  const m = readMol(text);
  const centres = m.atoms.filter((a) => a.centre);
  assert.equal(centres.length, 1);
  assert.equal(centres[0].centre.atoms.length, 3);
  const body = (t) => t.split("\n").slice(3).join("\n");
  assert.equal(body(writeMol(m)), body(text));
});

test("η3 enolate in V2000: formally the C-bound enolate, Pd–CH2–C(=O)OMe, no bond from Pd to O or the carbonyl C", () => {
  const at = (label, x, y, rest = {}) => ({ label, location: [x, y, 0], ...rest });
  // as the η tool draws it: the chain single, its centre point bonded to Pd
  const m = { atoms: [at("C", -1.3, -0.75), at("C", 0, 0), at("O", 0, 1.5), at("O", 1.3, -0.75), at("C", 1.3, -2.25), at("Pd", -1.5, 1.6), at("C", -0.4, 0.4, { centre: { atoms: [0, 1, 2] } })],
    bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [1, 2], type: 1 }, { atoms: [1, 3], type: 1 }, { atoms: [3, 4], type: 1 }, { atoms: [5, 6], type: 1 }] };
  const text = writeMol(m), lines = text.split("\n"), na = +lines[3].slice(0, 3), nb = +lines[3].slice(3, 6);
  const bonds = lines.slice(4 + na, 4 + na + nb).map((l) => [+l.slice(0, 3), +l.slice(3, 6), +l.slice(6, 9)]);
  const labels = lines.slice(4, 4 + na).map((l) => l.slice(31, 34).trim()), pd = labels.indexOf("Pd") + 1;
  const toPd = bonds.filter((b) => b[0] === pd || b[1] === pd).map((b) => (b[0] === pd ? b[1] : b[0]));
  assert.deepEqual(toPd, [1], "Pd only on the CH2");
  assert.ok(bonds.some((b) => b.slice(0, 2).sort().join() === "2,3" && b[2] === 2), "C=O double");
  assert.ok(bonds.some((b) => b.slice(0, 2).sort().join() === "1,2" && b[2] === 1), "CH2–C single");
});
