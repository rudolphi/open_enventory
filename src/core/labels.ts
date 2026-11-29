// Atom labels: element symbols, query labels, and written labels as chemists write them (OMe, CO2Et, NHBoc, CH2OH,
// MeO, PhCH2, Et3N). getLabelSmiles turns a written label into SMILES with the atom it attaches by first; chemistry.ts
// reads that SMILES and draws the group out.

const SYMBOLS = (
  "H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo " +
  "Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl " +
  "Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og"
).split(" ");
export const ELEMENT_SYMBOLS = new Set(SYMBOLS);
export const isElementSymbol = (label: string) => ELEMENT_SYMBOLS.has(label);

// Abbreviations, each as SMILES from the atom that attaches.
export const ABBREVIATIONS: Record<string, string> = {
  Me: "C", Et: "CC", Pr: "CCC", nPr: "CCC", iPr: "C(C)C", Bu: "CCCC", nBu: "CCCC", iBu: "CC(C)C", sBu: "C(C)CC", tBu: "C(C)(C)C",
  Ph: "c1ccccc1", Bn: "Cc1ccccc1", Ar: "c1ccccc1", Tol: "c1ccc(C)cc1", Mes: "c1c(C)cc(C)cc1C", Cy: "C1CCCCC1", Cp: "C1C=CC=C1",
  Ac: "C(C)=O", Bz: "C(=O)c1ccccc1", Piv: "C(=O)C(C)(C)C",
  Boc: "C(=O)OC(C)(C)C", Cbz: "C(=O)OCc1ccccc1", Fmoc: "C(=O)OCC1c2ccccc2-c2ccccc12", Alloc: "C(=O)OCC=C", Troc: "C(=O)OCC(Cl)(Cl)Cl",
  Ts: "S(=O)(=O)c1ccc(C)cc1", Ms: "S(=O)(=O)C", Tf: "S(=O)(=O)C(F)(F)F", Ns: "S(=O)(=O)c1ccc(cc1)[N+](=O)[O-]",
  TMS: "[Si](C)(C)C", TES: "[Si](CC)(CC)CC", TBS: "[Si](C)(C)C(C)(C)C", TBDMS: "[Si](C)(C)C(C)(C)C", TIPS: "[Si](C(C)C)(C(C)C)C(C)C",
  TBDPS: "[Si](c1ccccc1)(c1ccccc1)C(C)(C)C",
  PMB: "Cc1ccc(OC)cc1", PMP: "c1ccc(OC)cc1", MOM: "COC", THP: "C1CCCCO1", Tr: "C(c1ccccc1)(c1ccccc1)c1ccccc1",
};

// Query labels (MDL and ChemDraw generic atoms): any atom, any metal, any heteroatom, any halogen, and the rest.
export const QUERY_LABELS: [string, string][] = [
  ["A", "any atom except H"], ["AH", "any atom"], ["Q", "any heteroatom"], ["QH", "any heteroatom or H"], ["M", "any metal"], ["MH", "any metal or H"],
  ["X", "any halogen"], ["XH", "any halogen or H"], ["R", "any group"], ["G", "any group"], ["GH", "any group or H"], ["G*", "any group with a ring closure"],
  ["GH*", "any group or H, with a ring closure"], ["ACY", "acyclic"], ["ACH", "acyclic or H"], ["ABC", "acyclic carbon"], ["ABH", "acyclic carbon or H"],
  ["AYL", "alkynyl"], ["AYH", "alkynyl or H"], ["ALK", "alkyl"], ["ALH", "alkyl or H"], ["AEL", "alkenyl"], ["AEH", "alkenyl or H"],
  ["AHC", "acyclic heteroatom chain"], ["AHH", "acyclic heteroatom chain or H"], ["AOX", "alkoxy"], ["AOH", "alkoxy or H"], ["CYC", "cyclic"],
  ["CYH", "cyclic or H"], ["CBC", "carbocyclic"], ["CBH", "carbocyclic or H"], ["ARY", "aryl"], ["ARH", "aryl or H"], ["CAL", "cycloalkyl"],
  ["CAH", "cycloalkyl or H"], ["CEL", "cycloalkenyl"], ["CEH", "cycloalkenyl or H"], ["CHC", "heterocyclic"], ["CHH", "heterocyclic or H"],
  ["HAR", "heteroaryl"], ["HAH", "heteroaryl or H"], ["CXX", "any halogen"], ["CXH", "any halogen or H"],
];
const GENERIC = new Set(QUERY_LABELS.map(([g]) => g));
export const isQueryLabel = (label: string) => GENERIC.has(label) || /^R([1-9]\d?)?'{0,2}$/.test(label);

