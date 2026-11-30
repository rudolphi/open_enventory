// The drawing of a structure or reaction: strokes (bond lines, wedges, arrows) and text runs (atom labels), in screen
// px with y down, for the editor to put into SVG. Bonds are stroked lines with round ends; a label sits with the atom it
// stands for on its atom, and the bonds stop short of it.
import { add, AROMATIC, cross, dist, dot, HBOND, len, mul, getBondOrder, QUADRUPLE, rot, sub, unit, type Arrow, type Atom, type Bond, type Molecule, type P } from "./model.ts";
import { findRings } from "./rings.ts";
import { getImplicitHydrogens } from "./chem.ts";
import { getNeighbourLists } from "./edit.ts";
import { writtenUnits } from "./labels.ts";

// Sizes in px. bond: px per bond length.
export type Style = { bond: number; line: number; bold: number; spacing: number; hash: number; margin: number; size: number; font: string };
export type Run = { text: string; shift?: "sub" | "super" };
export type TextItem = { x: number; y: number; runs: Run[]; size: number; colour?: string };
export type Stroke = { d: string; width: number; colour?: string; dash?: string; fill?: boolean; opacity?: number };
export type Box = [number, number, number, number]; // left, top, right, bottom (px, y down)
// ink: each atom's box (its label's, or its point); label: each labelled atom's label box.
export type Drawing = { strokes: Stroke[]; texts: TextItem[]; box: Box; ink: Box[]; label: (Box | undefined)[] };
// The width of a text in px at a size.
export type Measure = (text: string, size: number) => number;

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
const pathOf = (pts: P[], close = false) => "M" + pts.map((q) => `${f2(q[0])} ${f2(q[1])}`).join("L") + (close ? "Z" : "");
const H_FIRST = new Set(["O", "S", "Se", "Te", "F", "Cl", "Br", "I"]);
const SUB = 0.72; // a subscript's size against the label's
const CAP = 0.72; // a capital's height against the font size

// ---- Labels ----

// A written label as it reads from the right (the bond comes from the right): OMe as MeO, CO2Et as EtO2C, NH2 as H2N,
// COOH as HOOC. Hydrogens go before the atom they are on; a charge stays at the end.
export function reverseLabel(text: string): string {
  const w = writtenUnits(text);
  if (!w || w.units.length < 2) return text;
  // Each H (and its count) joins the unit before it, then the units reverse, the H first in each.
  const groups: string[][] = [];
  for (const u of w.units) { if (u.h && groups.length) groups[groups.length - 1].push(u.raw); else groups.push([u.raw]); }
  const flip = (g: string) => { const m = /^\((.*)\)(\d*)$/.exec(g); return m ? `(${reverseLabel(m[1])})${m[2]}` : g; };
  // A bond sign (CH=CH2) stays between the same two units.
  return groups.reverse().map((g) => {
    const sign = /^[=≡#-]/.exec(g[0])?.[0] ?? "", first = g[0].slice(sign.length);
    return (g.length > 1 ? g.slice(1).join("") + flip(first) : flip(first)) + sign;
  }).join("") + w.charge;
}
// Runs of a written label: counts as subscripts, a charge at the end as a superscript; a mass number at the start
// (13C) as a superscript.
function runsOf(text: string): Run[] {
  const out: Run[] = [], m = /^(.*?)((?:\d?[+\-−])|(?:[+\-−]\d?))?$/.exec(text)!;
  let body = m[1];
  const iso = /^(\d+)(?=[A-Z])/.exec(body);
  if (iso) { out.push({ text: iso[1], shift: "super" }); body = body.slice(iso[1].length); }
  for (const part of body.match(/\d+|\D+/g) ?? []) out.push(/^\d+$/.test(part) ? { text: part, shift: "sub" } : { text: part });
  if (m[2]) out.push({ text: m[2].replace("-", "−"), shift: "super" });
  return out;
}
const chargeText = (c: number) => (c ? `${Math.abs(c) > 1 ? Math.abs(c) : ""}${c > 0 ? "+" : "−"}` : "");

// ---- Geometry helpers in px ----

// Where the segment from p (inside the box) to q leaves the box grown by m: the point to stop at.
function leaveBox(p: P, q: P, b: Box, m: number): P {
  const [x0, y0, x1, y1] = [b[0] - m, b[1] - m, b[2] + m, b[3] + m], d = sub(q, p);
  let t = 1;
  if (d[0] > 1e-9) t = Math.min(t, (x1 - p[0]) / d[0]); else if (d[0] < -1e-9) t = Math.min(t, (x0 - p[0]) / d[0]);
  if (d[1] > 1e-9) t = Math.min(t, (y1 - p[1]) / d[1]); else if (d[1] < -1e-9) t = Math.min(t, (y0 - p[1]) / d[1]);
  return add(p, mul(d, Math.max(0, t)));
}
const inside = (p: P, b: Box) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3];
// A segment shortened where it runs into the label boxes of either end (each box holds its own end).
function clip(p: P, q: P, bp: Box | undefined, bq: Box | undefined, m: number): [P, P] | undefined {
  let a = p, b = q;
  if (bp && inside(p, bp)) a = leaveBox(p, q, bp, m);
  if (bq && inside(q, bq)) b = leaveBox(q, p, bq, m);
  return dot(sub(b, a), sub(q, p)) <= 0 ? undefined : [a, b];
}

