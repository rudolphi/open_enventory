// A product drawn from marked atoms (the arrow tool, once a reaction arrow is drawn): two atoms that form the new bond
// (blue) and, on either, a leaving group (red: the atom and everything beyond it, Cl, B(OH)2, OH). A joining atom
// without a leaving group gives up a hydrogen (ethanol's O). The reactants stay as drawn; the product is a copy.
import * as E from "./core/edit.ts";
import { getBondOrder, type Arrow, type Molecule, type P } from "./core/model.ts";
import type { RxnStep } from "./mdl.ts";
import { getImplicitHydrogens } from "./core/chem.ts";

export type Marks = { join: number[]; leave: number[]; bond?: number };

// The atoms on r's side of the bond r–b (r and everything beyond it), or undefined when the bond is in a ring.
function beyond(m: Molecule, r: number, b: number): Set<number> | undefined {
  const seen = new Set([r]), todo = [r];
  while (todo.length) for (const j of E.getNeighbours(m, todo.pop()!)) if (j !== b && !seen.has(j)) { seen.add(j); todo.push(j); }
  return E.getNeighbours(m, b).some((k) => k !== r && seen.has(k)) ? undefined : seen;
}

// The leaving group on each joining atom (the red atom bonded to it), when there is one.
const leaving = (m: Molecule, marks: Marks, b: number) => marks.leave.find((r) => E.getNeighbours(m, r).includes(b) && beyond(m, r, b));

// The hydrogens a label writes on its own element (OH, NH2, SH, HO, H2N): undefined for any other label (OMe, CO2Et).
function labelH(a: Molecule["atoms"][number]): number | undefined {
  const t = a.text ?? "", fwd = /^([A-Z][a-z]?)H(\d*)$/.exec(t), back = /^H(\d*)([A-Z][a-z]?)$/.exec(t);
  if (fwd && fwd[1] === a.label) return Number(fwd[2] || 1);
  if (back && back[2] === a.label) return Number(back[1] || 1);
  return undefined;
}
// A hydrogen a joining atom can give up: the ones its label writes (OH, NH2), else those its valence leaves.
function freeH(m: Molecule, i: number): number {
  const a = m.atoms[i], written = labelH(a);
  if (written !== undefined) return written;
  if (a.text && a.text !== a.label) return 0;
  const used = m.bonds.reduce((s, b) => s + (b.atoms.includes(i) ? getBondOrder(b.type) : 0), 0);
  return a.implicitHCount ?? getImplicitHydrogens(a.label, a.charge ?? 0, Math.ceil(used), a.radical);
}

// The selected pi bond takes the place of a leaving group at one joining atom.
function addition(m: Molecule, marks: Marks) {
  if (marks.bond === undefined) return undefined;
  const bond = m.bonds[marks.bond];
  if (!bond || (bond.type !== 2 && bond.type !== 3) || bond.query) return undefined;
  const ends = marks.join.filter((i) => bond.atoms.includes(i));
  if (ends.length !== 1) return undefined;
  const near = ends[0], far = bond.atoms.find((i) => i !== near)!, donor = marks.join.find((i) => i !== near);
  if (donor === undefined) return undefined;
  return { bond, near, far, donor, group: leaving(m, marks, donor) };
}

// Whether the marks decide a product: two joining atoms, not yet bonded, each with a leaving group or a hydrogen.
// Otherwise the joining atom that still needs a leaving group (or -1 when there are not two joining atoms).
export function ready(m: Molecule, marks: Marks): true | number {
  if (marks.join.length !== 2) return -1;
  const [a, b] = marks.join;
  if (m.bonds.some((x) => x.atoms.includes(a) && x.atoms.includes(b))) return -1;
  const add = addition(m, marks);
  if (marks.bond !== undefined && (!add || marks.leave.some((i) => i !== add.group))) return -1;
  if (add?.group !== undefined) {
    const group = beyond(m, add.group, add.donor)!;
    if (group.has(add.near) || group.has(add.far)) return -1;
  }
  for (const j of marks.join) if (j !== add?.near && leaving(m, marks, j) === undefined && freeH(m, j) < 1) return j;
  return true;
}

// An explicit leaving group completes the reaction automatically only when both partners are decided.
export function decided(m: Molecule, marks: Marks): boolean {
  if (ready(m, marks) !== true || !marks.leave.length) return false;
  const add = addition(m, marks);
  return marks.join.every((j) => j === add?.near || leaving(m, marks, j) !== undefined || freeH(m, j) >= 1);
}