// Whole labels read as a unit, and written formulas of common groups.
const WHOLE: Record<string, string> = {
  // Typed as written from the atom: NC is an isonitrile (R–N≡C), OCN a cyanate (R–O–C≡N). A nitrile typed CN is drawn
  // as NC on its own when its bond comes from the right.
  CN: "C#N", NC: "[N+]#[C-]", NO2: "[N+](=O)[O-]", O2N: "[N+](=O)[O-]", NO: "N=O", N3: "N=[N+]=[N-]", NCO: "N=C=O", OCN: "OC#N",
  NCS: "N=C=S", SCN: "SC#N", CHO: "C=O", OHC: "C=O", CCH: "C#C", HCC: "C#C", C6H5: "c1ccccc1", C6F5: "c1c(F)c(F)c(F)c(F)c1F",
  C6H11: "C1CCCCC1", CH3: "C", H3C: "C",
};
const MONO = new Set(["H", "F", "Cl", "Br", "I"]); // atoms that end a branch
const ORGANIC = new Set(["B", "C", "N", "O", "P", "S", "F", "Cl", "Br", "I"]);

// A label's units: an element, an abbreviation or a bracketed part, each with its count; a bond sign (= or ≡) before
// it; and the label's charge at the end.
type Unit = { kind: "el" | "group" | "part"; text: string; n: number; bond?: number; raw?: string };
function units(label: string): { units: Unit[]; charge: number } | undefined {
  let s = label.replace(/[–−]/g, "-"), charge = 0;
  // A digit before the sign is the charge's size only after a lone element (Fe3+, O2-); otherwise a count (NH3+, SO3-).
  const c = /([⁰¹²³⁴⁵⁶⁷⁸⁹\d]?)([+-]+|[⁺⁻]+)$/.exec(s);
  if (c && c.index > 0) {
    const lone = c[1] && ELEMENT_SYMBOLS.has(s.slice(0, c.index)), digit = c[1] ? "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c[1]) : -1, sup = digit >= 0;
    const signs = c[2].replace(/⁺/g, "+").replace(/⁻/g, "-"), size = lone || sup ? (sup ? digit : +c[1]) : signs.length;
    if (c[1] && !lone && !sup) c[0] = c[2];
    charge = signs[0] === "+" ? size : -size;
    s = s.slice(0, s.length - c[0].length);
  }
  const out: Unit[] = [], names = Object.keys(ABBREVIATIONS).sort((a, b) => b.length - a.length);
  let bond: number | undefined;
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === "=" || ch === "≡" || ch === "#") { bond = ch === "=" ? 2 : 3; i++; continue; }
    if (ch === "-") { bond = 1; i++; continue; }
    let u: Unit | undefined;
    const from = i - (bond ? 1 : 0);
    if (ch === "(" || ch === "[") {
      let depth = 0, j = i;
      for (; j < s.length; j++) { if ("([".includes(s[j])) depth++; else if (")]".includes(s[j]) && --depth === 0) break; }
      if (j >= s.length || j === i + 1) return undefined;
      const inner = s.slice(i + 1, j), dbl = /^[=]/.test(inner);
      u = { kind: "part", text: dbl ? inner.slice(1) : inner, n: 1, ...(dbl ? { bond: 2 } : {}) };
      i = j + 1;
    } else {
      const g = names.find((n) => s.startsWith(n, i) && !/[a-z]/.test(s[i + n.length] ?? ""));
      const two = s.slice(i, i + 2), el = /^[A-Z][a-z]$/.test(two) && ELEMENT_SYMBOLS.has(two) ? two : ELEMENT_SYMBOLS.has(ch) ? ch : undefined;
      // An abbreviation wins over an element of the same letters (Ac, Pr, Ts), and over a shorter element (Ph, not P).
      if (g && (!el || g.length >= el.length)) { u = { kind: "group", text: g, n: 1 }; i += g.length; }
      else if (el) { u = { kind: "el", text: el, n: 1 }; i += el.length; }
      else return undefined;
    }
    const d = /^\d+/.exec(s.slice(i));
    if (d) { u.n = +d[0]; i += d[0].length; if (u.n < 1 || u.n > 20) return undefined; }
    if (bond) { u.bond = bond; bond = undefined; }
    if (u.kind === "part" && !u.text) return undefined;
    u.raw = s.slice(from, i);
    out.push(u);
  }
  return out.length ? { units: out, charge } : undefined;
}

