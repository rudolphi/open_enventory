// VectorMol 2's own reader for ChemDraw's CDXML (and for BIOVIA sketches, through the CDXML skc.ts
// make): structures, captions, arrows and brackets as a Mol. Everything else in the file (styles, pages, colours,
// TLC plates, spectra, tags) is left out without a word.
// CDXML gives points with y down; the Mol is in bond lengths with y up. The bond length is the median of the drawn
// bonds, else the document's BondLength, else 14.4 pt (ChemDraw's ACS 1996 default).

import { AROMATIC, HBOND, QUADRUPLE, type Arrow, type ArrowKind, type Atom, type Bond, type Caption, type Molecule, type P, type Shape } from "../core/model.ts";
import { DAMAGED, parseXML, type XmlNode } from "./xml.ts";

export { DAMAGED, TOO_BIG, parseXML, type XmlNode } from "./xml.ts";
export const NOT_CDXML = "This file is not a ChemDraw drawing.";

const MAX_ATOMS = 200_000, LIMIT = 1e7, DEFAULT_BOND = 14.4;

const SYMBOLS = ("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr " +
  "Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb " +
  "Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og").split(" ");
const IS_ELEMENT = new Set(SYMBOLS);

// ---------------------------------------------------------------------------------------------------------------
// Numbers: every one finite and of sane size, or not there.

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const v = Number(s.trim());
  return s.trim() !== "" && Number.isFinite(v) && Math.abs(v) < LIMIT ? v : undefined;
};
const nums = (s: string | undefined, n: number): number[] | undefined => {
  if (s === undefined) return undefined;
  const parts = s.trim().split(/\s+/, n + 1);
  if (parts.length < n) return undefined;
  const out = parts.slice(0, n).map(num);
  return out.every((v) => v !== undefined) ? (out as number[]) : undefined;
};
const int = (s: string | undefined) => { const v = num(s); return v === undefined ? undefined : Math.round(v); };

// The text of a <t>: its runs, or its own text.
const textOf = (t: XmlNode) => (t.kids.some((k) => k.name === "s") ? t.kids.filter((k) => k.name === "s").map((k) => k.text).join("") : t.text).replace(/\r\n?/g, "\n");