// The product: the structures of the two joining atoms (one copy each), leaving groups taken off, the new single bond
// added. Laid out with Clean Up by the caller.
export function product(m: Molecule, marks: Marks): Molecule | undefined {
  return productOf(m, marks)?.mol;
}
// The same, with the drawing's atom each of the product's atoms came from (from[k] for atom k), so the caller can keep
// the reactants' layout in the product.
export function productOf(m: Molecule, marks: Marks): { mol: Molecule; from: number[] } | undefined {
  if (ready(m, marks) !== true) return undefined;
  const add = addition(m, marks);
  const frags = E.getMolecules(m), take = new Set(marks.join.flatMap((j) => frags.find((f) => f.includes(j)) ?? [j]));
  for (const j of marks.join) {
    const r = leaving(m, marks, j);
    if (r !== undefined && !add) for (const i of beyond(m, r, j)!) take.delete(i);
  }
  const keep = [...take].sort((p, q) => p - q), at = new Map(keep.map((i, k) => [i, k]));
  const atoms = keep.map((i) => {
    const a = { ...m.atoms[i] };
    // A hydrogen given up, where the count is written down: in the label (OH becomes O, NH2 NH) or as a count.
    if (marks.join.includes(i) && i !== add?.near && leaving(m, marks, i) === undefined) {
      const h = labelH(a);
      if (h !== undefined) {
        const { text: _t, runs: _r, ...plain } = a as typeof a & { runs?: unknown };
        return { ...plain, ...(h > 1 ? { text: `${a.label}H${h > 2 ? h - 1 : ""}` } : {}), location: [...a.location] as [number, number, number] };
      }
      if (a.implicitHCount) a.implicitHCount--;
    }
    return { ...a, location: [...a.location] as [number, number, number] };
  });
  const bonds = m.bonds.filter((b) => at.has(b.atoms[0]) && at.has(b.atoms[1]) &&
    !(add?.group !== undefined && b.atoms.includes(add.donor) && b.atoms.includes(add.group))).map((b) => {
    const atoms: [number, number] = [at.get(b.atoms[0])!, at.get(b.atoms[1])!];
    if (b === add?.bond) {
      const { stereo: _, display: _d, ...plain } = b;
      return { ...plain, type: b.type - 1, atoms };
    }
    return { ...b, atoms };
  });
  const [a, b] = marks.join;
  bonds.push({ type: 1, atoms: [at.get(a)!, at.get(b)!] });
  if (add) {
    const transferred = add.group === undefined ? new Set<number>() : beyond(m, add.group, add.donor)!;
    if (add.group !== undefined) bonds.push({ type: 1, atoms: [at.get(add.far)!, at.get(add.group)!] });
    const far = atoms[at.get(add.far)!];
    if (add.group === undefined) {
      const h = labelH(far);
      if (h !== undefined) far.text = `${far.label}H${h + 1}`;
      if (far.implicitHCount !== undefined) far.implicitHCount++;
    }
    // Opposite sides for an alkene addition, same side for an alkyne addition. These are drawing
    // defaults, not wedge/dash assignments of absolute stereochemistry.
    const p = m.atoms[add.near].location, q = m.atoms[add.far].location;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const ux = (q[0] - p[0]) / length, uy = (q[1] - p[1]) / length;
    const d = m.atoms[add.donor].location;
    const side = ux * (d[1] - p[1]) - uy * (d[0] - p[0]) < 0 ? -1 : 1;
    const place = (indices: number[], root: number, origin: number[], dx: number, dy: number) => {
      const old = m.atoms[root].location;
      const n = E.getNeighbours(m, root).find((i) => indices.includes(i));
      const angle = n === undefined ? 0 : Math.atan2(dy, dx) - Math.atan2(m.atoms[n].location[1] - old[1], m.atoms[n].location[0] - old[0]);
      for (const i of indices) {
        const a = atoms[at.get(i)!], x = m.atoms[i].location[0] - old[0], y = m.atoms[i].location[1] - old[1];
        a.location = [origin[0] + dx + x * Math.cos(angle) - y * Math.sin(angle), origin[1] + dy + x * Math.sin(angle) + y * Math.cos(angle), a.location[2]];
      }
    };
    const donorFrag = frags.find((f) => f.includes(add.donor))!;
    if (!donorFrag.includes(add.near)) place(donorFrag.filter((i) => !transferred.has(i)), add.donor, p,
      -ux * 0.5 - uy * side * Math.sqrt(3) / 2, -uy * 0.5 + ux * side * Math.sqrt(3) / 2);
    if (add.group !== undefined) {
      const s = add.bond.type === 3 ? side : -side;
      place([...transferred], add.group, q, ux * 0.5 - uy * s * Math.sqrt(3) / 2, uy * 0.5 + ux * s * Math.sqrt(3) / 2);
    }
  }
  return { mol: { atoms, bonds }, from: keep };
}