// The ellipse a ring's inscribed circle becomes when the ring is seen at a slant (a regular ring turned in space and
// projected, which is an affine image of it): from the spread of its points about the middle, whose two axes are those
// of the ring's own ellipse; scaled from its circumcircle to its incircle. Undefined for a ring seen face on (axes
// within 8% of each other), which keeps its round circle. Semi-axes in px; axis: the long one's direction.
export function ringEllipse(pts: P[], c: P): { major: number; minor: number; axis: P } | undefined {
  const n = pts.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of pts) { const d = sub(p, c); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
  // A regular n-gon of circumradius R has a spread of R²/2 along every axis, so R along an axis is √(2·spread).
  [xx, xy, yy] = [(2 * xx) / n, (2 * xy) / n, (2 * yy) / n];
  const mean = (xx + yy) / 2, half = Math.hypot((xx - yy) / 2, xy), l1 = mean + half, l2 = Math.max(0, mean - half);
  if (l1 <= 0 || Math.sqrt(l2 / l1) > 0.92) return undefined;
  const k = Math.cos(Math.PI / n), angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { major: Math.sqrt(l1) * k, minor: Math.sqrt(l2) * k, axis: [Math.cos(angle), Math.sin(angle)] };
}

// ---- The drawing ----

export function drawMolecule(mol: Molecule, s: Style, measure: Measure): Drawing {
  const L = s.bond, px = (i: number): P => [mol.atoms[i].location[0] * L, -mol.atoms[i].location[1] * L];
  const strokes: Stroke[] = [], texts: TextItem[] = [];
  const nbrs = getNeighbourLists(mol), shownN = nbrs.map((list) => list.filter((j) => !mol.atoms[j].hidden));
  // Bond orders at each atom; an atom of a π ligand (an η group) also counts its bond to the metal through the
  // group's centre point, so the O of an η3 enolate is O, not OH.
  const used = mol.atoms.map((_, i) => mol.bonds.reduce((t, b) => t + (b.atoms.includes(i) ? getBondOrder(b.type) : 0), 0));
  mol.atoms.forEach((a, k) => { if (a.centre && mol.bonds.some((b) => b.atoms.includes(k))) for (const i of a.centre.atoms) if (used[i] !== undefined) used[i] += 1; });
  const labelBox: (Box | undefined)[] = mol.atoms.map(() => undefined), keyBox: (Box | undefined)[] = mol.atoms.map(() => undefined);
  const cap = s.size * CAP, w = (t: string, size = s.size) => measure(t, size);
  const runWidth = (runs: Run[]) => runs.reduce((t, r) => t + w(r.text, r.shift ? s.size * SUB : s.size), 0);

  // Labels first: the bonds stop at them.
  mol.atoms.forEach((a, i) => {
    if (a.hidden || a.centre) return;
    const ns = shownN[i], X = px(i), dirs = ns.map((j) => unit(sub(px(j), X)));
    const sumX = dirs.reduce((t, d) => t + d[0], 0);
    const fromRight = ns.length > 0 && sumX > 0.3;
    const plainCarbon = a.label === "C" && !a.text && !a.shown && !a.isotope && ns.length > 0;
    if (plainCarbon) {
      // A skeletal carbon: only its charge and unpaired electrons, beside it.
      if (a.charge) texts.push({ x: X[0] + s.size * 0.25, y: X[1] - s.size * 0.3, runs: [{ text: chargeText(a.charge) }], size: s.size * 0.85, ...(a.colour ? { colour: a.colour } : {}) });
      return;
    }
    let runs: Run[], key: string, keyAt: number, hBelow: Run[] | undefined, hAbove: Run[] | undefined;
    if (a.text) {
      const t = fromRight ? reverseLabel(a.text) : a.text;
      runs = runsOf(t);
      // The atom the label stands for: its first element (from the left), or its last (read from the right).
      const plain = runs.map((r) => (r.shift ? "\u0000".repeat(r.text.length) : r.text)).join("");
      const m = fromRight ? /([A-Z][a-z]?)[^A-Z]*$/.exec(plain) : /^[^A-Z]*([A-Z][a-z]?)/.exec(plain);
      key = m?.[1] ?? plain.slice(0, 1);
      keyAt = m ? (fromRight ? plain.lastIndexOf(m[1]) : plain.indexOf(m[1])) : 0;
      // the key's place in px: the width of everything before it
      let before = 0, seen = 0;
      for (const r of runs) {
        const size = r.shift ? s.size * SUB : s.size;
        if (seen + r.text.length <= keyAt) { before += w(r.text, size); seen += r.text.length; continue; }
        before += w(r.text.slice(0, keyAt - seen), size);
        break;
      }
      keyAt = before;
    } else {
      const h = a.implicitHCount ?? getImplicitHydrogens(a.label, a.charge ?? 0, Math.ceil(used[i]), a.radical);
      const hRuns: Run[] = h ? [{ text: "H" }, ...(h > 1 ? [{ text: String(h), shift: "sub" as const }] : [])] : [];
      const iso: Run[] = a.isotope ? [{ text: String(a.isotope), shift: "super" }] : [];
      const charge: Run[] = a.charge ? [{ text: chargeText(a.charge), shift: "super" }] : [];
      key = a.label;
      // Hydrogens go where no bond is: right, else left, else below or above. On a lone O, S or halogen they come
      // first, as chemists write H2O, H2S and HCl.
      const right = dirs.some((d) => d[0] > 0.5), left = dirs.some((d) => d[0] < -0.5);
      const side = hRuns.length && !ns.length && H_FIRST.has(key) ? "left" : !hRuns.length || !right ? "right" : !left ? "left" : !dirs.some((d) => d[1] > 0.5) ? "below" : "above";
      if (side === "right") runs = [...iso, { text: key }, ...hRuns, ...charge];
      else if (side === "left") runs = [...hRuns, ...iso, { text: key }, ...charge];
      else { runs = [...iso, { text: key }, ...charge]; if (side === "below") hBelow = hRuns; else hAbove = hRuns; }
      keyAt = runWidth(runs.slice(0, runs.findIndex((r) => r.text === key && !r.shift)));
    }
    const kw = w(key), x = X[0] - keyAt - kw / 2, y = X[1] + cap / 2, total = runWidth(runs);
    texts.push({ x, y, runs, size: s.size, ...(a.colour ? { colour: a.colour } : {}) });
    for (const [hr, dy] of [[hBelow, cap * 1.25], [hAbove, -cap * 1.25]] as const) if (hr) texts.push({ x: X[0] - runWidth(hr) / 2, y: y + dy, runs: hr, size: s.size, ...(a.colour ? { colour: a.colour } : {}) });
    labelBox[i] = [x, X[1] - cap * 0.75 - (hAbove ? cap * 1.25 : 0), x + total, X[1] + cap * 0.75 + (hBelow ? cap * 1.25 : 0)];
    keyBox[i] = [X[0] - kw / 2, X[1] - cap / 2 - s.size * 0.06, X[0] + kw / 2, X[1] + cap / 2 + s.size * 0.06];
    // When bonds come from both sides of a long label, the whole label is in their way.
    if (a.text && ns.length > 1) keyBox[i] = labelBox[i];
  });
  // Unpaired electrons: a dot (or two) above the atom or its label.
  mol.atoms.forEach((a, i) => {
    if (!a.radical || a.hidden) return;
    const X = px(i), top = (labelBox[i]?.[1] ?? X[1] - s.size * 0.3) - s.size * 0.18, r = s.line * 1.3;
    const xs = a.radical === 1 ? [X[0]] : [X[0] - r * 2, X[0] + r * 2];
    for (const cx of xs) strokes.push({ d: `M${f2(cx - r)} ${f2(top)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`, width: 0, fill: true, ...(a.colour ? { colour: a.colour } : {}) });
  });

  // Rings: for the side of double bonds, and circles in all-aromatic rings.
  const ringList = findRings(mol.atoms.length, mol.bonds.map((b) => b.atoms));
  const bondKey = (i: number, j: number) => (i < j ? `${i} ${j}` : `${j} ${i}`);
  const ringsOf = new Map<string, number[][]>();
  for (const r of ringList) r.forEach((i, k) => { const key = bondKey(i, r[(k + 1) % r.length]); ringsOf.set(key, [...(ringsOf.get(key) ?? []), r]); });
  const typeOf = new Map(mol.bonds.map((b) => [bondKey(b.atoms[0], b.atoms[1]), b.type]));
  const circled = ringList.filter((r) => r.length >= 5 && r.length <= 8 && r.every((i, k) => typeOf.get(bondKey(i, r[(k + 1) % r.length])) === AROMATIC));
  const inCircle = new Set(circled.flatMap((r) => r.map((i, k) => bondKey(i, r[(k + 1) % r.length]))));
  const centreOf = (r: number[]) => mul(r.reduce((t, i) => add(t, px(i)), [0, 0] as P), 1 / r.length);
  for (const r of circled) {
    const c = centreOf(r), e = ringEllipse(r.map(px), c);
    if (e) {
      // A ring seen at a slant (turned in 3D, or a template in perspective): its circle seen at the same slant.
      const [ax, ay] = e.axis, rx = e.major * 0.62, ry = e.minor * 0.62, deg = (Math.atan2(ay, ax) * 180) / Math.PI;
      strokes.push({ d: `M${f2(c[0] - ax * rx)} ${f2(c[1] - ay * rx)}a${f2(rx)} ${f2(ry)} ${f2(deg)} 1 0 ${f2(2 * ax * rx)} ${f2(2 * ay * rx)}a${f2(rx)} ${f2(ry)} ${f2(deg)} 1 0 ${f2(-2 * ax * rx)} ${f2(-2 * ay * rx)}`, width: s.line });
      continue;
    }
    const apothem = Math.min(...r.map((i, k) => { const p = px(i), q = px(r[(k + 1) % r.length]); return dist(c, mul(add(p, q), 0.5)); }));
    const rr = apothem * 0.62;
    strokes.push({ d: `M${f2(c[0] - rr)} ${f2(c[1])}a${f2(rr)} ${f2(rr)} 0 1 0 ${f2(2 * rr)} 0a${f2(rr)} ${f2(rr)} 0 1 0 ${f2(-2 * rr)} 0`, width: s.line });
  }
  // The side a double bond's second line goes (1: to the left of p→q on screen, -1 right, 0 centred).
  const sideOf = (b: Bond, p: P, q: P): number => {
    const d = sub(q, p);
    if (b.position === "centre") return 0;
    // left and right as seen with y up; on screen (y down) they swap
    if (b.position === "left") return -1;
    if (b.position === "right") return 1;
    const rs = ringsOf.get(bondKey(b.atoms[0], b.atoms[1]));
    if (rs?.length) {
      // The ring with most double bonds (the aromatic one), then the smallest.
      const best = [...rs].sort((x, y) => doubles(y) - doubles(x) || x.length - y.length)[0];
      return Math.sign(cross(d, sub(centreOf(best), p))) || 1;
    }
    let l = 0, r = 0;
    for (const end of b.atoms) for (const j of shownN[end]) {
      if (b.atoms.includes(j)) continue;
      const c = cross(d, sub(px(j), p));
      if (c > 1e-6) l++; else if (c < -1e-6) r++;
    }
    return l > r ? 1 : r > l ? -1 : 0;
  };
  const doubles = (r: number[]) => r.filter((i, k) => { const t = typeOf.get(bondKey(i, r[(k + 1) % r.length])); return t === 2 || t === AROMATIC; }).length;

  const line = (a: P, b: P, width = s.line, extra: Partial<Stroke> = {}) => strokes.push({ d: pathOf([a, b]), width, ...extra });
  for (const b of mol.bonds) {
    const [i, j] = b.atoms, A = mol.atoms[i], B = mol.atoms[j];
    if (!A || !B || A.hidden || B.hidden) continue;
    const p = px(i), q = px(j), colour = b.colour ? { colour: b.colour } : {};
    const seg = clip(p, q, keyBox[i], keyBox[j], s.margin);
    if (!seg) continue;
    const [a, c] = seg, d = sub(c, a), l = len(d);
    if (l < 1e-6) continue;
    const u = unit(d), n: P = [-u[1], u[0]];
    if (b.type === HBOND) { line(a, c, s.line, { ...colour, dash: `${f2(s.line)} ${f2(s.line * 2.5)}` }); continue; }
    if (b.type === 1 && (b.stereo === 1 || b.display === "hollow")) {
      // A wedge: narrow at atoms[0], wide (a quarter of the spacing each side… a fifth of the bond) at atoms[1].
      const half = L * 0.1;
      const tri: P[] = [a, add(c, mul(n, half)), add(c, mul(n, -half))];
      strokes.push({ d: pathOf(tri, true), width: b.display === "hollow" ? s.line : s.line * 0.5, fill: b.display !== "hollow", ...colour });
      continue;
    }
    if (b.type === 1 && b.stereo === 6) {
      // A hashed wedge: rungs across, growing from atoms[0] to atoms[1].
      const half = L * 0.1, count = Math.max(3, Math.round(l / s.hash));
      let dd = "";
      for (let k = 1; k <= count; k++) { const t = k / count, mid = add(a, mul(d, t)), hw = Math.max(s.line, half * t); dd += pathOf([add(mid, mul(n, hw)), add(mid, mul(n, -hw))]); }
      strokes.push({ d: dd, width: s.line, ...colour });
      continue;
    }
    if (b.type === 1 && (b.display === "wavy" || b.stereo === 4)) {
      const waves = Math.max(2, Math.round(l / (L * 0.2))), amp = L * 0.06, pts: P[] = [];
      for (let k = 0; k <= waves * 8; k++) { const t = k / (waves * 8); pts.push(add(add(a, mul(d, t)), mul(n, amp * Math.sin(t * waves * 2 * Math.PI)))); }
      strokes.push({ d: pathOf(pts), width: s.line, ...colour });
      continue;
    }
    if (b.type === 1 && b.display === "dative") {
      line(a, c, s.line, colour);
      const hl = L * 0.28, hw = L * 0.09, tip = c;
      strokes.push({ d: pathOf([tip, add(add(tip, mul(u, -hl)), mul(n, hw)), add(tip, mul(u, -hl * 0.8)), add(add(tip, mul(u, -hl)), mul(n, -hw))], true), width: 0, fill: true, ...colour });
      continue;
    }
    if (b.type === 1 && b.display === "hashed") {
      const half = L * 0.08, count = Math.max(3, Math.round(l / s.hash));
      let dd = "";
      for (let k = 0; k <= count; k++) { const mid = add(a, mul(d, k / count)); dd += pathOf([add(mid, mul(n, half)), add(mid, mul(n, -half))]); }
      strokes.push({ d: dd, width: s.line, ...colour });
      continue;
    }
    const plain: Partial<Stroke> = { ...colour, ...(b.display === "dashed" ? { dash: `${f2(L * 0.12)} ${f2(L * 0.08)}` } : {}) };
    const width = b.display === "bold" ? s.bold : s.line;
    if (b.type === 2 || (b.type === AROMATIC && !inCircle.has(bondKey(i, j)))) {
      const side = b.type === AROMATIC ? sideOf({ ...b, position: undefined }, p, q) || 1 : sideOf(b, p, q);
      const gap = s.spacing;
      if (b.display === "either") {
        // Crossed: stereo unknown.
        line(add(a, mul(n, gap / 2)), add(c, mul(n, -gap / 2)), s.line, colour);
        line(add(a, mul(n, -gap / 2)), add(c, mul(n, gap / 2)), s.line, colour);
        continue;
      }
      const second: Partial<Stroke> = { ...colour, ...(b.type === AROMATIC || b.display === "dashed" || b.display === "aromatic" ? { dash: `${f2(L * 0.1)} ${f2(L * 0.07)}` } : {}) };
      if (side === 0) {
        const o = mul(n, gap / 2);
        const s1 = clip(add(p, o), add(q, o), keyBox[i], keyBox[j], s.margin), s2 = clip(sub(p, o), sub(q, o), keyBox[i], keyBox[j], s.margin);
        if (s1) line(s1[0], s1[1], width, { ...colour, ...(b.display === "aromatic" ? second : {}) });
        if (s2) line(s2[0], s2[1], s.line, second);
        continue;
      }
      line(a, c, width, b.display === "aromatic" ? second : plain.dash && b.type === 2 ? colour : colour);
      // The second line inside: shortened at each unlabelled end, and clipped at a labelled one.
      const o = mul(n, gap * side), shortA = keyBox[i] ? 0 : 0.14, shortC = keyBox[j] ? 0 : 0.14;
      const pa = add(add(p, o), mul(sub(q, p), shortA)), pc = add(add(q, o), mul(sub(q, p), -shortC));
      const inner = clip(pa, pc, keyBox[i], keyBox[j], s.margin);
      if (inner) line(inner[0], inner[1], s.line, second);
      continue;
    }
    if (b.type === 3 || b.type === QUADRUPLE) {
      const gap = s.spacing, offs = b.type === 3 ? [-gap, 0, gap] : [-1.5 * gap, -0.5 * gap, 0.5 * gap, 1.5 * gap];
      for (const k of offs) { const o = mul(n, k), sg = clip(add(p, o), add(q, o), keyBox[i], keyBox[j], s.margin); if (sg) line(sg[0], sg[1], s.line, colour); }
      continue;
    }
    line(a, c, width, plain);
  }

  // Boxes: each atom's ink, and the whole drawing's.
  const ink: Box[] = mol.atoms.map((_, i) => { const X = px(i); return labelBox[i] ?? [X[0], X[1], X[0], X[1]]; });
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of ink) { box[0] = Math.min(box[0], b[0]); box[1] = Math.min(box[1], b[1]); box[2] = Math.max(box[2], b[2]); box[3] = Math.max(box[3], b[3]); }
  for (const a of mol.arrows ?? []) for (const q of [a.from, a.to]) { box[0] = Math.min(box[0], q[0] * L); box[2] = Math.max(box[2], q[0] * L); box[1] = Math.min(box[1], -q[1] * L - 4); box[3] = Math.max(box[3], -q[1] * L + 4); }
  return { strokes, texts, box, ink, label: labelBox };
}

