// Repeat units: a pair of square brackets round part of a structure, labelled n (a polymer, MDL's SRU) or with a number
// (an oligomer or a hydrate, MDL's multiple group MUL), as VectorMol's Group command makes them.
// The brackets are a shape (core/model.ts Shape with polymer), so they move, turn and read from CDXML and V3000;
// what they hold is decided by where the atoms are and which bonds the brackets cut (enclosed). A V2000 molfile holds
// them as S-groups: SRU with its label, MUL with its copies drawn out.
import * as E from "./core/edit.ts";
import type { Bond, Molecule, Polymer, Shape } from "./core/model.ts";

type P = [number, number];
export type Repeat = { sh: Shape; atoms: number[]; crossing: number[] };

// A pair of square brackets (or parentheses or braces) with a polymer meaning: a repeat unit.
export const isRepeat = (sh: Shape) => (sh.kind === "brackets" || sh.kind === "parens" || sh.kind === "braces") && !!sh.polymer;
// The label at the lower right: n (or the SRU's own), or the repeat count.
export function repeatLabel(p: Polymer): string {
  if (p.usage === "sru") return p.label || "n";
  if (p.usage === "mult") return p.label || "2";
  return "";
}
// A typed label as a polymer meaning: a whole number from 2 is a multiple group, anything else (n, m, x, 2-5) an SRU.
export function polymerOf(label: string): Polymer {
  const t = label.trim().slice(0, 12) || "n";
  return /^\d+$/.test(t) && +t >= 2 && +t <= 99 ? { usage: "mult", label: t } : { usage: "sru", ...(t !== "n" ? { label: t } : {}) };
}

// The bracket box upright: left, bottom, right, top (bond lengths, y up).
const boxOf = (sh: Shape) => [Math.min(sh.from[0], sh.to[0]), Math.min(sh.from[1], sh.to[1]), Math.max(sh.from[0], sh.to[0]), Math.max(sh.from[1], sh.to[1])];

// What a pair of brackets encloses: the atoms inside the box, and those joined to them by bonds that cross neither
// bracket (a phenyl drawn out above the box is in the repeat unit, as ChemDraw counts the Ph of –[CH(Ph)CH2]n–); and the
// bonds that cross a bracket (one atom in, one out).
export function enclosed(m: Molecule, sh: Shape): { atoms: number[]; crossing: number[] } {
  const [x0, y0, x1, y1] = boxOf(sh);
  // Does the bond cut one of the two bracket lines (the upright sides of the box)?
  const cuts = (b: Bond) => {
    const [p, q] = b.atoms.map((i) => m.atoms[i].location);
    for (const x of [x0, x1]) {
      if ((p[0] - x) * (q[0] - x) >= 0) continue;
      const y = p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]);
      if (y >= y0 && y <= y1) return true;
    }
    return false;
  };
  // Atoms joined by bonds that do not cut a bracket belong together; a group with an atom inside the box is inside.
  const root = m.atoms.map((_, i) => i), find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (const b of m.bonds) if (!cuts(b)) root[find(b.atoms[0])] = find(b.atoms[1]);
  const inBox = new Set(m.atoms.flatMap((a, i) => (a.location[0] >= x0 && a.location[0] <= x1 && a.location[1] >= y0 && a.location[1] <= y1 ? [find(i)] : [])));
  const atoms = m.atoms.flatMap((_, i) => (inBox.has(find(i)) ? [i] : []));
  const set = new Set(atoms);
  return { atoms, crossing: m.bonds.flatMap((b, k) => (set.has(b.atoms[0]) !== set.has(b.atoms[1]) ? [k] : [])) };
}
// The repeat units of a drawing that hold atoms.
export function repeats(m: Molecule): Repeat[] {
  return (m.shapes ?? []).flatMap((sh) => {
    if (!isRepeat(sh)) return [];
    const e = enclosed(m, sh);
    return e.atoms.length ? [{ sh, ...e }] : [];
  });
}

