// Clean Up of a metal with one π ligand (an η3 allyl or benzyl, an η2 olefin, a Cp or an arene): the metal is put where
// that ligand binds it, at a realistic distance, and its other ligands around it, as chemists draw a square-planar or
// piano-stool complex. The π ligand itself has been tidied already (chemistry.ts cleanUp keeps its turn); everything
// is measured in bond lengths (C–C 1.4 Å).
// - η3 (allyl, benzyl): the metal faces both end carbons, opposite the middle one, about 1.5 from each end carbon
//   (Pd–C 2.1 Å); η2: across the middle of the double bond; a ring (Cp, arene): on the side it was drawn, 1.5 from the
//   ring's middle.
// - The other ligands on the far side: one straight opposite, two at ±45° (square planar), more spread over 120°, in
//   the order they were drawn round the metal; a donor alone or a chelating ligand drawn as its two donors (P^N) one
//   bond length from the metal, a larger ligand turned and moved with its donor as a whole.
// A metal with a second π ligand, or a ligand joined to the π ligand, is left to the caller (undefined).
import * as E from "./core/edit.ts";
import { allylArc, oddChain } from "./mdl.ts";
import type { Molecule, P } from "./core/model.ts";

const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
const len = (a: P) => Math.hypot(a[0], a[1]);
const unit = (a: P): P | undefined => { const l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l] : undefined; };
const rot = (a: P, t: number): P => [a[0] * Math.cos(t) - a[1] * Math.sin(t), a[0] * Math.sin(t) + a[1] * Math.cos(t)];
const wrap = (t: number) => Math.atan2(Math.sin(t), Math.cos(t));

export function arrangeMetal(m: Molecule, metal: number, point: number): Molecule | undefined {
  const centre = m.atoms[point]?.centre;
  if (!centre || centre.variable || !m.atoms[metal]) return undefined;
  const pi = centre.atoms, at = (i: number): P => [m.atoms[i].location[0], m.atoms[i].location[1]];
  const nbrs = E.getNeighbourLists(m), donors = nbrs[metal].filter((j) => j !== point);
  if (donors.some((j) => m.atoms[j].centre)) return undefined; // a second π ligand: as before
  const was = at(metal), mean = (ids: number[]) => mul(ids.reduce((s, i) => add(s, at(i)), [0, 0] as P), 1 / ids.length);

  // Where the metal goes, and u: the direction from the π ligand to it.
  let u: P | undefined, place: P;
  const path = oddChain(m, pi);
  if (path && path.length === 3) {
    const mid = mean([path[0], path[2]]);
    u = unit(sub(mid, at(path[1]))) ?? unit(sub(was, mid)) ?? [0, -1];
    place = add(mid, mul(u, Math.sqrt(Math.max(0, 1.5 * 1.5 - (len(sub(at(path[2]), at(path[0]))) / 2) ** 2))));
  } else if (pi.length === 2) {
    const mid = mean(pi), d = unit(sub(at(pi[1]), at(pi[0]))) ?? [1, 0];
    const n: P = [-d[1], d[0]];
    u = (was[0] - mid[0]) * n[0] + (was[1] - mid[1]) * n[1] >= 0 ? n : mul(n, -1);
    place = add(mid, mul(u, 1.4));
  } else {
    const mid = mean(pi);
    u = unit(sub(was, mid)) ?? [0, -1];
    place = add(mid, mul(u, 1.5));
  }

  // The other ligands: the parts reached from each donor without passing the metal or the π point.
  const piSet = new Set(pi), seen = new Map<number, number>(), parts: { atoms: number[]; donors: number[] }[] = [];
  for (const d of donors) {
    if (seen.has(d)) { parts[seen.get(d)!].donors.push(d); continue; }
    const part = { atoms: [d], donors: [d] }, k = parts.length;
    seen.set(d, k);
    for (let n = 0; n < part.atoms.length; n++) for (const j of nbrs[part.atoms[n]]) {
      if (j === metal || j === point || seen.has(j)) continue;
      if (piSet.has(j)) return undefined; // joined to the π ligand: as before
      seen.set(j, k);
      part.atoms.push(j);
    }
    parts.push(part);
  }
  for (const p of parts) p.donors = p.donors.filter((d, n, all) => all.indexOf(d) === n);

  // Their places: directions on the far side, given out in the order the donors lay round the metal.
  const back = Math.atan2(u[1], u[0]), k = donors.length, spread = k <= 1 ? 0 : ((k === 2 ? 90 : 120) * Math.PI) / 180;
  const slots = Array.from({ length: k }, (_, n) => back + (k === 1 ? 0 : (n / (k - 1) - 0.5) * spread));
  const angle = (d: number) => wrap(Math.atan2(at(d)[1] - was[1], at(d)[0] - was[0]) - back);
  const order = [...donors].sort((a, b) => angle(a) - angle(b)), slotOf = new Map(order.map((d, n) => [d, slots[n]]));

  const atoms = m.atoms.map((a) => ({ ...a }));
  const put = (i: number, q: P) => { atoms[i] = { ...atoms[i], location: [q[0], q[1], atoms[i].location[2] ?? 0] }; };
  put(metal, place);
  for (const p of parts) {
    const only = p.atoms.length === p.donors.length; // single atoms, or a chelating ligand drawn as its donors
    if (only) { for (const d of p.donors) put(d, add(place, [Math.cos(slotOf.get(d)!), Math.sin(slotOf.get(d)!)])); continue; }
    // A larger ligand, as a whole: turned about the metal by its donors' mean turn, moved with the metal, and (one donor)
    // slid along so the donor is one bond length away.
    const turn = p.donors.reduce((s, d) => s + wrap(slotOf.get(d)! - Math.atan2(at(d)[1] - was[1], at(d)[0] - was[0])), 0) / p.donors.length;
    const moved = (q: P) => add(place, rot(sub(q, was), turn));
    let shift: P = [0, 0];
    if (p.donors.length === 1) { const d = p.donors[0], s = slotOf.get(d)!; shift = sub(add(place, [Math.cos(s), Math.sin(s)]), moved(at(d))); }
    for (const i of p.atoms) put(i, add(moved(at(i)), shift));
  }
  // The η point back on its π system, now that the metal has moved (an allyl's arc faces the metal).
  const out: Molecule = { ...m, atoms };
  const q = path ? allylArc(out, path, out.atoms[metal].location).mid : mean(pi);
  put(point, q);
  return { ...m, atoms };
}