// The element a written label attaches through, when the file does not say: its first symbol, with the usual
// carbon, silicon and sulfur groups known by name.
const CARBON = /^(?:[inst]-?|sec-|tert-|iso-)?(?:Me|Et|Pr|Bu|Ph|Bn|Bz|Ac|Ar|Cy|Piv|Boc|Cbz|Fmoc|Tol|Mes|Ad|Vinyl|Allyl|Hex|Pent|Np|Trt|Tr|Alloc|Troc|PMB|PMP|Dipp|Alk)/;
export function attachElement(text: string): string {
  const t = text.replace(/^[\d\s+\-−(]+/, "");
  if (/^(?:TMS|TES|TIPS|TBS|TBDMS|TBDPS)/.test(t)) return "Si";
  if (/^(?:Ts|Tf|Ms|Ns|Tos)(?![a-z])/.test(t)) return "S";
  if (CARBON.test(t)) return "C";
  const m = /^([A-Z])([a-z]?)/.exec(t);
  if (m) {
    if (m[2] && IS_ELEMENT.has(m[1] + m[2])) return m[1] + m[2];
    if (IS_ELEMENT.has(m[1])) return m[1];
  }
  return "C";
}

// Hydrogens an atom carries by valence, for the light elements (undefined for others).
const VALENCES: Record<string, number[]> = { B: [3], C: [4], N: [3, 5], O: [2], P: [3, 5], S: [2, 4, 6], F: [1], Cl: [1], Br: [1], I: [1] };
function defaultH(label: string, charge: number, bonds: number): number | undefined {
  const list = VALENCES[label];
  if (!list) return undefined;
  const shift = label === "C" ? -Math.abs(charge) : label === "B" ? -charge : charge;
  const v = list.map((x) => x + shift).find((x) => x >= bonds);
  return v === undefined ? 0 : Math.max(0, Math.round(v - bonds));
}

// ---------------------------------------------------------------------------------------------------------------

type RawAtom = Atom & { _p: P; _numH?: number; _attach?: string[] };
type RawBond = { b: string; e: string; order: string; display?: string; position?: string };
type RawCaption = { text: string; p: P; size?: number; align?: Caption["align"] };
type RawArrow = { kind: ArrowKind; from: P; to: P };
type RawShape = { kind: Shape["kind"]; box: [number, number, number, number]; single?: boolean; polymer?: Shape["polymer"] };
type Group = { usage: string; repeat?: number; label?: string; ids: string[] };

const CONTAINERS = new Set(["CDXML", "page", "group", "altgroup"]);

// The drawing in a CDXML text, or in the tree parseXML gives. Throws an Error with a short message on a file
// that is damaged, too big or not ChemDraw's.
export function readCDXML(input: string | XmlNode): Molecule {
  const root = typeof input === "string" ? parseXML(input) : input;
  if (!root || typeof root !== "object" || !Array.isArray(root.kids)) throw new Error(DAMAGED);
  if (root.name !== "CDXML") throw new Error(NOT_CDXML);

  const atoms: RawAtom[] = [], bonds: RawBond[] = [], captions: RawCaption[] = [], arrows: RawArrow[] = [], shapes: RawShape[] = [], groups: Group[] = [];
  const index = new Map<string, number>(); // node id to atom

  const point = (s: string | undefined): P | undefined => { const v = nums(s, 2); return v && [v[0], v[1]]; };

  // A node with a written label: its text, and the element it attaches through (from the fragment inside it when there
  // is one: the atom bonded to its external connection point).
  const innerElement = (n: XmlNode): string | undefined => {
    const inner = n.kids.find((k) => k.name === "fragment");
    if (!inner) return undefined;
    const nodes = new Map<string, XmlNode>();
    for (const k of inner.kids) if (k.name === "n" && k.attrs.id) nodes.set(k.attrs.id, k);
    const ecp = [...nodes.values()].filter((k) => k.attrs.NodeType === "ExternalConnectionPoint").map((k) => k.attrs.id);
    let atom: XmlNode | undefined;
    for (const b of inner.kids) {
      if (b.name !== "b") continue;
      if (ecp.includes(b.attrs.B)) atom = nodes.get(b.attrs.E);
      else if (ecp.includes(b.attrs.E)) atom = nodes.get(b.attrs.B);
      if (atom) break;
    }
    atom ??= [...nodes.values()].find((k) => k.attrs.NodeType !== "ExternalConnectionPoint");
    if (!atom) return undefined;
    if (atom.attrs.NodeType && !["Element", "Unspecified"].includes(atom.attrs.NodeType)) return undefined;
    const z = int(atom.attrs.Element) ?? 6;
    return SYMBOLS[z - 1];
  };

  const node = (n: XmlNode) => {
    const id = n.attrs.id, p = point(n.attrs.p) ?? point(n.attrs.xyz);
    if (!p || atoms.length >= MAX_ATOMS) return;
    const type = n.attrs.NodeType ?? "Element", t = n.kids.find((k) => k.name === "t"), written = t ? textOf(t).trim() : "";
    const z = int(n.attrs.Element), symbol = z !== undefined && z >= 1 && z <= 118 ? SYMBOLS[z - 1] : undefined;
    const a: RawAtom = { label: symbol ?? "C", location: [0, 0, 0], _p: p };
    switch (type) {
      case "Element": case "LinkNode": case "Monomer":
        if (!symbol && written && a.label === "C") a.shown = true;
        break;
      case "GenericNickname": case "AnonymousAlternativeGroup": case "NamedAlternativeGroup": {
        const g = (n.attrs.GenericNickname || written || "R").trim();
        if (["A", "Q", "X", "M", "*"].includes(g)) a.label = g;
        else { a.label = /^R/.test(g) || type !== "GenericNickname" ? "R" : g === "Hal" ? "X" : "*"; if (g !== a.label) a.text = g; }
        break;
      }
      case "ExternalConnectionPoint":
        Object.assign(a, { label: "*", attach: true });
        break;
      case "MultiAttachment": case "VariableAttachment":
        a.label = "C";
        a._attach = (n.attrs.Attachments ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 64);
        a.centre = type === "VariableAttachment" ? { atoms: [], variable: true } : { atoms: [] };
        break;
      case "ElementList": case "ElementListNickname":
        a.label = "*";
        if (written && written !== "*") a.text = written;
        break;
      default: // Nickname, Fragment, Formula, Unspecified: a written label
        if (written) {
          a.label = innerElement(n) ?? symbol ?? attachElement(written);
          if (written !== a.label) a.text = written;
          if (a.label === "C" && !a.text) a.shown = true;
        } else a.label = innerElement(n) ?? symbol ?? "C";
    }
    const charge = int(n.attrs.Charge), iso = int(n.attrs.Isotope), h = int(n.attrs.NumHydrogens);
    if (charge && Math.abs(charge) <= 20) a.charge = charge;
    if (iso && iso > 0 && iso < 400) a.isotope = iso;
    const rad = { Doublet: 1, Triplet: 2, Singlet: 3 }[n.attrs.Radical ?? ""];
    if (rad) a.radical = rad;
    if (h !== undefined && h >= 0 && h <= 8 && !a.text && !a.centre) a._numH = h;
    if (id !== undefined) index.set(id, atoms.length);
    atoms.push(a);
  };

  const bond = (b: XmlNode) => {
    if (b.attrs.B === undefined || b.attrs.E === undefined) return;
    bonds.push({ b: b.attrs.B, e: b.attrs.E, order: (b.attrs.Order ?? "1").trim(), display: b.attrs.Display, position: b.attrs.DoublePosition });
  };

  const caption = (t: XmlNode) => {
    const text = textOf(t).replace(/^\s+|\s+$/g, ""), p = point(t.attrs.p) ?? (() => { const bb = nums(t.attrs.BoundingBox, 4); return bb && ([bb[0], bb[3]] as P); })();
    if (!text || !p) return;
    const s = t.kids.find((k) => k.name === "s"), size = num(s?.attrs.size);
    const j = t.attrs.Justification ?? t.attrs.CaptionJustification;
    captions.push({ text, p, size: size && size > 0 && size < 500 ? size : undefined, align: j === "Center" ? "centre" : j === "Right" ? "right" : undefined });
  };

  const fragment = (f: XmlNode) => {
    for (const k of f.kids) {
      if (k.name === "n") node(k);
      else if (k.name === "t") caption(k);
    }
    for (const k of f.kids) if (k.name === "b") bond(k);
  };

  // An arrow object: its kind from its heads, shafts and arc.
  const arrowObject = (a: XmlNode) => {
    const head = point(a.attrs.Head3D), tail = point(a.attrs.Tail3D);
    let from = tail, to = head;
    if (!from || !to) { const bb = nums(a.attrs.BoundingBox, 4); if (!bb) return; from = [bb[0], bb[1]]; to = [bb[2], bb[3]]; }
    const hasHead = (v?: string) => !!v && v !== "None" && v !== "Unspecified";
    const h = hasHead(a.attrs.ArrowheadHead), tl = hasHead(a.attrs.ArrowheadTail), spacing = num(a.attrs.ArrowShaftSpacing) ?? 0;
    const arc = Math.abs(num(a.attrs.AngularSize) ?? 0) > 0.5 && !!a.attrs.Center3D;
    let kind: ArrowKind;
    if (a.attrs.NoGo === "Cross" || a.attrs.NoGo === "Hash") kind = "nogo";
    else if (!h && !tl) kind = "line";
    else if (arc) kind = "curved";
    else if (a.attrs.ArrowheadType === "Hollow" && spacing > 0) kind = "retro";
    else if (h && tl && (spacing > 0 || /Half/.test(a.attrs.ArrowheadHead!))) kind = "equilibrium";
    else if (h && tl) kind = "resonance";
    else kind = "reaction";
    if (!h && tl) [from, to] = [to, from];
    arrows.push({ kind, from, to });
  };

  // A legacy graphic: a line or arc arrow, or a bracket.
  const graphic = (g: XmlNode) => {
    const bb = nums(g.attrs.BoundingBox, 4), type = g.attrs.GraphicType;
    if (type === "Bracket") {
      if (!bb) return;
      const bt = g.attrs.BracketType ?? "SquarePair";
      const kind: Shape["kind"] = /Round/.test(bt) ? "parens" : /Curly/.test(bt) ? "braces" : "brackets";
      shapes.push({ kind, box: [Math.min(bb[0], bb[2]), Math.min(bb[1], bb[3]), Math.max(bb[0], bb[2]), Math.max(bb[1], bb[3])], single: !/Pair/.test(bt) });
      return;
    }
    if (g.attrs.SupersededBy) return; // drawn by the arrow object that replaced it
    if (type === "Line") {
      if (!bb) return;
      const at = g.attrs.ArrowType ?? "NoHead";
      const kind: ArrowKind = /Equilibrium/.test(at) ? "equilibrium" : /RetroSynthetic/.test(at) ? "retro" : /Resonance/.test(at) ? "resonance" : /Head|Hollow/.test(at) ? "reaction" : "line";
      arrows.push({ kind, from: [bb[2], bb[3]], to: [bb[0], bb[1]] }); // ChemDraw gives the head first
    } else if (type === "Arc" && g.attrs.ArrowType && g.attrs.ArrowType !== "NoHead") {
      const c = point(g.attrs.Center3D), m = point(g.attrs.MajorAxisEnd3D), sweep = num(g.attrs.AngularSize);
      if (c && m && sweep) {
        const r = Math.hypot(m[0] - c[0], m[1] - c[1]), a0 = Math.atan2(m[1] - c[1], m[0] - c[0]), a1 = a0 + (sweep * Math.PI) / 180;
        arrows.push({ kind: "curved", from: [c[0] + r * Math.cos(a0), c[1] + r * Math.sin(a0)], to: [c[0] + r * Math.cos(a1), c[1] + r * Math.sin(a1)] });
      } else if (bb) arrows.push({ kind: "curved", from: [bb[2], bb[3]], to: [bb[0], bb[1]] });
    }
  };

  const bracketedGroup = (g: XmlNode) => {
    const ids = (g.attrs.BracketedObjectIDs ?? "").trim().split(/\s+/).filter(Boolean).slice(0, MAX_ATOMS);
    const repeat = num(g.attrs.RepeatCount);
    groups.push({ usage: g.attrs.BracketUsage ?? "Unspecified", repeat: repeat !== undefined && repeat > 0 ? repeat : undefined, label: g.attrs.SRULabel?.trim() || undefined, ids });
  };

  // The tree, depth first (parseXML has capped its depth), without recursion into what is left out.
  const walk = (el: XmlNode) => {
    for (const k of el.kids) {
      switch (k.name) {
        case "fragment": fragment(k); break;
        case "t": caption(k); break;
        case "arrow": arrowObject(k); break;
        case "graphic": graphic(k); break;
        case "bracketedgroup": bracketedGroup(k); break;
        default: if (CONTAINERS.has(k.name)) walk(k);
      }
    }
  };
  walk(root);

  // ------------------------------------------------------------------------------------------------------------
  // Bonds into the model.

  const outBonds: Bond[] = [];
  for (const rb of bonds) {
    let i = index.get(rb.b), j = index.get(rb.e);
    if (i === undefined || j === undefined || i === j) continue;
    const orders = rb.order.split(/\s+/);
    let type = 1, query: Bond["query"], display: Bond["display"], stereo: number | undefined;
    if (orders.length > 1) {
      const s = new Set(orders);
      query = s.size === 2 && s.has("1") && s.has("2") ? "sd" : s.size === 2 && s.has("1") && s.has("1.5") ? "sa" : s.size === 2 && s.has("2") && s.has("1.5") ? "da" : "any";
    } else switch (orders[0]) {
      case "2": case "2.5": type = 2; break;
      case "3": case "3.5": case "5": case "6": type = 3; break;
      case "4": case "4.5": type = QUADRUPLE; break;
      case "1.5": type = AROMATIC; break;
      case "0.5": display = "dashed"; break;
      case "hydrogen": type = HBOND; break;
      case "dative": display = "dative"; break;
      case "ionic": continue;
      case "any": query = "any"; break;
    }
    let swap = false;
    switch (rb.display) {
      case "WedgeBegin": stereo = 1; break;
      case "WedgeEnd": stereo = 1; swap = true; break;
      case "WedgedHashBegin": stereo = 6; break;
      case "WedgedHashEnd": stereo = 6; swap = true; break;
      case "HollowWedgeBegin": display = "hollow"; break;
      case "HollowWedgeEnd": display = "hollow"; swap = true; break;
      case "WavyWedgeBegin": case "Wavy": if (type === 1) stereo = 4; else display = "either"; break;
      case "WavyWedgeEnd": if (type === 1) stereo = 4; else display = "either"; swap = true; break;
      case "Bold": display = "bold"; break;
      case "Hash": display = "hashed"; break;
      case "Dash": case "Dot": case "DashDot": display ??= "dashed"; break;
      case "DottedHydrogen": type = HBOND; break;
    }
    // A wedge on a multiple bond is no stereo bond: drawn bold or hashed.
    if (type !== 1 && (stereo === 1 || stereo === 6)) { display ??= stereo === 1 ? "bold" : "hashed"; stereo = undefined; }
    if (swap) [i, j] = [j, i];
    const out: Bond = { atoms: [i, j], type };
    if (stereo) out.stereo = stereo;
    if (display) out.display = display;
    if (query) out.query = query;
    if (type === 2 && rb.position) {
      const p = rb.position === "Center" ? "centre" : rb.position === "Right" ? "right" : rb.position === "Left" ? "left" : undefined;
      if (p) out.position = swap && p !== "centre" ? (p === "left" ? "right" : "left") : p;
    }
    outBonds.push(out);
  }

  // Multi-centre and variable attachments: their atoms, and their place at the middle of them.
  for (const a of atoms) {
    if (!a._attach || !a.centre) continue;
    a.centre.atoms = [...new Set(a._attach.map((id) => index.get(id)).filter((k): k is number => k !== undefined && !atoms[k].centre))];
    if (a.centre.atoms.length) {
      const ps = a.centre.atoms.map((k) => atoms[k]._p);
      a._p = [ps.reduce((s, q) => s + q[0], 0) / ps.length, ps.reduce((s, q) => s + q[1], 0) / ps.length];
    } else delete a.centre;
  }

  // Hydrogens the file fixes, kept only where they differ from what valence gives.
  const order = new Array<number>(atoms.length).fill(0);
  for (const b of outBonds) {
    const o = b.type === AROMATIC ? 1.5 : b.type === HBOND ? 0 : b.type === QUADRUPLE ? 4 : b.type;
    for (const k of b.atoms) order[k] += o;
  }
  atoms.forEach((a, k) => {
    if (a._numH === undefined) return;
    const d = defaultH(a.label, a.charge ?? 0, Math.round(order[k]));
    if (d === undefined ? a._numH > 0 : d !== a._numH) a.implicitHCount = a._numH;
  });

  // ------------------------------------------------------------------------------------------------------------
  // Scale: points, y down, to bond lengths, y up.

  const lengths = outBonds.map((b) => { const p = atoms[b.atoms[0]]._p, q = atoms[b.atoms[1]]._p; return Math.hypot(p[0] - q[0], p[1] - q[1]); }).filter((l) => l > 0.01).sort((x, y) => x - y);
  const docLength = num(root.attrs.BondLength);
  const unit = lengths.length ? lengths[lengths.length >> 1] : docLength && docLength > 0.1 ? docLength : DEFAULT_BOND;
  const tr = (p: P): P => [round(p[0] / unit), round(-p[1] / unit)];

  const mol: Molecule = {
    atoms: atoms.map((a) => {
      const { _p, _numH, _attach, ...rest } = a;
      void _numH; void _attach;
      const q = tr(_p);
      return { ...rest, location: [q[0], q[1], 0] };
    }),
    bonds: outBonds,
  };

  // Brackets: two halves of a pair become one shape; each takes the bracketed group whose atoms it holds and, failing
  // that, a repeat label (n, a count) written at its lower right, which then is no caption.
  const pairs: RawShape[] = shapes.filter((s) => !s.single), singles = shapes.filter((s) => s.single).sort((a, b) => a.box[0] - b.box[0]);
  const used = new Set<RawShape>();
  for (const s of singles) {
    if (used.has(s)) continue;
    used.add(s);
    const mate = singles.find((o) => !used.has(o) && o.kind === s.kind && Math.min(s.box[3], o.box[3]) - Math.max(s.box[1], o.box[1]) > 0.5 * Math.min(s.box[3] - s.box[1], o.box[3] - o.box[1]));
    if (mate) used.add(mate);
    const b = mate ? s.box.map((v, k) => (k < 2 ? Math.min(v, mate.box[k]) : Math.max(v, mate.box[k]))) as RawShape["box"] : s.box;
    pairs.push({ kind: s.kind, box: b });
  }
  const inside = (box: RawShape["box"], p: P) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
  const usageOf = (g: Group): NonNullable<Shape["polymer"]> => {
    if (g.usage === "SRU") return { usage: "sru", label: g.label ?? "n" };
    if (g.usage === "MultipleGroup") return { usage: "mult", label: g.repeat !== undefined ? String(g.repeat) : g.label };
    return { usage: "gen", label: g.label };
  };
  const freeGroups = [...groups];
  for (const s of pairs) {
    const k = freeGroups.findIndex((g) => { const held = g.ids.map((id) => index.get(id)).filter((x): x is number => x !== undefined); return held.length > 0 && held.every((x) => inside(s.box, atoms[x]._p)); });
    if (k >= 0) { s.polymer = usageOf(freeGroups[k]); freeGroups.splice(k, 1); }
  }
  // A group with no bracket drawn: brackets round its atoms.
  for (const g of freeGroups) {
    const ps = g.ids.map((id) => index.get(id)).filter((x): x is number => x !== undefined).map((x) => atoms[x]._p);
    if (!ps.length) continue;
    const pad = unit / 2;
    pairs.push({ kind: "brackets", box: [Math.min(...ps.map((p) => p[0])) - pad, Math.min(...ps.map((p) => p[1])) - pad, Math.max(...ps.map((p) => p[0])) + pad, Math.max(...ps.map((p) => p[1])) + pad], polymer: usageOf(g) });
  }
  const labelCaptions = new Set<RawCaption>();
  for (const s of pairs) {
    if (s.polymer?.label) continue;
    const c = captions.find((c) => !labelCaptions.has(c) && /^(?:n|m|x|y|z|\d{1,4})$/.test(c.text) &&
      c.p[0] >= s.box[2] - unit * 0.3 && c.p[0] <= s.box[2] + unit * 1.2 && c.p[1] >= s.box[1] + (s.box[3] - s.box[1]) / 2 && c.p[1] <= s.box[3] + unit);
    if (!c) continue;
    labelCaptions.add(c);
    s.polymer = /^\d+$/.test(c.text) ? { usage: "mult", label: c.text } : { usage: s.polymer?.usage ?? "sru", label: c.text };
  }

  let id = 1;
  const capOut: Caption[] = captions.filter((c) => !labelCaptions.has(c)).map((c) => {
    const q = tr(c.p), out: Caption = { id: id++, text: c.text, x: q[0], y: q[1] };
    if (c.size) out.size = c.size;
    if (c.align) out.align = c.align;
    return out;
  });
  const arrowOut: Arrow[] = arrows.map((a) => ({ id: id++, kind: a.kind, from: tr(a.from), to: tr(a.to) })).filter((a) => a.from[0] !== a.to[0] || a.from[1] !== a.to[1]);
  const shapeOut: Shape[] = pairs.map((s) => {
    const p = tr([s.box[0], s.box[3]]), q = tr([s.box[2], s.box[1]]);
    const out: Shape = { id: id++, kind: s.kind, from: p, to: q };
    if (s.polymer) out.polymer = s.polymer.label === undefined ? { usage: s.polymer.usage } : s.polymer;
    return out;
  });
  if (capOut.length) mol.captions = capOut;
  if (arrowOut.length) mol.arrows = arrowOut;
  if (shapeOut.length) mol.shapes = shapeOut;
  return mol;
}

const round = (v: number) => { const r = Math.round(v * 1e4) / 1e4; return r === 0 ? 0 : r; };