// Brackets round some atoms, set where chemists draw them: each bracket through the middle of the bond that leaves the
// unit on its side (as ChemDraw's brackets cut –[CH2CH2]n– between the atoms), or 0.3 bond lengths clear of the atoms'
// ink (labels, from ink when given; bond lengths, y up) where no bond leaves; as high as the atoms and the crossings
// with 0.3 to spare, at least 1.2 bond lengths.
export function bracketAround(m: Molecule, atoms: number[], ink?: (i: number) => number[] | undefined): Pick<Shape, "kind" | "from" | "to"> {
  const set = new Set(atoms), boxes = atoms.map((i) => ink?.(i) ?? [m.atoms[i].location[0], m.atoms[i].location[1], m.atoms[i].location[0], m.atoms[i].location[1]]);
  const [ix0, iy0, ix1, iy1] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const pad = 0.3;
  let x0 = ix0 - pad, x1 = ix1 + pad, y0 = iy0 - pad, y1 = iy1 + pad;
  // The bonds leaving the unit, by the side they leave on: each bracket goes through the middle of its bonds.
  const left: number[][] = [], right: number[][] = [];
  for (const b of m.bonds) {
    if (set.has(b.atoms[0]) === set.has(b.atoms[1])) continue;
    const p = m.atoms[set.has(b.atoms[0]) ? b.atoms[0] : b.atoms[1]].location, q = m.atoms[set.has(b.atoms[0]) ? b.atoms[1] : b.atoms[0]].location;
    if (Math.abs(q[0] - p[0]) < 0.2) continue; // straight up or down: no bracket can cut it
    (q[0] < p[0] ? left : right).push([p[0], p[1], q[0], q[1]]);
  }
  const cut = (bs: number[][], x: number) => bs.map(([px, py, qx, qy]) => py + ((x - px) / (qx - px)) * (qy - py));
  if (left.length) x0 = Math.min(ix0 - 0.05, Math.max(...left.map(([px, , qx]) => (px + qx) / 2)));
  if (right.length) x1 = Math.max(ix1 + 0.05, Math.min(...right.map(([px, , qx]) => (px + qx) / 2)));
  for (const y of [...cut(left, x0), ...cut(right, x1)]) { y0 = Math.min(y0, y - pad); y1 = Math.max(y1, y + pad); }
  if (y1 - y0 < 1.2) { const c = (y0 + y1) / 2; y0 = c - 0.6; y1 = c + 0.6; }
  return { kind: "brackets", from: [x0, y1], to: [x1, y0] };
}

// The two brackets' lines in px (y down, scale k px per bond length): each a polyline with its ends turned in by a
// quarter of a bond length.
export function bracketPaths(sh: Shape, k: number): P[][] {
  const [bx0, by0, bx1, by1] = boxOf(sh), x0 = bx0 * k, x1 = bx1 * k, top = -by1 * k, bottom = -by0 * k, t = Math.min(0.25 * k, (x1 - x0) / 3);
  return [[[x0 + t, top], [x0, top], [x0, bottom], [x0 + t, bottom]], [[x1 - t, top], [x1, top], [x1, bottom], [x1 - t, bottom]]];
}
// Where the label's baseline starts (bond lengths, y up): just right of the right bracket's lower end, as ChemDraw
// places it; where a bond leaving the unit runs through that spot, under the bracket's end instead, clear of it.
function labelSpot(sh: Shape, m?: Molecule): P {
  const [, by0, bx1] = boxOf(sh), x = bx1 + 0.08, y = by0 + 0.05;
  const through = (box: number[]) => !!m && m.bonds.some((b) => {
    const p = m.atoms[b.atoms[0]]?.location, q = m.atoms[b.atoms[1]]?.location;
    if (!p || !q) return false;
    for (let t = 0; t <= 1; t += 0.05) { const u = p[0] + (q[0] - p[0]) * t, v = p[1] + (q[1] - p[1]) * t; if (u >= box[0] && u <= box[2] && v >= box[1] && v <= box[3]) return true; }
    return false;
  });
  return through([x - 0.04, y - 0.06, x + 0.45, y + 0.42]) ? [x, by0 - 0.42] : [x, y];
}
// Where the label goes (px, y down, scale k).
export function labelAt(sh: Shape, k: number, m?: Molecule): P {
  const [x, y] = labelSpot(sh, m);
  return [x * k, -y * k];
}
// A point on or near a bracket, or its label (bond lengths): within r of a bracket's line.
export function nearBrackets(sh: Shape, p: P, r = 0.2, m?: Molecule): boolean {
  const [x0, y0, x1, y1] = boxOf(sh), [lx, ly] = labelSpot(sh, m);
  const onSide = (x: number) => Math.abs(p[0] - x) <= r && p[1] >= y0 - r && p[1] <= y1 + r;
  const onLabel = p[0] >= lx - 0.1 && p[0] <= lx + 0.7 && p[1] >= ly - 0.15 && p[1] <= ly + 0.55;
  return onSide(x0) || onSide(x1) || onLabel;
}
// Brackets moved by d.
export const moveBracket = (sh: Shape, [dx, dy]: P): Shape => ({ ...sh, from: [sh.from[0] + dx, sh.from[1] + dy], to: [sh.to[0] + dx, sh.to[1] + dy] });