// A written label in its units as written (OMe: O, Me; CO2Et: C, O2, Et; NH2: N, H2) and its charge as written, or
// undefined when it cannot be read; for writing it the other way round.
export function writtenUnits(label: string): { units: { raw: string; h: boolean }[]; charge: string } | undefined {
  const u = units(label);
  if (!u) return undefined;
  const raws = u.units.map((x) => ({ raw: x.raw ?? x.text, h: x.kind === "el" && x.text === "H" }));
  const body = raws.map((x) => x.raw).join("");
  return { units: raws, charge: label.slice(body.length) };
}

// A tree of atoms: each node an atom (or a group's SMILES), its branches in order.
type Node = { el?: string; smiles?: string; charge?: number; kids: { order: number; node: Node }[]; h?: number; oxo?: true };
const atom = (el: string): Node => ({ el, kids: [] });

// Reads units left to right, from the atom that attaches: hydrogens go on the atom before them, a branch-ending atom or
// abbreviation (F, Me, Ph) and anything with a count (O2, Me3, (OH)2) hangs from the current atom, and any other atom
// carries the chain on. An O straight after a C that goes on (COMe, COOH, CO2Et, CHO) is its C=O; O2 after S, Se or P
// are oxo groups (SO2Me, SO3H).
function build(list: Unit[]): Node | undefined {
  const first = list[0];
  const root = nodeOf(first);
  if (!root) return undefined;
  const one = first.kind === "el" && first.n > 1 ? undefined : root; // C2H5 and the like are WHOLE
  if (!one) return undefined;
  let head = root, headUnit = first, afterH = false;
  for (let k = 1; k < list.length; k++) {
    const u = list[k], last = k === list.length - 1;
    if (u.kind === "el" && u.text === "H") { head.h = (head.h ?? 0) + u.n; afterH = true; continue; }
    const oxoHost = head.el === "S" || head.el === "Se" || head.el === "P" || head.el === "N";
    if (u.kind === "el" && u.text === "O" && head.el === "C" && headUnit.kind === "el" && !afterH && !u.bond && !head.oxo) {
      head.oxo = true;
      if (u.n === 1 && !last) { head.kids.push({ order: 2, node: atom("O") }); continue; } // COMe, COOH, CONH2
      if (u.n === 1 && last) { head.kids.push({ order: 2, node: atom("O") }); continue; } // CO (a ketone's C=O)
      if (u.n === 2) { head.kids.push({ order: 2, node: atom("O") }); const o = atom("O"); head.kids.push({ order: 1, node: o }); head = o; headUnit = u; continue; } // CO2Et
    }
    if (u.kind === "el" && u.text === "O" && head.el === "C" && afterH && last && u.n === 1 && (head.h ?? 0) <= 1) { head.kids.push({ order: 2, node: atom("O") }); continue; } // CHO
    if (u.kind === "el" && u.text === "O" && oxoHost && u.n >= 2) {
      const oxo = head.el === "P" ? 1 : Math.min(2, u.n);
      for (let j = 0; j < oxo; j++) head.kids.push({ order: 2, node: atom("O") });
      const rest = u.n - oxo;
      if (rest === 1) { const o = atom("O"); head.kids.push({ order: 1, node: o }); head = o; headUnit = u; }
      else for (let j = 0; j < rest; j++) head.kids.push({ order: 1, node: atom("O") });
      afterH = false;
      continue;
    }
    afterH = false;
    const ends = u.kind !== "el" || MONO.has(u.text) || u.n > 1;
    for (let j = 0; j < u.n; j++) {
      const n = nodeOf(u);
      if (!n) return undefined;
      if (u.kind === "part" && u.text === "O" && u.n === 1 && head.el === "C" && !head.oxo) { head.oxo = true; head.kids.push({ order: 2, node: n }); continue; } // C(O)Me: the C=O
      head.kids.push({ order: u.bond ?? 1, node: n });
      if (!ends) { head = n; headUnit = u; }
    }
  }
  return root;
}
function nodeOf(u: Unit): Node | undefined {
  if (u.kind === "group") return { smiles: ABBREVIATIONS[u.text], kids: [] };
  if (u.kind === "el") return atom(u.text);
  const inner = read(u.text);
  return inner ? { smiles: inner, kids: [] } : undefined;
}