// ---- Arrows ----

// The strokes of an arrow, in px (k: px per bond length). A reaction arrow has a filled head; an equilibrium two half
// arrows; resonance a head at each end; retrosynthesis an open double arrow; a no-go arrow a cross on its shaft.
export function drawArrow(a: Arrow, s: Style, k: number): Stroke[] {
  const p: P = [a.from[0] * k, -a.from[1] * k], q: P = [a.to[0] * k, -a.to[1] * k], d = sub(q, p), l = len(d);
  if (l < 1e-6) return [];
  const u = unit(d), n: P = [-u[1], u[0]], colour = a.colour ? { colour: a.colour } : {};
  const hl = Math.min(l * 0.4, s.size * 0.72), hw = hl * 0.34, w = s.line * 1.2;
  const head = (tip: P, dir: P, half?: 1 | -1): Stroke => {
    const back = sub(tip, mul(dir, hl)), notch = sub(tip, mul(dir, hl * 0.78)), side: P = [-dir[1], dir[0]];
    const pts: P[] = half === undefined ? [tip, add(back, mul(side, hw)), notch, add(back, mul(side, -hw))] : [tip, add(back, mul(side, hw * half)), notch];
    return { d: pathOf(pts, true), width: 0, fill: true, ...colour };
  };
  // A shaft as a thin filled bar, so an arrow is one filled shape.
  const shaft = (from: P, to: P): Stroke => { const o = mul(n, w / 2); return { d: pathOf([add(from, o), add(to, o), sub(to, o), sub(from, o)], true), width: 0, fill: true, ...colour }; };
  switch (a.kind) {
    case "line": return [shaft(p, q)];
    case "resonance": return [shaft(add(p, mul(u, hl * 0.7)), sub(q, mul(u, hl * 0.7))), head(q, u), head(p, mul(u, -1))];
    case "equilibrium": {
      const o = mul(n, s.spacing * 0.75);
      return [shaft(sub(p, o), sub(sub(q, o), mul(u, hl * 0.5))), head(sub(q, o), u, 1), shaft(add(add(p, o), mul(u, hl * 0.5)), add(q, o)), head(add(p, o), mul(u, -1), 1)];
    }
    case "retro": {
      const o = mul(n, s.spacing * 0.7), tip = q, back = sub(q, mul(u, hl * 0.9));
      return [shaft(add(p, o), add(sub(q, mul(u, hl * 0.6)), o)), shaft(sub(p, o), sub(sub(q, mul(u, hl * 0.6)), o)),
        { d: pathOf([add(back, mul(n, hw * 1.8)), tip, add(back, mul(n, -hw * 1.8))]), width: w, ...colour }];
    }
    case "curved": {
      const bend = a.bend ?? 0.3, mid = add(mul(add(p, q), 0.5), mul(n, -bend * l)), end = unit(sub(q, mid));
      const stop = sub(q, mul(end, hl * 0.7));
      return [{ d: `M${f2(p[0])} ${f2(p[1])}Q${f2(mid[0])} ${f2(mid[1])} ${f2(stop[0])} ${f2(stop[1])}`, width: w, ...colour }, head(q, end)];
    }
    case "nogo": {
      const c = mul(add(p, q), 0.5), x = hw * 1.6;
      return [shaft(p, sub(q, mul(u, hl * 0.7))), head(q, u), { d: pathOf([add(c, add(mul(u, -x), mul(n, -x))), add(c, add(mul(u, x), mul(n, x)))]) + pathOf([add(c, add(mul(u, -x), mul(n, x))), add(c, add(mul(u, x), mul(n, -x)))]), width: w, ...colour }];
    }
    default: return [shaft(p, sub(q, mul(u, hl * 0.7))), head(q, u)];
  }
}
// Unused helpers kept typed for callers that turn points.
export const rotatePoint = (q: P, c: P, degrees: number): P => add(c, rot(sub(q, c), (degrees * Math.PI) / 180));
export type { Atom };