// ---- V2000 ----
// A multiple group's copies drawn out, for the molfile: the unit repeated label − 1 times more, each copy joined to the
// one before through the bond that left the unit on the right, and the outside atom there joined to the last copy. A
// unit with no bonds leaving it (a hydrate's water) is repeated as separate copies. The brackets go; each group is
// returned for its S-group lines: all its atoms, its parent atoms (the unit as drawn) and the bonds leaving it.
export type Multiple = { atoms: number[]; parents: number[]; count: number; box: number[]; outer: [number, number][] };
export function expandMultiples(m: Molecule): { mol: Molecule; multiples: Multiple[] } {
  let out = m;
  const multiples: Multiple[] = [], done = new Set<number>();
  for (const r of repeats(m)) {
    const count = Math.round(Number(r.sh.polymer!.label ?? 2));
    if (r.sh.polymer!.usage !== "mult" || !(count >= 2)) continue;
    const unit = r.atoms, set = new Set(unit), cross = r.crossing.map((k) => out.bonds[k]);
    if (cross.length !== 0 && cross.length !== 2) continue; // only a chain link or a separate unit can be repeated
    // The bond on the right side (its outside atom furthest right) leaves the unit to the rest; the other comes in.
    const ends = cross.map((b) => { const inside = set.has(b.atoms[0]) ? b.atoms[0] : b.atoms[1]; return { b, inside, outside: inside === b.atoms[0] ? b.atoms[1] : b.atoms[0] }; })
      .sort((p, q) => out.atoms[p.outside].location[0] - out.atoms[q.outside].location[0]);
    const head = ends[0]?.inside, tail = ends[1]?.inside, right = ends[1];
    const ub = E.getAtomBox(E.copyAtoms(out, unit)) ?? [0, 0, 0, 0];
    const step: P = right ? [out.atoms[right.outside].location[0] - out.atoms[head!].location[0], out.atoms[right.outside].location[1] - out.atoms[head!].location[1]] : [ub[2] - ub[0] + 1.5, 0];
    const atoms = [...out.atoms], bonds = [...out.bonds], all = [...unit];
    // What lies beyond the unit on the right moves on past the copies.
    if (right) {
      const beyond = new Set([right.outside]), todo = [right.outside];
      while (todo.length) for (const j of E.getNeighbours(out, todo.pop()!)) if (!set.has(j) && !beyond.has(j)) { beyond.add(j); todo.push(j); }
      for (const j of beyond) { const a = atoms[j]; atoms[j] = { ...a, location: [a.location[0] + step[0] * (count - 1), a.location[1] + step[1] * (count - 1), 0] }; }
    }
    let lastTail: number | undefined = tail;
    for (let c = 1; c < count; c++) {
      const map = new Map<number, number>();
      for (const i of unit) { map.set(i, atoms.length); all.push(atoms.length); const a = out.atoms[i]; atoms.push({ ...a, location: [a.location[0] + step[0] * c, a.location[1] + step[1] * c, 0] }); }
      for (const b of out.bonds) if (set.has(b.atoms[0]) && set.has(b.atoms[1])) bonds.push({ ...b, atoms: [map.get(b.atoms[0])!, map.get(b.atoms[1])!] });
      if (right && lastTail !== undefined) bonds.push({ ...right.b, atoms: [lastTail, map.get(head!)!] });
      lastTail = tail !== undefined ? map.get(tail) : undefined;
    }
    // The outside atom on the right now joins the last copy.
    const outer: [number, number][] = [];
    if (right && lastTail !== undefined) {
      const k = bonds.indexOf(right.b);
      bonds[k] = { ...right.b, atoms: [lastTail, right.outside] };
      outer.push([ends[0].inside, ends[0].outside], [lastTail, right.outside]);
    }
    out = { ...out, atoms, bonds };
    multiples.push({ atoms: all, parents: unit, count, box: boxOf(r.sh), outer });
    done.add(r.sh.id);
  }
  return { mol: { ...out, shapes: (out.shapes ?? []).filter((sh) => !done.has(sh.id)) }, multiples };
}