// SMILES for a tree, from its root.
function write(n: Node): string {
  let s: string;
  if (n.smiles !== undefined) {
    if (!n.kids.length) return n.smiles;
    s = n.smiles; // a group with branches of its own does not happen: groups end branches
  } else {
    const el = n.el!, q = n.charge ? (n.charge > 0 ? "+" : "-") + (Math.abs(n.charge) > 1 ? Math.abs(n.charge) : "") : "";
    s = ORGANIC.has(el) && !q ? el : `[${el}${q}]`;
  }
  const kids = n.kids.map((k) => (k.order === 2 ? "=" : k.order === 3 ? "#" : "") + write(k.node));
  return s + kids.slice(0, -1).map((k) => `(${k})`).join("") + (kids.at(-1) ?? "");
}

// Hydrogens written before the atom they are on, in a label that reads towards its atom (HO, H2N, BocHN), move behind
// it; those written after an atom (PhCH2) stay with it. The units then reverse, so the atom that attaches comes first.
function reversed(list: Unit[]): Unit[] {
  const groups: Unit[][] = [];
  for (let k = 0; k < list.length; k++) {
    const u = list[k];
    if (u.kind === "el" && u.text === "H") {
      const prev = groups.at(-1), before = prev?.[0];
      if (before && before.kind === "el" && before.text !== "H" && prev.length === 1) prev.push(u);
      else { const next = list[k + 1]; if (next && next.kind === "el") { groups.push([next, u]); k++; } else return list; }
    } else groups.push([u]);
  }
  return groups.reverse().flat();
}

// The charge goes on the atom the label ends with in reading order (NH3+, COO-, SO3-, BF3-): the last chain atom.
function chargeLast(root: Node, charge: number) {
  let n = root;
  for (;;) {
    const next = [...n.kids].reverse().find((k) => k.node.el && k.order === 1 && (k.node.kids.length || !MONO.has(k.node.el)) && k.node.el !== "H");
    const chain = n.kids.at(-1);
    if (chain && chain.node.el && chain.order === 1 && !MONO.has(chain.node.el) && next === chain) { n = chain.node; continue; }
    break;
  }
  if (n.smiles !== undefined) return false;
  n.charge = charge;
  return true;
}

function read(label: string): string | undefined {
  if (WHOLE[label]) return WHOLE[label];
  if (ABBREVIATIONS[label]) return ABBREVIATIONS[label];
  const alkyl = /^C(\d+)H(\d+)$/.exec(label);
  if (alkyl && +alkyl[2] === 2 * +alkyl[1] + 1 && +alkyl[1] <= 20) return "C".repeat(+alkyl[1]);
  const u = units(label);
  if (!u) return undefined;
  let list = u.units;
  const first = list[0];
  // A label that cannot start with the atom it attaches by reads towards it (MeO, PhCH2, Et3N, F3C, HO, H2N, AcO).
  const ends = first.kind === "group" || first.kind === "part" || (first.kind === "el" && (MONO.has(first.text) || first.n > 1));
  if (ends && list.length > 1) {
    const back = reversed(list);
    const whole = back.map((x) => (x.kind === "part" ? `(${x.text})` : x.text) + (x.n > 1 ? x.n : "")).join("");
    if (WHOLE[whole]) return WHOLE[whole];
    list = back;
    if (list[0].kind !== "el" || MONO.has(list[0].text) || list[0].n > 1) return undefined;
  } else if (ends && !(first.kind === "el" && first.n === 1)) return undefined;
  const root = build(list);
  if (!root) return undefined;
  if (u.charge && !chargeLast(root, u.charge)) return undefined;
  return write(root);
}

// The SMILES of a written label, its attaching atom first, or undefined when it cannot be read.
const cache = new Map<string, string | undefined>();
export function getLabelSmiles(label: string): string | undefined {
  if (label.length > 40) return undefined;
  if (!cache.has(label)) cache.set(label, read(label));
  return cache.get(label);
}