// Which way each joining atom reacts: towards its leaving group (the red atom bonded to it), else into the free
// space round it (`free`, the direction a new bond would take), as a unit vector.
export function reactsTowards(m: Molecule, marks: Marks, j: number, free: (j: number) => [number, number]): [number, number] {
  const add = addition(m, marks);
  if (add && j === add.near) {
    const p = m.atoms[add.near].location, q = m.atoms[add.far].location, d = m.atoms[add.donor].location;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len;
    const sign = nx * (d[0] - p[0]) + ny * (d[1] - p[1]) < 0 ? -1 : 1;
    return [nx * sign, ny * sign];
  }
  const r = leaving(m, marks, j);
  if (r === undefined) return free(j);
  const p = m.atoms[j].location, q = m.atoms[r].location, d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  return [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
}

// Rotate separate reactants (never reflect them) so their reacting sites face one another along the
// reaction row. Their joining atoms share a line across the row; left/right order comes from the
// drawing, not the order in which the user marked them. A ring closure keeps its original layout.
export function faceReactants(m: Molecule, marks: Marks, axis: [number, number] = [1, 0]): Molecule {
  if (marks.join.length !== 2) return m;
  const frags = E.getMolecules(m), [a, b] = marks.join;
  const fa = frags.find((f) => f.includes(a)), fb = frags.find((f) => f.includes(b));
  if (!fa || !fb || fa === fb) return m;
  const len = Math.hypot(...axis) || 1, u = [axis[0] / len, axis[1] / len];
  const projection = (f: number[]) => f.reduce((s, i) => s + m.atoms[i].location[0] * u[0] + m.atoms[i].location[1] * u[1], 0) / f.length;
  const first = projection(fa) <= projection(fb) ? a : b;
  const p = m.atoms[a].location, q = m.atoms[b].location;
  const across = ((p[1] + q[1]) * u[0] - (p[0] + q[0]) * u[1]) / 2;
  const atoms = [...m.atoms];
  for (const [j, frag] of [[a, fa], [b, fb]] as const) {
    const direction = reactsTowards(m, marks, j, (i) => E.getNewBondDirection(m, i));
    const sign = j === first ? 1 : -1;
    const turn = Math.atan2(u[1] * sign, u[0] * sign) - Math.atan2(direction[1], direction[0]);
    const anchor = m.atoms[j].location, shift = across - (anchor[1] * u[0] - anchor[0] * u[1]);
    for (const i of frag) {
      const at = m.atoms[i], x = at.location[0] - anchor[0], y = at.location[1] - anchor[1];
      atoms[i] = { ...at, location: [anchor[0] + x * Math.cos(turn) - y * Math.sin(turn) - shift * u[1],
        anchor[1] + x * Math.sin(turn) + y * Math.cos(turn) + shift * u[0], at.location[2]] };
    }
  }
  return { ...m, atoms };
}

// The product's directed joining bond must agree with the starting materials' left/right order.
// Opposite bond directions alone are insufficient: they can point away from each other when
// the larger reactant happened to lie on the right. Turn the complete product, never mirror it.
export function orientProductForReactants(m: Molecule, marks: Marks, productJoin: [number, number], source: Molecule, axis: [number, number] = [1, 0]): Molecule {
  const frags = E.getMolecules(source), [a, b] = marks.join;
  const fa = frags.find((f) => f.includes(a)), fb = frags.find((f) => f.includes(b));
  if (!fa || !fb || fa === fb) return m;
  const len = Math.hypot(...axis) || 1, u = [axis[0] / len, axis[1] / len];
  const projection = (f: number[]) => f.reduce((sum, i) => sum + source.atoms[i].location[0] * u[0] + source.atoms[i].location[1] * u[1], 0) / f.length;
  const sign = projection(fa) <= projection(fb) ? 1 : -1;
  const p = m.atoms[productJoin[0]].location, q = m.atoms[productJoin[1]].location;
  const dx = q[0] - p[0], dy = q[1] - p[1], along = dx * u[0] + dy * u[1];
  if (along * sign > 1e-8) return m;
  const target = Math.atan2(u[1] * sign, u[0] * sign) + Math.PI / 6;
  const turn = Math.abs(along) < 1e-8 ? target - Math.atan2(dy, dx) : Math.PI;
  const product = E.getMolecules(m).find((f) => f.includes(productJoin[0]));
  if (!product) return m;
  const ids = new Set(product), centre = [0, 1].map((k) => product.reduce((sum, i) => sum + m.atoms[i].location[k], 0) / product.length);
  const c = Math.cos(turn), s = Math.sin(turn);
  return { ...m, atoms: m.atoms.map((at, i) => {
    if (!ids.has(i)) return at;
    const x = at.location[0] - centre[0], y = at.location[1] - centre[1];
    return { ...at, location: [centre[0] + x * c - y * s, centre[1] + x * s + y * c, at.location[2]] };
  }) };
}

// Match each starting material's reacting direction to the bond it forms in the cleaned product.
// The second partner uses the reverse direction. Rotation alone preserves its drawing and stereochemistry.
export function matchReactionDirections(m: Molecule, marks: Marks, productJoin: [number, number]): Molecule {
  const frags = E.getMolecules(m), atoms = [...m.atoms];
  const p = m.atoms[productJoin[0]].location, q = m.atoms[productJoin[1]].location;
  const target = Math.atan2(q[1] - p[1], q[0] - p[0]);
  const used = new Set<number[]>();
  for (const [n, j] of marks.join.entries()) {
    const frag = frags.find((f) => f.includes(j));
    if (!frag || used.has(frag)) continue;
    used.add(frag);
    const v = reactsTowards(m, marks, j, (i) => E.getNewBondDirection(m, i));
    const turn = target + (n ? Math.PI : 0) - Math.atan2(v[1], v[0]);
    const anchor = m.atoms[j].location;
    for (const i of frag) {
      const a = m.atoms[i], x = a.location[0] - anchor[0], y = a.location[1] - anchor[1];
      atoms[i] = { ...a, location: [anchor[0] + x * Math.cos(turn) - y * Math.sin(turn),
        anchor[1] + x * Math.sin(turn) + y * Math.cos(turn), a.location[2]] };
    }
  }
  const anchors = new Set<number>();
  for (const j of marks.join) {
    const r = leaving(m, marks, j);
    const k = marks.bond !== undefined && m.bonds[marks.bond].atoms.includes(j) ? marks.bond
      : m.bonds.findIndex((b) => b.atoms.includes(j) && (r === undefined || b.atoms.includes(r)));
    if (k >= 0) anchors.add(k);
  }
  const affected = new Set([...used].flat());
  const bonds = m.bonds.map((b, k) => {
    if (anchors.has(k)) return { ...b, layoutAnchor: true };
    if (!affected.has(b.atoms[0])) return b;
    const { layoutAnchor: _, ...plain } = b;
    return plain;
  });
  return { ...m, atoms, bonds };
}

// The groups actually removed by substitution, joined to one another. A partner that loses an
// implicit hydrogen contributes H. Addition transfers its groups to the main product instead.
export function byproductOf(m: Molecule, marks: Marks): Molecule | undefined {
  if (ready(m, marks) !== true || marks.bond !== undefined) return undefined;
  const atoms: Molecule["atoms"] = [], bonds: Molecule["bonds"] = [], roots: number[] = [];
  for (const [side, j] of marks.join.entries()) {
    const r = leaving(m, marks, j);
    if (r === undefined) {
      roots.push(atoms.length);
      atoms.push({ label: "H", location: [side * 2, 0, 0] });
      continue;
    }
    const ids = [...beyond(m, r, j)!].sort((a, b) => a - b), at = new Map(ids.map((i, n) => [i, atoms.length + n]));
    const origin = m.atoms[r].location;
    roots.push(at.get(r)!);
    for (const i of ids) {
      const a = { ...m.atoms[i] };
      atoms.push({ ...a, location: [a.location[0] - origin[0] + side * 2, a.location[1] - origin[1], a.location[2] ?? 0] });
    }
    for (const b of m.bonds) if (at.has(b.atoms[0]) && at.has(b.atoms[1])) {
      const { layoutAnchor: _, ...plain } = b;
      bonds.push({ ...plain, atoms: [at.get(b.atoms[0])!, at.get(b.atoms[1])!] });
    }
  }
  bonds.push({ type: 1, atoms: [roots[0], roots[1]] });
  // Drawn out, as everything in VectorMol (no abbreviations: it feeds a database): the hydrogens on each heteroatom
  // of the byproduct (written in its label, OH, NH2, or left by its valence) become atoms of their own, so water comes
  // out as H–O–H, not HO–H. Carbon keeps its hydrogens unwritten, as in any skeletal formula. Clean Up lays them out.
  for (let i = 0, n = atoms.length; i < n; i++) {
    const a = atoms[i];
    if (a.label === "C" || a.label === "H" || (a.text && a.text !== a.label && labelH(a) === undefined)) continue;
    const used = bonds.reduce((s, b) => s + (b.atoms.includes(i) ? getBondOrder(b.type) : 0), 0);
    const written = labelH(a) ?? a.implicitHCount ?? getImplicitHydrogens(a.label, a.charge ?? 0, Math.ceil(used), a.radical);
    if (!written) continue;
    const { text: _, ...plain } = a;
    atoms[i] = { ...plain, implicitHCount: 0 };
    for (let k = 0; k < written; k++) {
      const t = -Math.PI / 2 + k * (2 * Math.PI / 3);
      bonds.push({ type: 1, atoms: [i, atoms.length] });
      atoms.push({ label: "H", location: [a.location[0] + Math.cos(t), a.location[1] + Math.sin(t), 0] });
    }
  }
  return { atoms, bonds };
}

// The structures of one reaction step, as the molfile's parts: a structure is a set of connected atoms, and those
// before the arrow's middle third are reactants, beyond it products, the rest reagents. Beside the arrow only a plus
// sign parts two structures: K⁺ and ⁻OtBu, or a dimer without bonds between its halves, with no plus sign between
// them are one reactant, as in VectorMol. Reagents over and under the arrow are one where they come within
// REAGENT_NEAR bond lengths of each other (atom to atom). plus: the middles of the plus signs. Each part's atoms in
// order, the parts in the order of their first atom.
export const REAGENT_NEAR = 1.25;
export function reactionStep(m: Molecule, a: Arrow, plus: P[]): RxnStep {
  const d: P = [a.to[0] - a.from[0], a.to[1] - a.from[1]], l = Math.hypot(...d) || 1, u: P = [d[0] / l, d[1] / l];
  const mid: P = [(a.from[0] + a.to[0]) / 2, (a.from[1] + a.to[1]) / 2];
  const along = (q: readonly number[]) => (q[0] - mid[0]) * u[0] + (q[1] - mid[1]) * u[1];
  const side = (t: number) => (t < -l / 2 ? -1 : t > l / 2 ? 1 : 0);
  const frags = E.getMolecules(m).map((g) => ({ g, t: g.reduce((s, i) => s + along(m.atoms[i].location) / g.length, 0) }));
  const parts: { [k: number]: number[][] } = { [-1]: [], 0: [], 1: [] };
  for (const s of [-1, 1]) {
    const row = frags.filter((f) => side(f.t) === s).sort((p, q) => p.t - q.t), signs = plus.map(along).filter((t) => side(t) === s);
    let cur: number[] | undefined;
    row.forEach((f, k) => {
      if (!cur || signs.some((t) => t > row[k - 1].t && t < f.t)) parts[s].push((cur = [...f.g]));
      else cur.push(...f.g);
    });
  }
  // Reagents: joined while any two come near (union of near pairs).
  const over = frags.filter((f) => side(f.t) === 0).map((f) => f.g), root = over.map((_, k) => k);
  const find = (k: number): number => (root[k] === k ? k : (root[k] = find(root[k])));
  const near = (g: number[], h: number[]) => g.some((i) => h.some((j) => Math.hypot(m.atoms[i].location[0] - m.atoms[j].location[0], m.atoms[i].location[1] - m.atoms[j].location[1]) < REAGENT_NEAR));
  for (let p = 0; p < over.length; p++) for (let q = p + 1; q < over.length; q++) if (near(over[p], over[q])) root[find(p)] = find(q);
  const joined = new Map<number, number[]>();
  over.forEach((g, k) => joined.set(find(k), [...(joined.get(find(k)) ?? []), ...g]));
  parts[0] = [...joined.values()];
  const tidy = (list: number[][]) => list.map((g) => [...g].sort((x, y) => x - y)).sort((g, h) => g[0] - h[0]);
  return { reactants: tidy(parts[-1]), products: tidy(parts[1]), agents: tidy(parts[0]) };
}