// The S-group lines for the repeat units (SRU) and multiple groups (MUL) of a molfile being written, numbered from
// `first`. bondNo: a bond's number in the file (1-based), or undefined for one not written. f: a coordinate in Å.
export function sgroupLines(mol: Molecule, multiples: Multiple[], first: number, bondNo: (b: Bond) => number | undefined, f: (v: number) => string): { types: [number, string][]; lines: string[] } {
  const pad = (v: number | string, n = 3) => String(v).padStart(n);
  const types: [number, string][] = [], lines: string[] = [];
  const list = (key: string, n: number, values: number[], per: number) => { for (let s = 0; s < values.length; s += per) { const part = values.slice(s, s + per); lines.push(`M  ${key} ${pad(n)}${pad(part.length)}${part.map((v) => ` ${pad(v)}`).join("")}`); } };
  const brackets = (n: number, [x0, y0, x1, y1]: number[]) => { lines.push(`M  SDI ${pad(n)}  4${f(x0)}${f(y0)}${f(x0)}${f(y1)}`, `M  SDI ${pad(n)}  4${f(x1)}${f(y1)}${f(x1)}${f(y0)}`); };
  const crossingNos = (inside: Set<number>) => mol.bonds.flatMap((b) => (inside.has(b.atoms[0]) !== inside.has(b.atoms[1]) ? [bondNo(b)] : [])).filter((x): x is number => x !== undefined);
  let n = first;
  for (const r of repeats(mol)) {
    if (r.sh.polymer!.usage === "mult") continue; // written drawn out (expandMultiples), or not at all
    types.push([n, "SRU"]);
    list("SAL", n, r.atoms.map((i) => i + 1), 15);
    list("SBL", n, crossingNos(new Set(r.atoms)), 15);
    lines.push(`M  SMT ${pad(n)} ${repeatLabel(r.sh.polymer!).slice(0, 69)}`);
    lines.push(`M  SCN  1 ${pad(n)} HT `);
    brackets(n, boxOf(r.sh));
    n++;
  }
  for (const g of multiples) {
    types.push([n, "MUL"]);
    list("SAL", n, g.atoms.map((i) => i + 1), 15);
    list("SPA", n, g.parents.map((i) => i + 1), 15);
    list("SBL", n, crossingNos(new Set(g.atoms)), 15);
    lines.push(`M  SMT ${pad(n)} ${g.count}`);
    brackets(n, g.box);
    n++;
  }
  return { types, lines };
}

