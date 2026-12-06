// VectorMol 2's drawing model. Coordinates are in bond lengths, y up (as in a molfile); location[2] is kept for files
// that have depth. Atom and bond fields carry KET's names (Ketcher's open JSON format), so molfiles map onto them
// one to one. Every edit makes a new Mol and leaves the old one alone, so undo is a list of Mols.

export type P = [number, number];

export type Atom = {
  label: string; // an element symbol, or a query label (R, X, A, Q, M, *); a written label's attachment element
  location: [number, number, number];
  charge?: number;
  isotope?: number; // mass number (13C, 2H)
  radical?: number; // 1 doublet, 2 triplet, 3 singlet (as M  RAD)
  implicitHCount?: number; // hydrogens fixed by hand (a product's donor); unset: from valence
  text?: string; // a written label (OMe, CO2Et, NHBoc): drawn as written, attached through `label`
  shown?: true; // a carbon drawn with its label (CH3, CH2)
  map?: number; // a reaction map number
  colour?: string; // #rrggbb
  hidden?: true; // an explicit H that is not drawn
  // A π ligand's attachment point: a bond to this atom stands for bonds to all these atoms (η3 allyl, η5 Cp, η6
  // arene). With variable, one of them (a position not fixed). The atom has no label and sits at their middle.
  centre?: { atoms: number[]; variable?: true };
  attach?: boolean; // the attachment point of a group or template (M  ATT, R#)
  inner?: Molecule; // a group made by Group (Ctrl+G): its atoms, the labelled atom first, its joining bond pointing left
  halo?: string; // a highlight set from outside (highlightAtom): a pale disc in this colour
};

// Bond types: 1 to 3 by order, 4 aromatic, 10 hydrogen bond, 14 quadruple.
export const AROMATIC = 4, HBOND = 10, QUADRUPLE = 14;
export type Display = "bold" | "dashed" | "hashed" | "wavy" | "dative" | "hollow" | "either" | "aromatic";

export type Bond = {
  atoms: [number, number];
  type: number;
  stereo?: number; // 1 wedge, 6 hashed wedge, 4 either (wavy); narrow end at atoms[0]
  display?: Display;
  position?: "left" | "centre" | "right"; // a double bond's second line, looking from atoms[0]; unset: automatic
  query?: "any" | "sd" | "sa" | "da";
  topology?: "ring" | "chain" | "either";
  rxn?: "centre" | "makebreak" | "change" | "makechange" | "not" | "nochange" | "unmapped";
  colour?: string;
  layoutAnchor?: boolean; // keeps its direction in Clean Up (a reaction's new bond)
  halo?: string; // a highlight set from outside (highlightBond)
  // A chelating group made by Group (Ctrl+G) whose two bonds leaving it go to one atom (a ligand bound to a metal by
  // two donor atoms, P^N): the group is drawn as its two donors joined by an arc, this bond. inner holds all its atoms,
  // the two donors first (as atoms[0], atoms[1]), as they were drawn; text is its label at the arc (may be empty).
  inner?: Molecule;
  text?: string;
  // A bond from a group (an atom with inner, made by Group) to the rest that belongs to another of the group's atoms
  // than its first: that atom's index in inner. A group with two or more bonds leaving it (an R in a chain) keeps them
  // all on its labelled atom, each knowing where it goes back to (Ungroup, the molfile). With groups at both ends,
  // it is the group at atoms[0].
  joins?: number;
};

// Free text (plus signs, conditions, labels) at x, y in bond lengths. on: kept above or below that arrow.
export type Caption = {
  id: number; text: string; x: number; y: number;
  size?: number; // pt
  align?: "left" | "centre" | "right";
  on?: { arrow: number; side: "above" | "below" };
  colour?: string;
};

export type ArrowKind = "reaction" | "equilibrium" | "resonance" | "retro" | "nogo" | "curved" | "line";
export type Arrow = { id: number; kind: ArrowKind; from: P; to: P; bend?: number; colour?: string };

// Brackets round a repeat unit (MDL SRU: n) or a multiple group (MUL: a count).
export type BracketUsage = "sru" | "mult" | "gen";
export type Polymer = { usage: BracketUsage; label?: string };
export type Shape = { id: number; kind: "brackets" | "parens" | "braces"; from: P; to: P; polymer?: Polymer; colour?: string };

export type Molecule = { atoms: Atom[]; bonds: Bond[]; captions?: Caption[]; arrows?: Arrow[]; shapes?: Shape[] };

export const EMPTY_MOLECULE: Molecule = { atoms: [], bonds: [] };

// A bond's order for valence: aromatic 1.5, a hydrogen bond 0, a query bond 1.
export const getBondOrder = (type: number) => (type === AROMATIC ? 1.5 : type === HBOND ? 0 : type === QUADRUPLE ? 4 : type === 2 || type === 3 ? type : 1);
export const isBracket = (sh: Pick<Shape, "kind">) => sh.kind === "brackets" || sh.kind === "parens" || sh.kind === "braces";

// Small vector helpers, in bond lengths.
export const pos = (m: Molecule, i: number): P => [m.atoms[i].location[0], m.atoms[i].location[1]];
export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
export const len = (a: P) => Math.hypot(a[0], a[1]);
export const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unit = (a: P): P => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const rot = (a: P, rad: number): P => { const c = Math.cos(rad), s = Math.sin(rad); return [a[0] * c - a[1] * s, a[0] * s + a[1] * c]; };
export const angle = (a: P) => Math.atan2(a[1], a[0]);
export const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
export const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
export const at = (p: P, z = 0): [number, number, number] => [p[0], p[1], z];