// A molfile's SRU and MUL groups back to brackets: a multiple group's copies taken away (its parent atoms stay, the
// outside atom that joined the last copy joined to the parent unit's tail again), then brackets round each unit, where
// the file's SDI lines put them or round its atoms. Atom numbers are the file's (0-based).
export type ReadGroup = { type?: string; atoms: number[]; label?: string; parents?: number[]; sdi?: number[][]; connect?: string };
export function readRepeats(m: Molecule, groups: ReadGroup[]): Molecule {
  let out = m;
  const keep = groups.filter((g) => (g.type === "SRU" || g.type === "MUL") && g.atoms.length);
  const boxes: { atoms: Set<number>; polymer: Polymer; sdi?: number[][] }[] = [];
  const gone = new Set<number>(), extra: Bond[] = [];
  for (const g of keep) {
    if (g.type === "MUL") {
      const parents = new Set(g.parents?.length ? g.parents : g.atoms), copies = new Set(g.atoms.filter((i) => !parents.has(i)));
      // The parent atom joined to a copy is the unit's tail; an outside atom bonded to a copy joins it instead.
      const tail = [...parents].find((i) => out.bonds.some((b) => b.atoms.includes(i) && copies.has(b.atoms[0] === i ? b.atoms[1] : b.atoms[0])));
      for (const b of out.bonds) {
        const [p, q] = b.atoms, c = copies.has(p) ? p : copies.has(q) ? q : undefined, o = c === p ? q : p;
        if (c === undefined || copies.has(o) || parents.has(o) || tail === undefined) continue;
        extra.push({ ...b, atoms: [tail, o] });
        // What lies beyond the last copy moves back beside the unit, as it was drawn.
        const d = [out.atoms[tail].location[0] - out.atoms[c].location[0], out.atoms[tail].location[1] - out.atoms[c].location[1]];
        const beyond = new Set([o]), todo = [o];
        while (todo.length) for (const j of E.getNeighbours(out, todo.pop()!)) if (!copies.has(j) && !parents.has(j) && !beyond.has(j)) { beyond.add(j); todo.push(j); }
        out = { ...out, atoms: out.atoms.map((a, i) => (beyond.has(i) ? { ...a, location: [a.location[0] + d[0], a.location[1] + d[1], a.location[2] ?? 0] } : a)) };
      }
      copies.forEach((i) => gone.add(i));
      boxes.push({ atoms: parents, polymer: { usage: "mult", label: String(Math.max(2, Math.round(Number(g.label) || 2))) }, sdi: g.sdi });
    } else boxes.push({ atoms: new Set(g.atoms), polymer: { ...polymerOf(g.label ?? "n"), ...(g.connect === "HH" ? { pattern: "hh" as const } : g.connect === "EU" ? { pattern: "eu" as const } : {}) }, sdi: g.sdi });
  }
  if (!boxes.length) return m;
  // Atoms tagged with their file number survive the deletion.
  out = { ...out, atoms: out.atoms.map((a, i) => ({ ...a, fileNo: i })) as Molecule["atoms"], bonds: [...out.bonds, ...extra] };
  out = E.removeAtoms(out, gone);
  const at = new Map(out.atoms.map((a, i) => [(a as { fileNo?: number }).fileNo!, i]));
  let shapes: Shape[] = out.shapes ?? [];
  let id = Math.max(0, ...[...(out.captions ?? []), ...(out.arrows ?? []), ...shapes].map((x) => x.id)) + 1;
  for (const b of boxes) {
    const atoms = [...b.atoms].flatMap((i) => (at.has(i) ? [at.get(i)!] : []));
    if (!atoms.length) continue;
    let sh: Pick<Shape, "kind" | "from" | "to">;
    const pts = b.sdi?.filter((l) => l.length === 4).flatMap((l) => [[l[0], l[1]], [l[2], l[3]]]);
    if (pts && pts.length >= 4) {
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      sh = { kind: "brackets", from: [Math.min(...xs), Math.max(...ys)], to: [Math.max(...xs), Math.min(...ys)] };
    } else sh = bracketAround(out, atoms);
    shapes = [...shapes, { ...sh, id: id++, polymer: b.polymer }];
  }
  return { ...out, atoms: out.atoms.map(({ fileNo: _, ...a }: Molecule["atoms"][number] & { fileNo?: number }) => a), shapes };
}
