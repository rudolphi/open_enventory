// VectorMol 2: a lean editor for structures and reaction equations, for open enventory and Sciformation, offered next to
// the old VectorMol. Its engine is its own (core/: model, editing, drawing, labels, rings, layout); MOL and RXN files,
// residues, reactions and clean-up are the editor's own too (mdl.ts, chemistry.ts, react.ts), and so are the readers for
// ChemDraw's CDXML and BIOVIA Draw's SKC (import/). Canonical SMILES stay with the lab journal, which makes them from the
// molfile.
//
// The iframe interface is VectorMol's, as open enventory calls it (lib/rxnfile.js, lib_applet.php):
//   window.isReady, window.getMolRxnfile(), window.setMolRxnfile(text), window.addTemplate(base64 of zlib-compressed molfile)
//   VecMol2/index.html?mode=mol|rxn|tmpl&lang=de|en&embedded=true&web=off
import "./theme.css"; // before style.ts, which reads the drawing sizes when it loads
import "./vecmol.css";
import { measure, STYLE } from "./style.ts";
import { arrangeMetal } from "./complex.ts";
import { cleanUp, expandResidues, JOIN, labelGroup, smilesMol, withoutHydrogens } from "./chemistry.ts";
import { allylArc, dienePairs, isRxn, oddChain, readMol, readRxn, readSdf, writeMol, writeMolV3000, writeRxn, writeRxnV3000, type AttAtom, type RxnStep } from "./mdl.ts";
import { search as webSearch, suggest as webSuggest } from "./web.ts";
import { productOf, byproductOf, faceReactants, orientProductForReactants, matchReactionDirections, reactsTowards, reactionStep, decided as reactionDecided, ready as reactionReady, type Marks } from "./react.ts";
import { infoDialog } from "./info.ts";
import { AROMATIC, HBOND, isBracket, type Arrow, type Caption, type Molecule, type Shape } from "./core/model.ts";
import { drawArrow, drawMolecule, type Drawing, type Stroke, type TextItem } from "./core/draw.ts";
import { bracketAround, bracketPaths, enclosed, isRepeat, labelAt as bracketLabelAt, moveBracket, nearBrackets, polymerOf, repeatLabel, repeats } from "./brackets.ts";
import * as E from "./core/edit.ts";
import { clean3d } from "./core/layout3d.ts";
import { readCDXML } from "./import/cdxml.ts";
import { skcToCdxml } from "./import/skc.ts";
import { cdxTree, isCdx } from "./import/cdx.ts";
import { frameToScreen, inPlane } from "./core/plane.ts";
import { ABBREVIATIONS, isElementSymbol, isQueryLabel } from "./core/labels.ts";
import { getKekuleBonds, findRings } from "./core/rings.ts";

type P = [number, number];
type BondSpec = E.BondType;
type Tool =
  | { kind: "select" } | { kind: "erase" } | { kind: "arrow"; marking?: boolean } | { kind: "plus" }
  | { kind: "bond"; spec: BondSpec; end?: string; any?: boolean } | { kind: "chain" } | { kind: "ring"; n: number; aromatic: boolean }
  | { kind: "element"; label: string } | { kind: "charge"; d: number } | { kind: "radical" } | { kind: "bracket" } | { kind: "hapto" } | { kind: "template"; mol: Molecule } | { kind: "hotspot" } | { kind: "group" } | { kind: "ungroup" };

const params = new URLSearchParams(location.search);
// Language: English unless the page is asked for German (lang=de, as the lab journal passes its own language). Other
// languages fall back to English; T() is where more would go.
const MODE = params.get("mode") ?? "rxn", EMBEDDED = params.get("embedded") === "true", DE = (params.get("lang") ?? "en").toLowerCase().startsWith("de");
const WEB = params.get("web") !== "off"; // web=off: no structure search on the web (confidential work)
// readonly=true: a structure viewer, as VectorMol's (no toolbar; drag pans, the wheel zooms). setReadOnly() switches it.
let readOnly = params.get("readonly") === "true";
const L = STYLE.bond, SNAP = Math.PI / 12, MAX_FILE = 20 * 1024 * 1024, NS = "http://www.w3.org/2000/svg";
const T = (en: string, de: string) => (DE ? de : en);

// ---- State ----
let doc: Molecule = { atoms: [], bonds: [] }, preview: Molecule | undefined, tool: Tool = { kind: "bond", spec: { type: 1 } };
const undos: Molecule[] = [], redos: Molecule[] = [], templates: Template[] = []; // the lab journal's own (addTemplate)
// selection: atoms; items: arrows and text (plus signs, conditions) by id. hover: what is under the pointer.
let selection = new Set<number>(), items = new Set<number>(), hover: { atom?: number; bond?: number; item?: number } = {}, band: [P, P] | undefined;
// Atoms marked with the arrow tool for a product (react.ts): blue joins, red leaves. Any change to the drawing ends them.
let pointer: P = [0, 0];
let marks: Marks = { join: [], leave: [] };
let pendingByproduct = false;
// Settings, kept in this browser only (a convenience; the editor works the same without them).
const SETTINGS_KEY = "vectormol2.settings";
// bond, mark and ring: the choice each grouped button shows (BOND_CHOICES, MARK_CHOICES, RING_CHOICES). lasso: the
// Select tool's choice, made in its button's menu.
// mdlFormat: what the lab journal gets (handOn) where the lab journal allows V3000: V3000 (π ligands as one bond to their
// middle, coordinative bonds as such; open enventory stores V2000 with the drawing in M  ZZE lines and hands V3000 back),
// or V2000, chosen by hand; either is read. V3000 must be switched on by the lab journal (?v3000=true, as open enventory
// does): without it the editor hands on V2000 only, whatever was chosen, and the V3000 choice is greyed out (the
// Sciformation ELN reads V2000 only). ?format=v2000 or v3000 (a host that fixes it; v3000 switches V3000 on) decides
// instead, and the setting is then shown, not chosen.
// templatePreview: the chosen template small beside the pointer, and over an atom or bond what a click on it would add
// (templates and rings), in light grey. expandR: every residue (OMe, a group made with Group, a chelating ligand) handed on
// drawn out, without its label (handOn); off, Return turns a typed residue into its label, draws it out, and back (labelBox).
// toolStrip: the chosen tool's choices (bonds, rings, the last templates) in a row along the top of the drawing (showStrip). depth: molecules turned in space drawn with depth (draw.ts Style.depth).
const settings: { colourAtoms: boolean; lasso: boolean; showHelpOnStartup: boolean; bond: number; mark: number; ring: number; mdlFormat: "v2000" | "v3000";
  templatePreview: boolean; expandR: boolean; depth: boolean; toolStrip: boolean } =
  { colourAtoms: true, lasso: false, showHelpOnStartup: true, bond: 0, mark: 0, ring: 0, mdlFormat: "v3000", templatePreview: true, expandR: true, depth: false, toolStrip: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")); } catch { /* no storage: defaults */ }
if (settings.mdlFormat !== "v2000") settings.mdlFormat = "v3000";
const hostFormat = ((f) => (f === "v2000" || f === "v3000" ? f : undefined))(params.get("format")?.toLowerCase());
const V3000_ALLOWED = hostFormat === "v3000" || params.get("v3000") === "true";
const handOnFormat = () => (!V3000_ALLOWED ? "v2000" : hostFormat ?? settings.mdlFormat);
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* not kept */ } };
let lasso: P[] | undefined; // the lasso's path while it is drawn
// Select in 3D (the Select menu): for one turn or move only; afterwards, or with Escape, the box (or lasso) again.
let space = false;
// The atom a bond (or chain) just drawn ends on: typing goes to it, as a label, until the next action. under: the atom
// the pointer was over when it was drawn, which does not take the typing from it.
let target: { atom: number; under?: number } | undefined;
let view = { x: -300, y: -200, zoom: 1.5 }; // drawing px at the canvas's top left, and screen px per drawing px

const svg = document.getElementById("canvas") as unknown as SVGSVGElement;
const note = document.getElementById("note")!;

// A change to the drawing. Any change ends the selection, except moving, turning or reshaping the selection itself
// (keep), which keeps it so it can be moved again. An edit sets the charges its bonds call for (E.setAutoCharges: N with
// four bonds is N+), stored as the atom charge the molfile writes (M  CHG); a drawing opened or handed in (auto false)
// keeps its charges as they are.
function commit(m: Molecule, keep = false, auto = true) {
  pendingByproduct = false;
  if (auto) m = E.setAutoCharges(doc, m);
  // Brackets of a repeat unit go when no atom is left in them.
  if (m.shapes?.some(isRepeat)) { const kept = m.shapes.filter((sh) => !isRepeat(sh) || enclosed(m, sh).atoms.length); if (kept.length !== m.shapes.length) m = { ...m, shapes: kept }; }
  target = undefined;
  if (!keep) { selection.clear(); items.clear(); }
  if (m === doc) { if (!keep) draw(); return; }
  undos.push(doc);
  if (undos.length > 200) undos.shift();
  redos.length = 0;
  const newReactionArrow = tool.kind === "arrow" ? reactionArrows(m).find((a) => !reactionArrows(doc).some((old) => old.id === a.id)) : undefined;
  doc = m;
  marks = { join: [], leave: [] };
  selection = new Set([...selection].filter((i) => i < m.atoms.length));
  const ids = new Set(objectIds(m));
  items = newReactionArrow ? new Set([newReactionArrow.id]) : new Set([...items].filter((id) => ids.has(id)));
  changed();
  // A reaction arrow is drawn once: the arrow tool then only marks the reacting atoms (the arrow button again draws
  // another arrow).
  if (newReactionArrow) tool = { kind: "arrow", marking: true };
  if (newReactionArrow) say(T("Bond-forming mode: click the reacting atoms and leaving groups. Escape returns to Single Bond.",
    "Bindungsbildungsmodus: reagierende Atome und Abgangsgruppen anklicken. Escape kehrt zur Einfachbindung zurück."));
}
function step(from: Molecule[], to: Molecule[]) {
  pendingByproduct = false;
  const m = from.pop();
  if (!m) return;
  to.push(doc);
  doc = m;
  marks = { join: [], leave: [] };
  selection.clear();
  items.clear();
  target = undefined;
  changed();
}
function changed() {
  preview = undefined;
  draw();
  warnArrows();
  parent?.postMessage?.({ vecmol: "changed" }, "*");
  // As VectorMol: a "change" event on the editor's window, for pages that build tools on the editor
  // (iframe.contentWindow.addEventListener("change", …), or jQuery's $(frame).on("change", …)). detail.vecmol tells it
  // from a change event of an input that bubbles up.
  dispatchEvent(new CustomEvent("change", { detail: { vecmol: true } }));
}
// While the drawing has more than one reaction arrow, the status bar says so (the arrows are marked red in draw); the
// message goes once only one is left.
let arrowWarning = "";
function warnArrows() {
  const many = reactionArrows(doc).length > 1;
  const msg = T("More than one reaction arrow: the lab journal stores one reaction per entry. Remove the other arrows before handing on.",
    "Mehr als ein Reaktionspfeil: Das Laborjournal speichert eine Reaktion pro Eintrag. Vor der Übergabe die übrigen Pfeile entfernen.");
  if (many && note.textContent !== msg) { say(msg); arrowWarning = msg; }
  else if (!many && arrowWarning && note.textContent === arrowWarning) { say(""); arrowWarning = ""; }
}

// ---- Reactions ----
// Reaction arrows: straight reaction and equilibrium arrows. Curved (electron) arrows, resonance, retrosynthesis and
// no-reaction arrows and lines are not reactions. In structure mode (mode=mol) there are none: the drawing is structures.
const REACTION_KINDS = new Set(["reaction", "equilibrium"]);
const reactionArrows = (m: Molecule): Arrow[] => (MODE === "mol" ? [] : (m.arrows ?? []).filter((a) => REACTION_KINDS.has(a.kind)));
// One step for the reaction arrow: structures behind its middle are reactants, beyond it products, and those level
// with it (over or under it) agents. That is the reaction VectorMol draws.
// A click on an atom with the arrow tool: an atom bonded to a blue one turns red (it leaves, with everything beyond
// it), any other turns blue (it joins; two at most); a marked atom is unmarked. Once the marks decide the product and
// a leaving group is marked, the product is drawn; Return draws it without one (two atoms that each give up an H).
function markAtom(i: number) {
  const { join, leave } = marks;
  if (join.includes(i)) marks = { join: join.filter((x) => x !== i), leave };
  else if (leave.includes(i)) marks = { ...marks, join, leave: leave.filter((x) => x !== i) };
  else if (E.getNeighbours(doc, i).some((j) => join.includes(j))) marks = { ...marks, join, leave: [...leave, i] };
  else if (join.length < 2) marks = { ...marks, join: [...join, i], leave };
  else { say(T("Two atoms join (blue). Click one again to unmark it.", "Zwei Atome verbinden sich (blau). Zum Abwählen erneut anklicken.")); return; }
  if (reactionDecided(doc, marks)) return drawProduct();
  say(marks.join.length < 2 ? T("Click the atoms that join (blue), then each leaving group (red).", "Die Atome anklicken, die sich verbinden (blau), dann jede Abgangsgruppe (rot).")
    : T("Click the leaving group on a blue atom (red), or press Return when each gives up a hydrogen.", "Die Abgangsgruppe an einem blauen Atom anklicken (rot), oder Return drücken, wenn jedes ein H abgibt."));
  draw();
}
// Choose the multiple bond next to a blue atom instead of a leaving group.
function markBond(i: number) {
  const b = doc.bonds[i];
  if (marks.bond === i) { const { bond: _, ...rest } = marks; marks = rest; draw(); return; }
  if ((b.type !== 2 && b.type !== 3) || b.query || !marks.join.some((j) => b.atoms.includes(j))) {
    say(T("First mark a joining atom (blue), then its adjacent double or triple bond.", "Zuerst ein Verknüpfungsatom (blau), dann seine benachbarte Doppel- oder Dreifachbindung markieren."));
    return;
  }
  marks = { ...marks, bond: i };
  if (reactionDecided(doc, marks)) return drawProduct();
  say(T("Addition selected. Mark the other joining atom and its leaving group, or press Return for hydrogen.", "Addition gewählt. Das andere Verknüpfungsatom und seine Abgangsgruppe markieren, oder Return für Wasserstoff drücken."));
  draw();
}
// The product of the marks, placed after the head of the reaction arrow nearest the joining atoms: the larger reactant as drawn (the same shape, at the same height), the smaller one joined where the
// leaving group was, laid as a 120° zigzag running outwards, and turned the same way among the reactants. Then the row
// (reactants, plus signs, the arrow, the product) spaced evenly when the arrow is level and points right.
function drawProduct() {
  const r = reactionReady(doc, marks), made = r === true ? productOf(doc, marks) : undefined;
  if (!made) {
    say(r === -1 ? T("Mark the two atoms that join (blue): two atoms not bonded to each other.", "Die zwei Atome markieren, die sich verbinden (blau): zwei nicht miteinander verbundene Atome.")
      : T(`The blue ${doc.atoms[r as number].label} has no hydrogen to give up: click its leaving group (red).`, `Das blaue ${doc.atoms[r as number].label} hat kein H abzugeben: seine Abgangsgruppe anklicken (rot).`));
    return draw();
  }
  const m = marks, ang = (v: P) => Math.atan2(v[1], v[0]), pos = (i: number) => atomPos(doc, i);
  const turnAbout = (q: P, c: P, t: number): P => [c[0] + (q[0] - c[0]) * Math.cos(t) - (q[1] - c[1]) * Math.sin(t), c[1] + (q[0] - c[0]) * Math.sin(t) + (q[1] - c[1]) * Math.cos(t)];
  const mid = m.join.reduce((s, i) => [s[0] + pos(i)[0] / 2, s[1] + pos(i)[1] / 2] as P, [0, 0] as P);
  const arrow = reactionArrows(doc).reduce((best, a) => (dist(a.from, mid) < dist(best.from, mid) ? a : best));
  const l = dist(arrow.from, arrow.to) || 1, u: P = [(arrow.to[0] - arrow.from[0]) / l, (arrow.to[1] - arrow.from[1]) / l];
  const frags = E.getMolecules(doc), fragOf = (i: number) => frags.find((g) => g.includes(i)) ?? [i];
  const [j0, j1] = m.join, f0 = fragOf(j0), f1 = fragOf(j1);
  let base = doc, prod: Molecule;
  if (m.bond !== undefined) prod = made.mol; // addition already places both new substituents
  else if (f0.includes(j1)) prod = cleanStructures(made.mol); // a ring closed within one structure
  else {
    const [big, small] = f0.length >= f1.length ? [j0, j1] : [j1, j0], smallSet = new Set(fragOf(small));
    const dA = reactsTowards(doc, m, big, (j) => E.getNewBondDirection(doc, j) as [number, number]);
    const pa = pos(big), pb = pos(small);
    const leave = m.leave.find((x) => E.getNeighbours(doc, x).includes(big)), len = leave !== undefined ? dist(pa, pos(leave)) || 1 : 1;
    const target: P = [pa[0] + dA[0] * len, pa[1] + dA[1] * len];
    const keptBig = made.from.flatMap((o) => (smallSet.has(o) ? [] : [pos(o)])), smallAtoms = made.from.filter((o) => smallSet.has(o));
    const centre: P = [keptBig.reduce((t, q) => t + q[0], 0) / keptBig.length, keptBig.reduce((t, q) => t + q[1], 0) / keptBig.length];
    const place = (o: number, t: number, flip: boolean): P => { const v: P = [pos(o)[0] - pb[0], (pos(o)[1] - pb[1]) * (flip ? -1 : 1)]; const q = turnAbout(v, [0, 0], t); return [target[0] + q[0], target[1] + q[1]]; };
    const toBig = ang([pa[0] - target[0], pa[1] - target[1]]), bonded = E.getNeighbours(doc, small).filter((n) => smallAtoms.includes(n));
    // Of its 24 placements (turned in 30° steps about the joining atom, each also mirrored): bonds leaving the joining
    // atom at 120° (±20°) to the new bond, nothing nearer the larger part than 0.8 of a bond, then the one reaching
    // furthest from the larger part.
    let best = { t: 0, flip: false, score: -Infinity };
    for (const flip of [false, true]) for (let k = 0; k < 12; k++) {
      const t = (k * Math.PI) / 6, at = smallAtoms.map((o) => place(o, t, flip));
      const wide = bonded.every((n) => { const q = place(n, t, flip), a = Math.abs(((ang([q[0] - target[0], q[1] - target[1]]) - toBig + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); return Math.abs(a - (2 * Math.PI) / 3) <= Math.PI / 9; });
      const clear = at.every((q, i) => smallAtoms[i] === small || keptBig.every((b) => dist(q, b) >= 0.8));
      const score = at.reduce((s, q) => s + dist(q, centre), 0) + (wide ? 1000 : 0) + (clear ? 500 : 0);
      if (score > best.score + 1e-9) best = { t, flip, score };
    }
    prod = { ...made.mol, atoms: made.mol.atoms.map((a, k) => {
      const o = made.from[k];
      if (!smallSet.has(o)) return a;
      const q = place(o, best.t, best.flip);
      return { ...a, location: [q[0], q[1], a.location[2] ?? 0] as [number, number, number] };
    }) };
  }
  base = faceReactants(doc, m, u);
  const pts = prod.atoms.map((a): P => [a.location[0], a.location[1]]), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const level = Math.abs(u[1]) < 0.25;
  let off: P;
  if (level && !f0.includes(j1)) off = u[0] > 0 ? [arrow.to[0] + 1 - Math.min(...xs), 0] : [arrow.to[0] - 1 - Math.max(...xs), 0];
  else {
    // Its near side one bond length past the head, its middle on the arrow's line.
    const c: P = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const back = -Math.min(...pts.map((q) => (q[0] - c[0]) * u[0] + (q[1] - c[1]) * u[1])), at: P = [arrow.to[0] + u[0] * (1 + back), arrow.to[1] + u[1] * (1 + back)];
    off = [at[0] - c[0], at[1] - c[1]];
  }
  let out = E.insertMolecule(base, prod, off).mol;
  const productJoin = m.join.map((i) => doc.atoms.length + made.from.indexOf(i)) as [number, number];
  out = { ...out, bonds: out.bonds.map((b) => {
    if (b.atoms[0] < doc.atoms.length || b.atoms[1] < doc.atoms.length) return b;
    const { layoutAnchor: _, ...plain } = b;
    return b.atoms.includes(productJoin[0]) && b.atoms.includes(productJoin[1]) ? { ...plain, layoutAnchor: true } : plain;
  }) };
  const byproduct = byproductOf(doc, m), byproductIds: number[] = [];
  let byproductPlus: number | undefined;
  if (byproduct) {
    const right = Math.max(...out.atoms.map((a) => a.location[0]));
    byproductIds.push(...byproduct.atoms.map((_, i) => out.atoms.length + i));
    out = E.insertMolecule(out, byproduct, [right + 3, arrow.to[1]]).mol;
    [out, byproductPlus] = E.addText(out, { text: "+", x: right + 1.5, y: arrow.to[1] - 0.15, size: 10 });
  }
  // Reaction roles belong to the input drawing. Rotation can carry a reactant's centre over the
  // arrow: never infer its role again from the transformed coordinates.
  // Clean the complete reaction in this same undo step, turn the product to agree with the starting materials'
  // order along the arrow, and match the starting materials only after the product's geometry is
  // decided, so their leaving bonds have that exact directed angle.
  out = orientProductForReactants(cleanStructures(out), m, productJoin, doc, u);
  out = matchReactionDirections(out, m, productJoin);
  const roles = stepsOf(doc, arrow)[0];
  if (roles) {
    const reacting = new Set([...f0, ...f1]);
    // A reactant with more than one structure (K⁺ ⁻OtBu) stays whole.
    const reactants = roles.reactants.filter((g) => !g.some((i) => reacting.has(i)));
    reactants.push(...roles.reactants.filter((g) => g.some((i) => reacting.has(i))));
    for (const f of f0.includes(j1) ? [f0] : [f0, f1]) if (!reactants.some((g) => g.includes(f[0]))) reactants.push(f);
    const added = prod.atoms.map((_, i) => doc.atoms.length + i);
    const rowRoles = { reactants, products: [...roles.products, added, ...(byproductIds.length ? [byproductIds] : [])], agents: roles.agents.filter((g) => !g.some((i) => reacting.has(i))) };
    if (level && u[0] > 0) out = spaceRow(out, arrow, true, rowRoles, doc);
  }
  commit(out);
  setTool({ kind: "select" });
  if (byproductIds.length) {
    selection = new Set(byproductIds);
    items = new Set(byproductPlus === undefined ? [] : [byproductPlus]);
    pendingByproduct = true;
    draw();
  }
  // The view takes in the product when it falls outside it.
  const box = svg.getBoundingClientRect(), seen = (i: number) => {
    const x = out.atoms[i].location[0] * L, y = -out.atoms[i].location[1] * L;
    return x >= view.x && x <= view.x + box.width / view.zoom && y >= view.y && y <= view.y + box.height / view.zoom;
  };
  if (!out.atoms.every((_, i) => seen(i))) fit();
  say(byproductIds.length ? T("Byproduct selected: Return keeps it; Delete removes it and its plus sign.", "Nebenprodukt markiert: Return behält es; Entf entfernt es samt Pluszeichen.")
    : T("Product drawn after the arrow.", "Produkt hinter dem Pfeil gezeichnet."));
}
// A reaction row spaced evenly, from where its first part is: the reactants (structures before the arrow), the plus
// signs among them, the arrow (with the text and structures over and under it), then the products and their plus
// signs. The gap is 1.5 times the text size, at least one bond length. level: each part also
// centred on the arrow's line; otherwise moved across only (a
// product just drawn keeps the height of the reactant it came from).
function spaceRow(m: Molecule, arrow: Arrow, level: boolean, roles = stepsOf(m, arrow)[0], source = m): Molecule {
  const gap = Math.max(1, (1.5 * STYLE.size) / STYLE.bond), ink = drawMolecule(m, STYLE, measure).ink;
  // Boxes in bond lengths, y up: [left, bottom, right, top].
  const boxOf = (atoms: number[]): number[] => { const bs = atoms.map((i) => ink[i]).filter(Boolean); return [Math.min(...bs.map((b) => b[0])) / L, -Math.max(...bs.map((b) => b[3])) / L, Math.max(...bs.map((b) => b[2])) / L, -Math.min(...bs.map((b) => b[1])) / L]; };
  const x0 = Math.min(arrow.from[0], arrow.to[0]), x1 = Math.max(arrow.from[0], arrow.to[0]), line = (arrow.from[1] + arrow.to[1]) / 2;
  type Part = { atoms: number[]; items: number[]; box: number[]; order?: number; fixed?: boolean };
  const before: Part[] = [], after: Part[] = [], over: number[] = [];
  // A reactant or product of more than one structure (K⁺ ⁻OtBu) moves as one part.
  const roleOf = new Map<number, number[]>();
  for (const g of [...(roles?.reactants ?? []), ...(roles?.products ?? [])]) for (const i of g) roleOf.set(i, g);
  const units = E.getMolecules(m).filter((f) => !roleOf.has(f[0]) || roleOf.get(f[0])![0] === f[0]).map((f) => (roleOf.get(f[0]) ?? f).filter((i) => m.atoms[i]));
  for (const f of units) {
    const cx = f.reduce((s, i) => s + m.atoms[i].location[0], 0) / f.length;
    const inRole = (list: number[][] | undefined) => list?.some((g) => g.includes(f[0]));
    const target = roles ? inRole(roles.reactants) ? before : inRole(roles.products) ? after : undefined : cx < x0 ? before : cx > x1 ? after : undefined;
    // Sort by the original drawing, too: a long group can swing past another reagent while turning.
    const original = f.filter((i) => source.atoms[i]);
    const order = original.length ? original.reduce((s, i) => s + source.atoms[i].location[0], 0) / original.length : cx;
    target?.push({ atoms: f, items: [], box: boxOf(f), order });
    if (!target) over.push(...f);
  }
  const middle = (c: Caption) => { const b = captionBox(c); return (b[0] + b[2]) / 2; };
  const texts = (m.captions ?? []).filter((c) => c.text.trim() !== "+" && middle(c) >= x0 && middle(c) <= x1).map((c) => c.id);
  for (const c of m.captions ?? []) if (c.text.trim() === "+") (middle(c) < x0 ? before : middle(c) > x1 ? after : undefined)?.push({ atoms: [], items: [c.id], box: captionBox(c) });
  if (!before.length && !after.length) return m;
  before.sort((p, q) => (p.order ?? (p.box[0] + p.box[2]) / 2) - (q.order ?? (q.box[0] + q.box[2]) / 2));
  after.sort((p, q) => (p.order ?? (p.box[0] + p.box[2]) / 2) - (q.order ?? (q.box[0] + q.box[2]) / 2));
  const row: Part[] = [...before, { atoms: over, items: [arrow.id, ...texts], box: [x0, line, x1, line], fixed: true }, ...after];
  let out = m, x = row[0].box[2];
  row.forEach((t, k) => {
    const dx = k ? x + gap - t.box[0] : 0, dy = level && !t.fixed ? line - (t.box[1] + t.box[3]) / 2 : 0;
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) {
      const ids = new Set(t.items);
      out = E.translateAtoms(out, new Set(t.atoms), [dx, dy]);
      out = { ...out, captions: out.captions?.map((c) => (ids.has(c.id) ? { ...c, x: c.x + dx, y: c.y + dy } : c)), arrows: out.arrows?.map((a) => (ids.has(a.id) ? { ...a, from: [a.from[0] + dx, a.from[1] + dy] as P, to: [a.to[0] + dx, a.to[1] + dy] as P } : a)) };
    }
    x = t.box[2] + dx;
  });
  return out;
}
// Clean Up: each structure cleaned (chemistry.ts), then a reaction with one level arrow pointing right laid out on the
// arrow's line with even gaps.
// The point where an η bond meets its π system: the middle of its atoms (a ring, a double bond), or of an allyl's arc.
// Its depth: the middle of its atoms' depths, so the point stays on a ring turned in 3D.
const depthOf = (m: Molecule, group: number[]) => group.reduce((s, i) => s + (m.atoms[i].location[2] ?? 0), 0) / (group.length || 1);
// metal: where the metal is, so an allyl's arc (and the point) faces it (allylArc).
function haptoPoint(m: Molecule, group: number[], metal?: readonly number[]): P {
  const path = oddChain(m, group);
  return path ? allylArc(m, path, metal).mid : group.reduce((q, i) => [q[0] + atomPos(m, i)[0] / group.length, q[1] + atomPos(m, i)[1] / group.length] as P, [0, 0] as P);
}
// The place of the metal bonded to π point i, if any.
const metalAt = (m: Molecule, i: number) => { const b = m.bonds.find((x) => x.atoms.includes(i)); return b ? m.atoms[b.atoms[0] === i ? b.atoms[1] : b.atoms[0]]?.location : undefined; };
// Clean Up Structure (chemistry.ts) with each π ligand's centre point kept on its atoms (Henric Janning, 12 November
// 2026): cleanUp makes a ligand regular and turns it but leaves the point, so each η point goes back to its π system
// (haptoPoint) and a variable attachment moves as its atoms' middle moved. The metal and all else bonded to the point
// move with it (by the points' mean shift).
function cleanStructures(m: Molecule): Molecule {
  const out = cleanUp(m), middle = (x: Molecule, g: number[]) => haptoPoint({ ...x, bonds: [] }, g);
  let res = out;
  for (const f of E.getMolecules(out, false)) {
    const pts = f.filter((i) => out.atoms[i].centre);
    if (!pts.length) continue;
    const to = new Map(pts.map((i) => {
      const c = out.atoms[i].centre!, here = atomPos(out, i);
      if (!c.variable) return [i, haptoPoint(out, c.atoms, metalAt(out, i))] as const;
      const a = middle(m, c.atoms), b = middle(out, c.atoms);
      return [i, [here[0] + b[0] - a[0], here[1] + b[1] - a[1]] as P] as const;
    }));
    const d = pts.reduce((sum, i) => [sum[0] + (to.get(i)![0] - atomPos(out, i)[0]) / pts.length, sum[1] + (to.get(i)![1] - atomPos(out, i)[1]) / pts.length] as P, [0, 0] as P);
    res = E.translateAtoms(res, new Set(f), d);
    res = { ...res, atoms: res.atoms.map((a, i) => (to.has(i) ? { ...a, location: [to.get(i)![0], to.get(i)![1], depthOf(res, a.centre!.atoms)] as [number, number, number] } : a)) };
    // A metal with one π ligand: put at its realistic distance, its other ligands round it (complex.ts).
    const fixed = pts.filter((i) => !out.atoms[i].centre!.variable);
    if (fixed.length === 1) {
      const nb = res.bonds.filter((b) => b.atoms.includes(fixed[0])).map((b) => (b.atoms[0] === fixed[0] ? b.atoms[1] : b.atoms[0]));
      if (nb.length === 1 && E.isMetal(res.atoms[nb[0]]) && !(res.atoms[nb[0]].location[2] ?? 0)) res = arrangeMetal(res, nb[0], fixed[0]) ?? res;
    }
  }
  return res;
}
// Clean Up in 3D (core/layout3d.ts): the structures with a selected atom, or all, given a 3D shape; each allyl's η
// point then goes back onto its arc (as seen), and a reaction's row is spaced again as after Clean Up.
function cleanAll3d(m: Molecule): Molecule {
  let out = clean3d(m, new Set([...selection].filter((i) => m.atoms[i])));
  out = { ...out, atoms: out.atoms.map((a, i) => {
    const path = a.centre && !a.centre.variable ? oddChain(out, a.centre.atoms) : undefined;
    if (!path) return a;
    const q = allylArc(out, path, metalAt(out, i)).mid;
    return { ...a, location: [q[0], q[1], a.location[2] ?? 0] as [number, number, number] };
  }) };
  const arrows = reactionArrows(out), a = arrows[0];
  if (arrows.length !== 1 || Math.abs(a.to[1] - a.from[1]) > 0.25 * Math.abs(a.to[0] - a.from[0]) || a.to[0] <= a.from[0]) return out;
  return spaceRow(out, a, false, stepsOf(m)[0], m);
}
function cleanAll(m: Molecule): Molecule {
  // A structure turned in 3D (or read with depth) is left as it is: cleanUp skips it, so it keeps its shape.
  const out = cleanStructures(m), arrows = reactionArrows(out), a = arrows[0];
  if (arrows.length !== 1 || Math.abs(a.to[1] - a.from[1]) > 0.25 * Math.abs(a.to[0] - a.from[0]) || a.to[0] <= a.from[0]) return out;
  return spaceRow(out, a, true, stepsOf(m)[0], m);
}
// After a structure in a reaction is turned or flipped (m, from doc): the row's gaps made even again, moved across
// only, so nothing overlaps its neighbour and each part keeps its height. The roles are read from the drawing before
// the turn, as a turned structure's middle can swing past the arrow. Only for one level arrow pointing right, as
// Clean up; otherwise m as it is.
function respaced(m: Molecule): Molecule {
  const arrows = reactionArrows(m), a = arrows[0];
  if (arrows.length !== 1 || Math.abs(a.to[1] - a.from[1]) > 0.25 * Math.abs(a.to[0] - a.from[0]) || a.to[0] <= a.from[0]) return m;
  return spaceRow(m, a, false, stepsOf(doc, reactionArrows(doc).find((x) => x.id === a.id) ?? a)[0], doc);
}
// The reaction step of arrow a (the first reaction arrow): its structures as reactants, products and reagents, a
// structure being what lies between plus signs (react.ts reactionStep).
function stepsOf(m: Molecule, a = reactionArrows(m)[0]): RxnStep[] {
  if (!a) return [];
  const plus = (m.captions ?? []).filter((c) => c.text.trim() === "+").map((c) => { const b = captionBox(c); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] as P; });
  return [reactionStep(m, a, plus)];
}
const isReaction = (m: Molecule) => reactionArrows(m).length > 0;
// MDL V2000, as open enventory reads it: an RXN file for a reaction, otherwise a molfile.
const mdlOf = (m: Molecule) => (isReaction(m) ? writeRxn(m, stepsOf(m)[0]) : writeMol(m));

// ---- Reading files ----
function readText(text: string): Molecule {
  if (text.length > MAX_FILE) throw new Error(T("The file is too large.", "Die Datei ist zu groß."));
  if (/<CDXML[\s>/]/.test(text.slice(0, 65536))) return E.normaliseMolecule(readCDXML(text));
  if (isRxn(text)) return readRxn(text);
  if (/M {2}END|V2000|V3000/.test(text)) {
    const mols = readSdf(text);
    return mols.length === 1 ? mols[0] : E.arrangeInRow(mols);
  }
  const smiles = fromSmiles(text);
  if (smiles) return smiles;
  throw new Error(T("VectorMol 2 reads MOL, RXN, SDF, CDXML and SKC files, and SMILES.", "VectorMol 2 liest MOL-, RXN-, SDF-, CDXML- und SKC-Dateien sowie SMILES."));
}
// SMILES text (Octet Draw's or ChemDraw's Copy As SMILES, a database): each structure (parts separated by dots) drawn
// out and cleaned up, side by side; a reaction SMILES (reactants>agents>products) with a reaction arrow between the
// reactants and products and plus signs between the structures. Undefined for text that is no SMILES.
function fromSmiles(text: string): Molecule | undefined {
  const t = text.trim();
  if (!t || t.length > 5000 || /\s/.test(t) || !/^[A-Za-z0-9@+\-[\]()=#$:\/\%.>*]+$/.test(t) || !/[A-Za-z]/.test(t)) return undefined;
  const side = (part: string): Molecule[] | undefined => {
    const out: Molecule[] = [];
    for (const one of part.split(".").filter(Boolean)) { const m = smilesMol(one); if (!m) return undefined; out.push(E.normaliseMolecule(cleanUp(m))); }
    return out;
  };
  const row = (mols: Molecule[], x: number): { mol: Molecule; end: number } => {
    let m: Molecule = { atoms: [], bonds: [] };
    mols.forEach((one, k) => {
      const b = E.getDrawingBox(one)!;
      // Labels reach about half a bond past their atoms: the plus sign sits in the gap.
      if (k) { m = E.addText(m, { text: "+", x: x + 0.85, y: -0.15, size: 10 })[0]; x += 2.2; }
      m = E.insertMolecule(m, one, [x - b[0], 0]).mol;
      x += b[2] - b[0] + 0.5;
    });
    return { mol: m, end: x };
  };
  const parts = t.split(">");
  if (parts.length === 1) { const mols = side(t); return mols?.length ? E.arrangeInRow(mols) : undefined; }
  if (parts.length !== 3) return undefined;
  const [left, agents, right] = parts.map(side);
  if (!left || !agents || !right || !left.length || !right.length) return undefined;
  const r = row(left, 0), arrowFrom = r.end + 1, arrowTo = arrowFrom + 3;
  let m = E.insertArrow(r.mol, { kind: "reaction", from: [arrowFrom, 0], to: [arrowTo, 0] })[0];
  // Agents over the arrow.
  for (const a of agents) { const b = E.getDrawingBox(a)!; m = E.insertMolecule(m, a, [(arrowFrom + arrowTo) / 2 - (b[0] + b[2]) / 2, 1 - b[1]]).mol; }
  const p = row(right, arrowTo + 1);
  return E.insertMolecule(m, p.mol).mol;
}
function readBytes(name: string, bytes: Uint8Array): Molecule {
  if (bytes.length > MAX_FILE) throw new Error(T("The file is too large.", "Die Datei ist zu groß."));
  const ext = name.toLowerCase().split(".").pop();
  // A binary ChemDraw file (CDX), read into the tree its CDXML would give.
  if (isCdx(bytes)) return E.normaliseMolecule(readCDXML(cdxTree(bytes)));
  if (ext === "cdx") throw new Error(T("This file is damaged or is not a ChemDraw drawing.", "Diese Datei ist beschädigt oder keine ChemDraw-Zeichnung."));
  if (ext === "skc" || (bytes[0] === 1 && bytes[1] === 3 && bytes[2] === 0)) return E.normaliseMolecule(readCDXML(skcToCdxml(bytes)));
  return readText(new TextDecoder().decode(bytes));
}
function load(m: Molecule) {
  commit(m, false, false);
  selection.clear();
  fit();
  const bad = unreadable(doc);
  if (bad.length) say(T(`Marked red: ${[...new Set(bad.map((i) => doc.atoms[i].text))].join(", ")} cannot be read. Draw it out or change the label before handing the structure on.`, `Rot markiert: ${[...new Set(bad.map((i) => doc.atoms[i].text))].join(", ")} ist nicht lesbar. Vor der Übergabe ausschreiben oder Beschriftung ändern.`));
}
async function openFile(f: File) {
  try { say(""); load(readBytes(f.name, new Uint8Array(await f.arrayBuffer()))); } catch (e) { say(readError(e)); }
}
// A structure added from outside (web search, paste): placed to the right of everything drawn (arrows
// and text too), selected, and the Select tool taken, so the next drag moves it instead of drawing on it.
function addBeside(add: Molecule) {
  const b = E.getDrawingBox(doc), ab = E.getDrawingBox(add);
  const off: P = b && ab ? [b[2] - ab[0] + 2, (b[1] + b[3]) / 2 - (ab[1] + ab[3]) / 2] : [0, 0];
  const r = E.insertMolecule(doc, add, off);
  commit(r.mol);
  selection = new Set(r.atoms);
  items = new Set(r.items);
  setTool({ kind: "select" });
  fit();
}
function say(text: string) { note.textContent = text; }
// A file that cannot be read, said plainly in the editor's language (the readers' own messages are English and
// technical; the reason is kept after a colon).
function readError(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  if (m.startsWith("VectorMol 2")) return m;
  if (/too large/i.test(m)) return T("The file is too large to open.", "Die Datei ist zu groß zum Öffnen.");
  if (/ChemDraw/i.test(m)) return T("The ChemDraw file is damaged or cannot be read.", "Die ChemDraw-Datei ist beschädigt oder nicht lesbar.");
  if (/BIOVIA|sketch/i.test(m)) return T("The BIOVIA Draw file is damaged or cannot be read.", "Die BIOVIA-Draw-Datei ist beschädigt oder nicht lesbar.");
  if (/molfile|RXN|counts/i.test(m)) return T(`The molfile is damaged or cannot be read (${m.replace(/^.*?:\s*/, "").replace(/\.$/, "")}).`, "Das Molfile ist beschädigt oder nicht lesbar.");
  return T("The file cannot be read.", "Die Datei ist nicht lesbar.");
}

// ---- Geometry ----
const toDoc = (e: { clientX: number; clientY: number }): P => {
  const r = svg.getBoundingClientRect();
  return [(view.x + (e.clientX - r.left) / view.zoom) / L, -(view.y + (e.clientY - r.top) / view.zoom) / L];
};
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const atomPos = (m: Molecule, i: number): P => [m.atoms[i].location[0], m.atoms[i].location[1]];
function segDist(p: P, a: P, b: P) {
  const d: P = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return dist(p, [a[0] + t * d[0], a[1] + t * d[1]]);
}
const arrowAt = (m: Molecule, p: P) => (m.arrows ?? []).find((a) => segDist(p, a.from, a.to) < 0.25);
// A text's box (bond lengths, y up), from its size and length: about 0.4 bond lengths a character at 10 pt.
function captionBox(c: Caption): [number, number, number, number] {
  const k = (c.size ?? 10) / 10, w = Math.max(0.4, c.text.length * 0.4) * k, x0 = c.align === "centre" ? c.x - w / 2 : c.align === "right" ? c.x - w : c.x;
  return [x0 - 0.08, c.y - 0.15 * k, x0 + w + 0.08, c.y + 0.6 * k];
}
const inBox = (p: P, [x0, y0, x1, y1]: number[]) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
const captionAt = (m: Molecule, p: P) => (m.captions ?? []).find((c) => inBox(p, captionBox(c)));
// The arrow or text under p, by id.
const bracketAt = (m: Molecule, p: P) => (m.shapes ?? []).find((sh) => isBracket(sh) && nearBrackets(sh, p, 0.2, m));
const itemAt = (m: Molecule, p: P) => (arrowAt(m, p) ?? captionAt(m, p) ?? bracketAt(m, p))?.id;
// An arrow's end under p (a straight arrow's start or end, within a few screen pixels), to drag it.
const GRIP_HIT = 9; // screen px
function gripAt(m: Molecule, p: P): { id: number; which: "from" | "to" } | undefined {
  let best: { id: number; which: "from" | "to"; d: number } | undefined;
  for (const a of m.arrows ?? []) {
    for (const which of ["from", "to"] as const) {
      const d = dist(p, a[which]) * view.zoom * L;
      if (d <= GRIP_HIT && (!best || d < best.d)) best = { id: a.id, which, d };
    }
  }
  return best && { id: best.id, which: best.which };
}
const objectIds = (m: Molecule) => [...(m.arrows ?? []), ...(m.captions ?? []), ...(m.shapes ?? []).filter(isBracket)].map((x) => x.id);
// Arrows and text moved by d (bond lengths).
function moveItems(m: Molecule, ids: Set<number>, [dx, dy]: P): Molecule {
  if (!ids.size) return m;
  const sh = (q: [number, number]): [number, number] => [q[0] + dx, q[1] + dy];
  return {
    ...m,
    ...(m.arrows ? { arrows: m.arrows.map((a) => (!ids.has(a.id) ? a : { ...a, from: sh(a.from), to: sh(a.to) })) } : {}),
    ...(m.captions ? { captions: m.captions.map((c) => (ids.has(c.id) ? { ...c, x: c.x + dx, y: c.y + dy } : c)) } : {}),
    ...(m.shapes ? { shapes: m.shapes.map((sh) => (ids.has(sh.id) ? moveBracket(sh, [dx, dy]) : sh)) } : {}),
  };
}
function deleteItems(m: Molecule, ids: Set<number>): Molecule {
  if (!ids.size) return m;
  return { ...m, ...(m.arrows ? { arrows: m.arrows.filter((a) => !ids.has(a.id)) } : {}), ...(m.captions ? { captions: m.captions.filter((c) => !ids.has(c.id)) } : {}), ...(m.shapes ? { shapes: m.shapes.filter((sh) => !ids.has(sh.id)) } : {}) };
}
// The selected objects, and the brackets of each repeat unit whose atoms are all selected: brackets move with their atoms.
function carried(m: Molecule): Set<number> {
  const extra = selection.size ? repeats(m).filter((r) => r.atoms.every((i) => selection.has(i))).map((r) => r.sh.id) : [];
  return extra.length ? new Set([...items, ...extra]) : items;
}
// Brackets fitted round their atoms again after a turn or a flip (they stay upright), keeping their meaning.
function refitBrackets(before: Molecule, after: Molecule, ids: Set<number>): Molecule {
  const units = repeats(before).filter((r) => ids.has(r.sh.id));
  if (!units.length) return after;
  const fit = new Map(units.map((r) => [r.sh.id, bracketAround(after, r.atoms)]));
  return { ...after, shapes: after.shapes?.map((sh) => { const f = fit.get(sh.id); return f ? { ...sh, from: f.from, to: f.to } : sh; }) };
}
// Everything selected moved, or deleted: atoms and objects together.
const moveSelection = (m: Molecule, d: P) => moveItems(E.translateAtoms(m, selection, d), carried(m), d);
// Atom colours by element, as chemists like them (O red, N blue …): the labels take the colour, carbon stays black.
const ELEMENT_COLOURS: Record<string, string> = { N: "#2A4DB3", O: "#CC2E2E", S: "#9A6A00", P: "#C25E12", F: "#2A8358", Cl: "#2A8358", Br: "#A04722", I: "#8E1F95", B: "#B5506B", Si: "#8A6A35" };
const NONMETALS = new Set(["H", "D", "T", "He", "B", "C", "N", "O", "F", "Ne", "Si", "P", "S", "Cl", "Ar", "Ge", "As", "Se", "Br", "Kr", "Sb", "Te", "I", "Xe", "At", "Rn"]);
const colourOf = (label: string) => ELEMENT_COLOURS[label] ?? (isElementSymbol(label) && !NONMETALS.has(label) ? "#6E44B5" : undefined);
const coloured = (m: Molecule): Molecule => (!settings.colourAtoms ? m : { ...m, atoms: m.atoms.map((a) => { const c = a.colour ? undefined : colourOf(a.label); return c ? { ...a, colour: c } : a; }) });
function inPolygon([x, y]: P, poly: P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// What a frame (or lasso) takes: the atoms inside it, arrows and brackets with both ends inside, text whose middle is inside.
function within(m: Molecule, inside: (q: P) => boolean): { atoms: number[]; items: number[] } {
  return {
    atoms: m.atoms.flatMap((_, i) => (inside(atomPos(m, i)) ? [i] : [])),
    items: [...(m.arrows ?? []).filter((a) => inside(a.from) && inside(a.to)).map((a) => a.id),
      ...(m.shapes ?? []).filter((sh) => isBracket(sh) && inside(sh.from) && inside(sh.to)).map((sh) => sh.id),
      ...(m.captions ?? []).filter((c) => { const [x0, y0, x1, y1] = captionBox(c); return inside([(x0 + x1) / 2, (y0 + y1) / 2]); }).map((c) => c.id)],
  };
}
const deleteSelection = (m: Molecule) => deleteItems(selection.size ? E.removeAtoms(m, selection) : m, carried(m));
// The selection's box (bond lengths, y up): its atoms, arrows, text and brackets.
function selectionBox(m: Molecule): [number, number, number, number] | undefined {
  const pts: P[] = [...[...selection].filter((i) => m.atoms[i]).map((i) => atomPos(m, i)),
    ...(m.arrows ?? []).filter((a) => items.has(a.id)).flatMap((a) => [a.from, a.to] as P[]),
    ...(m.captions ?? []).filter((c) => items.has(c.id)).flatMap((c) => { const [x0, y0, x1, y1] = captionBox(c); return [[x0, y0], [x1, y1]] as P[]; }),
    ...(m.shapes ?? []).filter((sh) => items.has(sh.id)).flatMap((sh) => [sh.from, sh.to] as P[])];
  if (!pts.length) return undefined;
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
// The rotation handle: shown above a selection of two things or more, or of an arrow, a fixed size on screen.
const HANDLE_GAP = 26, HANDLE_HIT = 14; // screen px
type BondHandle = { atoms: [number, number]; molecule: Set<number>; centre: P; flip?: { side: Set<number>; axis: [number, number] } };
function rotationHandle(m: Molecule): { at: P; centre: P; bond?: BondHandle } | undefined {
  // Not for one atom or one piece of text alone: turning them changes nothing.
  if (tool.kind !== "select" || selection.size + items.size < 2) return undefined;
  const b = selectionBox(m);
  if (!b) return undefined;
  const k = view.zoom * L; // screen px per bond length
  const handle = { centre: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] as P, at: [(b[0] + b[2]) / 2, b[3] + HANDLE_GAP / k] as P };
  // One bond inside a structure: turning its two atoms would only bend it, so the handle turns the whole molecule (the
  // bond on a 15° grid), and a double-click flips the bond's smaller side over (a ring bond: the whole molecule; none for a bond to a lone end
  // atom).
  const flip = bondFlip(m);
  if (flip === undefined) return handle;
  const atoms = [...selection] as [number, number], molecule = new Set(E.getMolecules(m).find((f) => f.includes(atoms[0])) ?? atoms);
  const pts = [...molecule].map((i) => atomPos(m, i)), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const centre: P = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return { ...handle, bond: { atoms, molecule, centre, ...(flip ? { flip } : {}) } };
}
// Atoms turned by `degrees` (anticlockwise) about a centre.
function turnAtoms(m: Molecule, ids: Set<number>, centre: P, degrees: number): Molecule {
  const t = (degrees * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return { ...m, atoms: m.atoms.map((a, i) => {
    if (!ids.has(i)) return a;
    const dx = a.location[0] - centre[0], dy = a.location[1] - centre[1];
    return { ...a, location: [centre[0] + dx * c - dy * s, centre[1] + dx * s + dy * c, a.location[2] ?? 0] as [number, number, number] };
  }) };
}
// The side of the one selected bond to flip: undefined when the selection is not one bond in a larger structure (the
// handle turns it), null when there is nothing to flip.
function bondFlip(m: Molecule): { side: Set<number>; axis: [number, number] } | null | undefined {
  if (selection.size !== 2 || items.size) return undefined;
  const [a, b] = [...selection];
  if (!m.bonds.some((x) => x.atoms.includes(a) && x.atoms.includes(b))) return undefined;
  const sideOf = (i: number, not: number) => {
    const seen = new Set([i]), todo = [i];
    while (todo.length) for (const j of E.getNeighbours(m, todo.pop()!)) if (j !== not && !seen.has(j)) { seen.add(j); todo.push(j); }
    return seen;
  };
  const sa = sideOf(a, b), sb = sideOf(b, a);
  if (sa.size === 1 && sb.size === 1) return undefined; // a bond on its own: turned as before
  // A ring bond: its two sides are one, so the whole molecule flips over the bond (the bond stays where it is).
  if ([...sa].some((i) => sb.has(i))) return { side: new Set([...sa, b]), axis: [a, b] };
  // A bond to a lone end atom (C–F) has no substituent to flip. Of two sides the same size, the one with fewer bonds (a
  // chain, not a ring).
  if (sa.size === 1 || sb.size === 1) return null;
  const bonds = (s: Set<number>) => m.bonds.filter((x) => s.has(x.atoms[0]) && s.has(x.atoms[1])).length;
  return sa.size + bonds(sa) / 1e3 < sb.size + bonds(sb) / 1e3 ? { side: sa, axis: [b, a] } : { side: sb, axis: [a, b] };
}
// The bond's side mirrored in the bond, its wedges and hashes swapped: the side turned 180° about the bond, so each
// stereocentre keeps its configuration.
function flipBond(m: Molecule, side: Set<number>, axis: [number, number]): Molecule {
  const o = atomPos(m, axis[0]), t = atomPos(m, axis[1]), l = dist(o, t) || 1, u = [(t[0] - o[0]) / l, (t[1] - o[1]) / l];
  return {
    ...m,
    atoms: m.atoms.map((a, i) => {
      if (!side.has(i)) return a;
      const dx = a.location[0] - o[0], dy = a.location[1] - o[1], s = 2 * (dx * u[0] + dy * u[1]);
      return { ...a, location: [o[0] + s * u[0] - dx, o[1] + s * u[1] - dy, a.location[2] ?? 0] as [number, number, number] };
    }),
    bonds: m.bonds.map((x) => (side.has(x.atoms[0]) && side.has(x.atoms[1]) && (x.stereo === 1 || x.stereo === 6) ? { ...x, stereo: x.stereo === 1 ? 6 : 1 } : x)),
  };
}
// The selection turned by `degrees` (anticlockwise) about a centre: atoms, arrows (curved ones with their points), text
// and the brackets round its repeat units.
function rotateSelection(m: Molecule, centre: P, degrees: number): Molecule {
  const t = (degrees * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
  const turn = (q: readonly number[]): [number, number] => { const dx = q[0] - centre[0], dy = q[1] - centre[1]; return [centre[0] + dx * c - dy * sn, centre[1] + dx * sn + dy * c]; };
  return refitBrackets(m, {
    ...m,
    atoms: m.atoms.map((a, i) => (selection.has(i) ? { ...a, location: [...turn(a.location), a.location[2] ?? 0] as [number, number, number] } : a)),
    ...(m.arrows ? { arrows: m.arrows.map((a) => (!items.has(a.id) ? a : { ...a, from: turn(a.from), to: turn(a.to) })) } : {}),
    ...(m.captions ? { captions: m.captions.map((cp) => { if (!items.has(cp.id)) return cp; const [x, y] = turn([cp.x, cp.y]); return { ...cp, x, y }; }) } : {}),
  }, carried(m));
}
// Atoms turned in space about a centre (Ctrl and the rotation handle): by ay about the upright axis (left and right),
// then by ax about the level one (up and down), in radians. Their depth (z) is kept, and the molfile writes it, so the
// structure is 3D from then on (as VectorMol's 3D rotation). Brackets round them fit round them again.
function rotate3D(m: Molecule, given: Set<number>, centre: P, ax: number, ay: number): Molecule {
  // An η bond's point turns with its π system when all of that is turned (a box selection leaves the points out), so
  // the bond still meets the middle of the ring.
  const ids = new Set([...given, ...m.atoms.flatMap((a, i) => (a.centre && a.centre.atoms.every((j) => given.has(j)) ? [i] : []))]);
  const list = [...ids].filter((i) => m.atoms[i] && !m.atoms[i].centre);
  if (!list.length) return m;
  const zc = list.reduce((s, i) => s + (m.atoms[i].location[2] ?? 0), 0) / list.length;
  const [ca, sa, cb, sb] = [Math.cos(ay), Math.sin(ay), Math.cos(ax), Math.sin(ax)];
  const out = { ...m, atoms: m.atoms.map((a, i) => {
    if (!ids.has(i)) return a;
    const x = a.location[0] - centre[0], y = a.location[1] - centre[1], z = (a.location[2] ?? 0) - zc;
    const x1 = x * ca + z * sa, z1 = -x * sa + z * ca, y2 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
    return { ...a, location: [centre[0] + x1, centre[1] + y2, zc + z2] as [number, number, number] };
  }) };
  const whole = repeats(m).filter((r) => r.atoms.every((i) => ids.has(i))).map((r) => r.sh.id);
  return refitBrackets(m, out, new Set(whole));
}
// The selection flipped left to right about a vertical line through x (a double-click on the rotation handle): atoms,
// arrows and text (each piece of text keeps reading forwards; its middle moves). Wedges and hashes inside the selection
// swap, so the flip is a half turn about that line and each stereocentre keeps its configuration.
function mirrorSelection(m: Molecule, x: number): Molecule {
  const fx = (q: readonly number[]): [number, number] => [2 * x - q[0], q[1]];
  return refitBrackets(m, {
    ...m,
    atoms: m.atoms.map((a, i) => (selection.has(i) ? { ...a, location: [...fx(a.location), a.location[2] ?? 0] as [number, number, number] } : a)),
    bonds: m.bonds.map((b) => (selection.has(b.atoms[0]) && selection.has(b.atoms[1]) && (b.stereo === 1 || b.stereo === 6) ? { ...b, stereo: b.stereo === 1 ? 6 : 1 } : b)),
    ...(m.arrows ? { arrows: m.arrows.map((a) => (!items.has(a.id) ? a : { ...a, from: fx(a.from), to: fx(a.to) })) } : {}),
    ...(m.captions ? { captions: m.captions.map((cp) => { if (!items.has(cp.id)) return cp; const [x0, , x1] = captionBox(cp); return { ...cp, x: cp.x + 2 * x - (x0 + x1) }; }) } : {}),
  }, carried(m));
}
let handleClick = 0; // when the rotation handle was last pressed, for a double-click
// The end of a bond dragged from `from` towards p: an atom under p, or one bond length at a 15° step.
function bondEnd(m: Molecule, from: P, p: P, start?: number): P {
  const j = E.getAtomAt(m, p, 0.3);
  if (j !== undefined && j !== start) return atomPos(m, j);
  const a = Math.round(Math.atan2(p[1] - from[1], p[0] - from[0]) / SNAP) * SNAP;
  return [from[0] + Math.cos(a), from[1] + Math.sin(a)];
}

// ---- Drawing ----
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text; // text, never markup: file content is untrusted
  parent?.appendChild(e);
  return e;
}
const COLOUR = /^#[0-9a-f]{6}$/i;

function draw() {
  const m = preview ?? doc, r = svg.getBoundingClientRect();
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${r.width / view.zoom} ${r.height / view.zoom}`);
  svg.replaceChildren();
  const g = el("g", {}, svg);
  // Highlights set from outside (highlightAtom, highlightBond): pale discs and bands in their colours, under everything.
  for (const b of m.bonds) if (b.halo && COLOUR.test(b.halo)) { const [p, q] = b.atoms.map((i) => atomPos(m, i)); el("line", { x1: p[0] * L, y1: -p[1] * L, x2: q[0] * L, y2: -q[1] * L, stroke: b.halo, "stroke-opacity": 0.35, "stroke-width": L * 0.3, "stroke-linecap": "round" }, g); }
  for (const a of m.atoms) if (a.halo && COLOUR.test(a.halo)) el("circle", { cx: a.location[0] * L, cy: -a.location[1] * L, r: L * 0.3, fill: a.halo, "fill-opacity": 0.35 }, g);
  // Selection and hover marks go under the ink.
  for (const i of selection) if (m.atoms[i]) el("circle", { class: "sel", cx: m.atoms[i].location[0] * L, cy: -m.atoms[i].location[1] * L, r: L * 0.28 }, g);
  if (!preview && target && m.atoms[target.atom]) el("circle", { class: "target", cx: m.atoms[target.atom].location[0] * L, cy: -m.atoms[target.atom].location[1] * L, r: L * 0.32, "stroke-width": 2 }, g);
  if (!preview && hover.atom !== undefined && m.atoms[hover.atom]) el("circle", { class: "hover", cx: m.atoms[hover.atom].location[0] * L, cy: -m.atoms[hover.atom].location[1] * L, r: L * 0.3, "stroke-width": 2 }, g);
  if (!preview && hover.bond !== undefined && m.bonds[hover.bond]) {
    const [a, b] = m.bonds[hover.bond].atoms.map((i) => atomPos(m, i));
    el("line", { class: "hover", x1: a[0] * L, y1: -a[1] * L, x2: b[0] * L, y2: -b[1] * L, "stroke-width": L * 0.35, "stroke-linecap": "round" }, g);
  }
  if (marks.bond !== undefined && m.bonds[marks.bond]) {
    const [a, b] = m.bonds[marks.bond].atoms.map((i) => atomPos(m, i));
    el("line", { class: "hover", x1: a[0] * L, y1: -a[1] * L, x2: b[0] * L, y2: -b[1] * L, "stroke-width": L * 0.4, "stroke-linecap": "round" }, g);
  }
  // The joining guide: follows the pointer after the first mark, then links both marked atoms.
  if (!preview && marks.join.length && (marks.join.length === 2 || !marks.leave.length)) {
    const a = atomPos(m, marks.join[0]);
    const end = marks.join[1] ?? (hover.atom !== marks.join[0] ? hover.atom : undefined);
    const b = end === undefined ? pointer : atomPos(m, end);
    el("line", { class: "join-line", x1: a[0] * L, y1: -a[1] * L, x2: b[0] * L, y2: -b[1] * L, "vector-effect": "non-scaling-stroke" }, g);
  }
  // Selected and hovered arrows and text: a band along the arrow, a box round the text.
  const mark = (id: number, cls: string) => {
    const a = m.arrows?.find((x) => x.id === id), c = m.captions?.find((x) => x.id === id), sh = m.shapes?.find((x) => x.id === id);
    if (sh) { const [x0, x1] = [Math.min(sh.from[0], sh.to[0]), Math.max(sh.from[0], sh.to[0])], [y0, y1] = [Math.min(sh.from[1], sh.to[1]), Math.max(sh.from[1], sh.to[1])]; el("rect", { class: cls, x: (x0 - 0.1) * L, y: -(y1 + 0.1) * L, width: (x1 - x0 + 0.7) * L, height: (y1 - y0 + 0.2) * L, rx: 3, "stroke-width": 2 }, g); }
    if (a) el("line", { class: cls, x1: a.from[0] * L, y1: -a.from[1] * L, x2: a.to[0] * L, y2: -a.to[1] * L, "stroke-width": L * 0.4, "stroke-linecap": "round" }, g);
    if (c) { const [x0, y0, x1, y1] = captionBox(c); el("rect", { class: cls, x: x0 * L, y: -y1 * L, width: (x1 - x0) * L, height: (y1 - y0) * L, rx: 3, "stroke-width": 2 }, g); }
  };
  for (const id of items) mark(id, "selitem");
  const activeArrow = tool.kind === "arrow" ? reactionArrows(m).find((a) => items.has(a.id)) ?? reactionArrows(m).at(-1) : undefined;
  if (activeArrow && !items.has(activeArrow.id)) mark(activeArrow.id, "selitem");
  // What the lab journal will not take, marked while drawing: several reaction arrows red, objects MOL/RXN cannot hold
  // (text other than a plus sign, other arrows) with an orange dashed outline.
  const rx = reactionArrows(m);
  if (rx.length > 1) for (const a of rx) el("line", { class: "conflict", x1: a.from[0] * L, y1: -a.from[1] * L, x2: a.to[0] * L, y2: -a.to[1] * L, "stroke-width": L * 0.55, "stroke-linecap": "round" }, g);
  const drop = unstorable(m);
  for (const c of drop.texts) { const [x0, y0, x1, y1] = captionBox(c); el("rect", { class: "unstorable", x: x0 * L, y: -y1 * L, width: (x1 - x0) * L, height: (y1 - y0) * L, rx: 3, "stroke-width": 1.2 / view.zoom }, g); }
  for (const a of drop.arrows) el("line", { class: "unstorable", x1: a.from[0] * L, y1: -a.from[1] * L, x2: a.to[0] * L, y2: -a.to[1] * L, "stroke-width": L * 0.45, "stroke-linecap": "round" }, g);
  // The ends of the selected arrows and of the arrow under the pointer: small circles to grab.
  if (!preview && (tool.kind === "select" || tool.kind === "arrow")) {
    const show = new Set([...items, ...(activeArrow ? [activeArrow.id] : []), ...(hover.item !== undefined ? [hover.item] : [])]), u = 1 / view.zoom;
    for (const a of m.arrows ?? []) if (show.has(a.id)) for (const q of [a.from, a.to]) el("circle", { class: "grip", cx: q[0] * L, cy: -q[1] * L, r: 4.5 * u, "stroke-width": 1.5 * u }, g);
  }
  if (!preview && hover.item !== undefined && !items.has(hover.item)) mark(hover.item, "hoveritem");
  const att = m.atoms.findIndex((a) => (a as AttAtom).att);
  if (att >= 0) el("circle", { class: "hotspot", cx: m.atoms[att].location[0] * L, cy: -m.atoms[att].location[1] * L, r: L * 0.36 }, g);
  for (const [list, cls] of [[marks.join, "markjoin"], [marks.leave, "markleave"]] as const)
    for (const i of list) if (m.atoms[i]) el("circle", { class: cls, cx: m.atoms[i].location[0] * L, cy: -m.atoms[i].location[1] * L, r: L * 0.36 }, g);
  for (const i of unreadable(m)) el("circle", { class: "unreadable", cx: m.atoms[i].location[0] * L, cy: -m.atoms[i].location[1] * L, r: L * 0.42 }, g);
  paint(coloured(m), g);
  ghost(g);
  const handle = !press?.moving ? rotationHandle(m) : undefined;
  if (handle) {
    // A circular arrow at a fixed screen size, joined to the selection by a short line.
    const [hx, hy] = [handle.at[0] * L, -handle.at[1] * L], u = 1 / view.zoom, r = 7 * u;
    el("line", { class: "rotline", x1: hx, y1: hy + r, x2: hx, y2: hy + (HANDLE_GAP - 6) * u, "stroke-width": u }, g);
    el("circle", { class: "rotdisc", cx: hx, cy: hy, r: 11 * u, "stroke-width": u }, g);
    el("path", { class: "rotarrow", d: `M ${hx + r} ${hy} A ${r} ${r} 0 1 1 ${hx} ${hy - r}`, "stroke-width": 1.6 * u }, g);
    el("path", { class: "rothead", d: `M ${hx} ${hy - r - 3 * u} L ${hx + 3.5 * u} ${hy - r} L ${hx} ${hy - r + 3 * u} Z` }, g);
  }
  if (lasso && lasso.length > 1) el("path", { class: "band", d: "M" + lasso.map(([x, y]) => `${(x * L).toFixed(1)} ${(-y * L).toFixed(1)}`).join("L") + "Z" }, g);
  if (band) {
    const [a, b] = band;
    // The Bracket tool: the brackets as they will snap, the atoms they take (marked as selected) and the bonds they cut.
    const snap = tool.kind === "bracket" ? snapBrackets(m, band) : undefined;
    if (snap) {
      for (const i of snap.atoms) el("circle", { class: "sel", cx: m.atoms[i].location[0] * L, cy: -m.atoms[i].location[1] * L, r: L * 0.28 }, g);
      for (const k of enclosed(m, { ...snap.sh, id: 0 }).crossing) { const [p, q] = m.bonds[k].atoms.map((i) => atomPos(m, i)); el("line", { class: "hover", x1: p[0] * L, y1: -p[1] * L, x2: q[0] * L, y2: -q[1] * L, "stroke-width": L * 0.3, "stroke-linecap": "round" }, g); }
      paint({ atoms: [], bonds: [], shapes: [{ ...snap.sh, id: 0 }] }, g);
    } else if (tool.kind === "erase") {
      // The Erase tool's box: what goes on release marked in red.
      const r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      for (const i of within(m, (q) => inBox(q, r)).atoms) el("circle", { class: "markleave", cx: m.atoms[i].location[0] * L, cy: -m.atoms[i].location[1] * L, r: L * 0.22 }, g);
      el("rect", { class: "band erase", x: r[0] * L, y: -r[3] * L, width: (r[2] - r[0]) * L, height: (r[3] - r[1]) * L }, g);
    } else el("rect", { class: "band", x: Math.min(a[0], b[0]) * L, y: -Math.max(a[1], b[1]) * L, width: Math.abs(a[0] - b[0]) * L, height: Math.abs(a[1] - b[1]) * L }, g);
  }
  // Atom numbers (setDisplayAtomNumbers): each atom's number in the molfile, from 1, small and grey at its upper right.
  if (showNumbers) for (let part = 0; part < partCount(m); part++) fileAtoms(m, part).forEach((i, k) => el("text", { class: "atomno", x: m.atoms[i].location[0] * L + 5, y: -m.atoms[i].location[1] * L - 5, "font-size": 9 }, g, String(k + 1)));
}
// A drawing's ink into g: strokes (bonds, wedges, arrows), atom labels with their sub- and superscripts, and text.
function stroke(x: Stroke, g: Element) {
  const ink = x.colour && COLOUR.test(x.colour) ? x.colour : "currentColor";
  el("path", { d: x.d, ...(x.fill ? { fill: ink, stroke: x.width ? ink : "none", "stroke-width": x.width } : { fill: "none", stroke: ink, "stroke-width": x.width, "stroke-linecap": "round", "stroke-linejoin": "round" }), ...(x.opacity !== undefined ? { opacity: x.opacity } : {}), ...(x.dash ? { "stroke-dasharray": x.dash, "stroke-linecap": "butt" } : {}) }, g);
}
function label(t: TextItem, g: Element) {
  const node = el("text", { x: t.x.toFixed(2), y: t.y.toFixed(2), "font-family": STYLE.font, "font-size": t.size, fill: t.colour && COLOUR.test(t.colour) ? t.colour : "currentColor", ...(t.opacity !== undefined ? { opacity: t.opacity } : {}) }, g);
  // Subscripts drop by a third of the size, superscripts rise by two fifths; each run moves back after itself.
  let shift = 0;
  for (const r of t.runs) {
    const want = r.shift === "sub" ? t.size * 0.3 : r.shift === "super" ? -t.size * 0.4 : 0;
    el("tspan", { dy: (want - shift).toFixed(2), ...(r.shift ? { "font-size": (t.size * 0.72).toFixed(2) } : {}) }, node, r.text);
    shift = want;
  }
}
function paint(m: Molecule, g: Element): Drawing {
  const d = drawMolecule(m, settings.depth ? { ...STYLE, depth: true } : STYLE, measure);
  for (const x of d.strokes) stroke(x, g);
  for (const t of d.texts) label(t, g);
  // Each arrow one path where it is all filled (a reaction arrow: shaft and head), else stroke by stroke.
  for (const a of m.arrows ?? []) {
    const parts = drawArrow(a, STYLE, L);
    if (parts.every((x) => x.fill)) stroke({ ...parts[0], d: parts.map((x) => x.d).join("") }, g);
    else for (const x of parts) stroke(x, g);
  }
  for (const c of m.captions ?? []) {
    el("text", { x: c.x * L, y: -c.y * L, "font-family": STYLE.font, "font-size": (c.size ?? 10) * 4 / 3, "text-anchor": c.align === "centre" ? "middle" : c.align === "right" ? "end" : "start", fill: "currentColor" }, g, c.text);
  }
  // The arc across an allyl bonded η3 (or a pentadienyl η5), as chemists draw it (allylArc).
  for (const [i, a] of m.atoms.entries()) {
    const path = a.centre && !a.centre.variable ? oddChain(m, a.centre.atoms) : undefined;
    if (!path) continue;
    const arc = allylArc(m, path, metalAt(m, i)), px = (q: [number, number]) => `${(q[0] * L).toFixed(2)} ${(-q[1] * L).toFixed(2)}`;
    el("path", { d: `M${px(arc.from)}Q${px(arc.control)} ${px(arc.to)}`, fill: "none", stroke: "currentColor", "stroke-width": STYLE.line, "stroke-linecap": "round" }, g);
  }
  // Brackets (repeat units, or brackets from a ChemDraw file) with their label, n or the repeat count, at the lower right.
  for (const sh of m.shapes ?? []) {
    if (!isBracket(sh)) continue;
    const ink = sh.colour && COLOUR.test(sh.colour) ? sh.colour : "currentColor";
    el("path", { d: bracketPaths(sh, L).map((path) => "M" + path.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")).join(""), fill: "none", stroke: ink, "stroke-width": STYLE.line, "stroke-linejoin": "miter" }, g);
    const label = sh.polymer ? repeatLabel(sh.polymer) : "";
    if (label) { const [x, y] = bracketLabelAt(sh, L, m); el("text", { x: x.toFixed(2), y: y.toFixed(2), "font-family": "Arial, Helvetica, sans-serif", "font-size": STYLE.size * 0.85, "font-style": /^\d/.test(label) ? "normal" : "italic", fill: ink }, g, label); }
  }
  return d;
}
// ---- Template preview (settings.templatePreview) ----
// Over an atom or bond with a template or ring chosen, or with a template dragged from the panel, what a click (or the
// drop) would add, in light grey: drawn from the very change the click makes (E.attachTemplate, E.insertRing), of which
// only the new bonds and atoms are shown. A dragged template shows over empty space too, where it would land.
let dragged: Molecule | undefined; // the template being dragged from the panel
function placed(at: { atom?: number; bond?: number; point?: P }): Molecule | undefined {
  const t = dragged ?? (tool.kind === "template" ? tool.mol : undefined);
  if (t) return at.point && !dragged ? undefined : inPlane(doc, at, (d) => E.attachTemplate(d, t, at));
  if (tool.kind === "ring" && !at.point) { const r = tool; return inPlane(doc, at, (d) => E.insertRing(d, r.n, r.aromatic, at)); }
  return undefined;
}
function ghost(g: Element) {
  if (!settings.templatePreview || preview || press || readOnly) return;
  const at = hover.atom !== undefined ? { atom: hover.atom } : hover.bond !== undefined ? { bond: hover.bond } : dragged ? { point: pointer } : undefined;
  let after: Molecule | undefined;
  try { after = at && placed(at); } catch { return; }
  if (!after || after === doc) return;
  // The new bonds, with their atoms; atoms that were there already keep their place, and their labels are not drawn again.
  const newBonds = after.bonds.slice(doc.bonds.length), keep = new Map<number, number>(), atoms: Molecule["atoms"] = [];
  const take = (i: number) => { if (!keep.has(i)) { keep.set(i, atoms.length); atoms.push(after!.atoms[i]); } return keep.get(i)!; };
  for (let i = doc.atoms.length; i < after.atoms.length; i++) take(i);
  const bonds = newBonds.map((b) => ({ ...b, atoms: [take(b.atoms[0]), take(b.atoms[1])] as [number, number] }));
  if (!bonds.length && atoms.length === 0) return;
  const old = [...keep].filter(([i]) => i < doc.atoms.length).map(([, k]) => k);
  const d = drawMolecule({ atoms, bonds }, STYLE, measure), boxes = old.flatMap((k) => (d.label[k] ? [d.label[k]!] : []));
  const layer = el("g", { class: "ghost" }, g);
  for (const x of d.strokes) stroke(x, layer);
  for (const t of d.texts) if (!boxes.some((b) => t.x >= b[0] - 2 && t.x <= b[2] + 2 && t.y >= b[1] - 2 && t.y <= b[3] + 4)) label(t, layer);
}
// The chosen template small beside the pointer, while the pointer is over the drawing.
const cursorTemplate = document.body.appendChild(Object.assign(document.createElement("div"), { className: "cursortpl", hidden: true }));
let cursorTemplateOf: Molecule | undefined;
function showCursorTemplate(e?: MouseEvent) {
  const mol = settings.templatePreview && tool.kind === "template" && !readOnly ? tool.mol : undefined;
  if (!mol || !e) { cursorTemplate.hidden = true; return; }
  if (cursorTemplateOf !== mol) {
    cursorTemplateOf = mol;
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("aria-hidden", "true");
    const [x0, y0, x1, y1] = paint(mol, s).box, pad = 4;
    s.setAttribute("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
    cursorTemplate.replaceChildren(s);
  }
  cursorTemplate.style.left = `${e.clientX + 14}px`;
  cursorTemplate.style.top = `${e.clientY + 14}px`;
  cursorTemplate.hidden = false;
}
svg.addEventListener("pointerleave", () => { cursorTemplate.hidden = true; });

// Zoom by f about the middle of the view.
function zoomBy(f: number) {
  const r = svg.getBoundingClientRect(), zoom = Math.max(0.2, Math.min(8, view.zoom * f)), cx = view.x + r.width / view.zoom / 2, cy = view.y + r.height / view.zoom / 2;
  view = { zoom, x: cx - r.width / zoom / 2, y: cy - r.height / zoom / 2 };
  draw();
}
// Zoom and scroll so the whole drawing shows, at no more than 150% (or max).
function fit(max = 1.5) {
  const r = svg.getBoundingClientRect(), b = E.getDrawingBox(doc) ?? E.getAtomBox(doc);
  if (!b || !r.width) { view = { x: -r.width / 3, y: -r.height / 3, zoom: 1.5 }; draw(); return; }
  const [x0, y0, x1, y1] = [b[0] * L, -b[3] * L, b[2] * L, -b[1] * L], pad = 40;
  const zoom = Math.min(max, (r.width - 2 * pad) / (x1 - x0 || 1), (r.height - 2 * pad) / (y1 - y0 || 1));
  view = { zoom, x: (x0 + x1) / 2 - r.width / zoom / 2, y: (y0 + y1) / 2 - r.height / zoom / 2 };
  draw();
}

// ---- Pointer ----
let lastClick: { atom?: number; time: number; changed: boolean; at?: P } | undefined;
let press: { p: P; screen: P; atom?: number; bond?: number; moved: boolean; pan?: boolean; moving?: boolean;
  rotate?: { centre: P; start: number; reach: number; mode?: "turn" | "3d"; bond?: BondHandle; atoms?: Set<number> }; grip?: { id: number; which: "from" | "to" }; was?: boolean; base?: { atoms: Set<number>; items: Set<number> }; end?: P } | undefined;

// A hint beside the pointer (empty text: none), as a tooltip but at once and changing with what is under the pointer.
const tip = document.body.appendChild(Object.assign(document.createElement("div"), { className: "tip", hidden: true }));
function showTip(text: string, e?: PointerEvent) {
  tip.hidden = !text;
  if (!text) return;
  if (tip.textContent !== text) tip.textContent = text;
  if (e) { tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${e.clientY + 18}px`; }
}
svg.addEventListener("pointerleave", () => showTip(""));
svg.addEventListener("pointerdown", (e) => {
  showTip("");
  pendingByproduct = false;
  svg.focus();
  target = undefined;
  svg.setPointerCapture(e.pointerId);
  const p = toDoc(e), atom = E.getAtomAt(doc, p, 0.3), bond = atom === undefined ? E.getBondAt(doc, p, 0.2) : undefined;
  // In the viewer (readonly) a drag only moves the view.
  press = { p, screen: [e.clientX, e.clientY], atom, bond, moved: false, pan: readOnly || e.button === 1 || e.button === 2 };
  // An arrow's start or end, grabbed with the Select or the Arrow tool: dragging it lengthens and turns the arrow.
  const grip = !press.pan && (tool.kind === "select" || tool.kind === "arrow") ? gripAt(doc, p) : undefined;
  if (!grip && tool.kind !== "select" && tool.kind !== "hapto" && !press.pan && (selection.size || items.size)) { selection.clear(); items.clear(); }
  if (grip) {
    press.grip = grip;
    if (tool.kind === "select") { items = new Set([grip.id]); selection = new Set(); }
    draw();
    return;
  }
  if (tool.kind === "select" && !press.pan) {
    // The rotation handle comes first: it sits above the selection.
    const handle = rotationHandle(doc);
    if (handle && dist(p, handle.at) * view.zoom * L <= HANDLE_HIT) {
      // A double-click flips the selection left to right, or, for one bond in a molecule, the bond's smaller side over
      // the bond. It stays selected, so another double-click flips it back.
      const now = performance.now(), bond = handle.bond;
      if (now - handleClick < 450) {
        handleClick = 0;
        press = undefined;
        if (!bond) return commit(respaced(mirrorSelection(doc, handle.centre[0])), true);
        if (bond.flip) return commit(respaced(flipBond(doc, bond.flip.side, bond.flip.axis)), true);
        return say(T("A bond to an end atom has no side to flip.", "Eine Bindung zu einem Endatom hat keine Seite zum Umklappen."));
      }
      handleClick = now;
      // One bond in a molecule turns the whole molecule about its middle.
      const centre = bond?.centre ?? handle.centre;
      // Ctrl (or Cmd) turns it in space instead, as VectorMol's 3D rotation.
      press.rotate = { centre, start: Math.atan2(p[1] - centre[1], p[0] - centre[0]), reach: dist(p, centre), ...(bond ? { bond } : {}), ...(e.ctrlKey || e.metaKey ? { mode: "3d" as const } : {}) };
      return;
    }
    // Select in 3D (its menu): a drag turns in space, Shift+drag moves; what turns or moves is the selection when the
    // press is on it or on empty space, else the molecule pressed, or everything when nothing is selected. Ctrl+drag
    // still draws a frame (or lasso) to select.
    if (space && !(e.ctrlKey || e.metaKey)) {
      const hitAtoms = atom !== undefined ? [atom] : bond !== undefined ? [...doc.bonds[bond].atoms] : [];
      const onSelection = hitAtoms.length > 0 && hitAtoms.every((i) => selection.has(i));
      const target = hitAtoms.length && !onSelection ? new Set(E.getMolecules(doc).find((f) => f.includes(hitAtoms[0])) ?? hitAtoms)
        : selection.size ? new Set(selection) : new Set(doc.atoms.map((_, i) => i));
      if (target.size) {
        if (e.shiftKey) {
          selection = target; items = new Set();
          press.moving = true; press.was = true;
        } else {
          const pts = [...target].filter((i) => !doc.atoms[i].centre).map((i) => atomPos(doc, i));
          const box = pts.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity]);
          const centre: P = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
          press.rotate = { centre, start: 0, reach: 0, mode: "3d", atoms: target };
          svg.style.cursor = "grabbing";
        }
        draw();
        return;
      }
    }
    // What is pressed: an atom, a bond (its two atoms), or an arrow or text. Ctrl takes the whole molecule. A press on
    // something already selected keeps the selection, so it can be dragged; Shift adds to it (a Shift+click on
    // something selected takes it out, on release).
    const whole = e.ctrlKey || e.metaKey;
    const hit = atom !== undefined ? [atom] : bond !== undefined ? [...doc.bonds[bond].atoms] : [];
    const atoms = whole && hit.length ? E.getMolecules(doc).find((f) => f.includes(hit[0])) ?? hit : hit;
    const item = !hit.length ? itemAt(doc, p) : undefined;
    press.was = (hit.length > 0 && hit.every((i) => selection.has(i))) || (item !== undefined && items.has(item));
    if (atoms.length && !(press.was && !whole)) {
      selection = new Set(e.shiftKey ? [...selection, ...atoms] : atoms);
      if (!e.shiftKey) items = new Set();
    }
    if (item !== undefined && !items.has(item)) {
      items = new Set(e.shiftKey ? [...items, item] : [item]);
      if (!e.shiftKey) selection = new Set();
    }
    press.moving = atoms.length > 0 || item !== undefined;
    // A frame drawn with Shift adds to the selection.
    if (!press.moving) press.base = e.shiftKey ? { atoms: new Set(selection), items: new Set(items) } : { atoms: new Set(), items: new Set() };
    draw();
  }
});
svg.addEventListener("contextmenu", (e) => e.preventDefault());
svg.addEventListener("pointermove", (e) => {
  const p = toDoc(e);
  pointer = p;
  showCursorTemplate(e);
  if (!press) {
    const atom = E.getAtomAt(doc, p, 0.3), bond = atom === undefined ? E.getBondAt(doc, p, 0.2) : undefined, item = atom === undefined && bond === undefined ? itemAt(doc, p) : undefined;
    // The end of the bond just drawn keeps the typing (and its mark) while the pointer is over nothing or over it; over
    // another atom or a bond the mark lets go and follows the pointer.
    if (target && (bond !== undefined || (atom !== undefined && atom !== target.atom && atom !== target.under))) { target = undefined; hover = { atom, bond, item }; draw(); }
    if (atom !== hover.atom || bond !== hover.bond || item !== hover.item) { hover = { atom, bond, item }; draw(); }
    const guide = svg.querySelector(".join-line");
    if (guide && marks.join.length === 1) {
      const q = atom !== undefined && atom !== marks.join[0] ? atomPos(doc, atom) : p;
      guide.setAttribute("x2", String(q[0] * L)); guide.setAttribute("y2", String(-q[1] * L));
    }
    const handle = rotationHandle(doc);
    const onGrip = (tool.kind === "select" || tool.kind === "arrow") && gripAt(doc, p), onHandle = !!handle && dist(p, handle.at) * view.zoom * L <= HANDLE_HIT;
    svg.style.cursor = onGrip ? "move" : onHandle ? "grab" : "";
    // Over the turn handle, what it does with this selection (so Ctrl, the 3D turn, is found).
    showTip(onHandle && !onGrip ? (handle!.bond
      ? T("Drag: turn the molecule in 15° steps · Ctrl+drag: turn it in 3D · Double-click: flip the bond's smaller side over", "Ziehen: Molekül in 15°-Schritten drehen · Strg+Ziehen: im Raum (3D) drehen · Doppelklick: kleinere Seite der Bindung umklappen")
      : T("Drag: turn (Shift: 15° steps) · Ctrl+drag: turn in 3D · Double-click: flip left to right", "Ziehen: drehen (Umschalt: 15°-Schritte) · Strg+Ziehen: im Raum (3D) drehen · Doppelklick: links-rechts spiegeln")) : "", e);
    return;
  }
  if (!press.moved && Math.hypot(e.clientX - press.screen[0], e.clientY - press.screen[1]) < 4) return;
  press.moved = true;
  if (press.pan) {
    view.x -= e.movementX / view.zoom; view.y -= e.movementY / view.zoom; draw();
    return;
  }
  if (press.grip) {
    // The end goes where the pointer is, at a 15° step from the other end (Shift: freely), at least half a bond long.
    const g = press.grip, a = doc.arrows?.find((x) => x.id === g.id);
    if (a) {
      const o = g.which === "from" ? a.to : a.from;
      let ang = Math.atan2(p[1] - o[1], p[0] - o[0]);
      if (!e.shiftKey) ang = Math.round(ang / SNAP) * SNAP;
      const l = Math.max(0.5, dist(p, o)), q: [number, number] = [o[0] + l * Math.cos(ang), o[1] + l * Math.sin(ang)];
      preview = E.changeArrow(doc, g.id, { [g.which]: q });
      draw();
    }
    return;
  }
  const from: P = press.atom !== undefined ? atomPos(doc, press.atom) : press.p;
  switch (tool.kind) {
    case "bond": {
      // From an atom of a structure turned in space, in the plane there (core/plane.ts); press.end stays on the screen.
      const spec = tool.spec, start = press.atom, pr = press;
      if (start === undefined) { pr.end = bondEnd(doc, from, p, start); preview = E.drawBond(doc, pr.p, pr.end, spec); break; }
      preview = inPlane(doc, { atom: start }, (d, map, f) => { const end = bondEnd(d, atomPos(d, start), map(p), start); pr.end = f ? frameToScreen(f, end) : end; return E.drawBond(d, start, end, spec); });
      break;
    }
    case "chain": { const start = press.atom; preview = start === undefined ? E.drawChain(doc, press.p, p).mol : inPlane(doc, { atom: start }, (d, map) => E.drawChain(d, start, map(p)).mol); break; }
    case "bracket": band = [press.p, p]; break; // the brackets' box, drawn as they will be
    case "hapto": preview = haptoFrom(doc, press.p, p)?.mol; break; // the η bond as it will be
    case "ring": {
      const t = tool, start = press.atom;
      preview = inPlane(doc, start !== undefined ? { atom: start } : { point: press.p }, (d, map) => { const a = start !== undefined ? atomPos(d, start) : from; return E.insertRing(d, t.n, t.aromatic, { ...(start !== undefined ? { atom: start } : {}), along: [a, bondEnd(d, a, map(p), start)] }); });
      break;
    }
    case "arrow": {
      if (tool.marking) return; // marking mode: a drag draws no second arrow
      const a = Math.round(Math.atan2(p[1] - press.p[1], p[0] - press.p[0]) / SNAP) * SNAP, l = Math.max(1, dist(p, press.p));
      preview = E.insertArrow(doc, { kind: "reaction", from: press.p, to: [press.p[0] + l * Math.cos(a), press.p[1] + l * Math.sin(a)] })[0];
      break;
    }
    case "select":
      if (press.rotate) {
        // Free rotation; Shift snaps to 15° steps.
        const r = press.rotate, a = Math.atan2(p[1] - r.centre[1], p[0] - r.centre[0]) - r.start;
        let deg = (a * 180) / Math.PI;
        deg = ((deg + 540) % 360) - 180;
        if (r.mode === "3d") {
          // Left and right turn about the upright axis, up and down about the level one: half a turn per two bond
          // lengths of drag (Shift: 15° steps).
          const step = (v: number) => (e.shiftKey ? Math.round(v / SNAP) * SNAP : v);
          const ay = step(((p[0] - press.p[0]) * Math.PI) / 2), ax = step((-(p[1] - press.p[1]) * Math.PI) / 2);
          preview = rotate3D(doc, r.bond ? r.bond.molecule : r.atoms ?? selection, r.centre, ax, ay);
          say(T(`3D: ${Math.round((ay * 180) / Math.PI)}° across, ${Math.round((ax * 180) / Math.PI)}° up`, `3D: ${Math.round((ay * 180) / Math.PI)}° quer, ${Math.round((ax * 180) / Math.PI)}° hoch`));
        } else if (r.bond) {
          // One bond: the whole molecule turns so the bond lies on a 15° grid, the first move snapping it onto the grid.
          const [q0, q1] = r.bond.atoms.map((i) => atomPos(doc, i)), was = (Math.atan2(q1[1] - q0[1], q1[0] - q0[0]) * 180) / Math.PI;
          const now = Math.round((was + deg) / 15) * 15;
          preview = turnAtoms(doc, r.bond.molecule, r.centre, now - was);
          say(`${((Math.round(now) % 180) + 180) % 180}°`);
        } else {
          if (e.shiftKey) deg = Math.round(deg / 15) * 15;
          preview = rotateSelection(doc, r.centre, deg);
          say(`${Math.round(deg)}°`);
        }
        svg.style.cursor = "grabbing";
      } else if (press.moving) preview = moveSelection(doc, [p[0] - press.p[0], p[1] - press.p[1]]);
      else {
        // The selection frame (or lasso, in the settings): atoms inside it, arrows with both ends inside, text whose
        // middle is inside.
        let inside: (q: P) => boolean;
        if (settings.lasso) {
          lasso ??= [press.p];
          if (dist(lasso[lasso.length - 1], p) * view.zoom * L > 3) lasso.push(p);
          const poly = lasso;
          inside = (q) => poly.length > 2 && inPolygon(q, poly);
        } else {
          band = [press.p, p];
          const box = [Math.min(press.p[0], p[0]), Math.min(press.p[1], p[1]), Math.max(press.p[0], p[0]), Math.max(press.p[1], p[1])];
          inside = (q) => inBox(q, box);
        }
        const base = press.base ?? { atoms: new Set<number>(), items: new Set<number>() }, got = within(doc, inside);
        selection = new Set([...base.atoms, ...got.atoms]);
        items = new Set([...base.items, ...got.items]);
      }
      break;
    case "group":
    case "ungroup": {
      // The Group (Ungroup) tool: a lasso round the atoms of the group (or a ligand's backbone); released, they are grouped.
      lasso ??= [press.p];
      if (dist(lasso[lasso.length - 1], p) * view.zoom * L > 3) lasso.push(p);
      const poly = lasso;
      selection = new Set(within(doc, (q) => poly.length > 2 && inPolygon(q, poly)).atoms);
      items = new Set();
      break;
    }
    case "erase": band = [press.p, p]; break; // the Erase tool's box: all in it goes on release
    default: return;
  }
  draw();
});
svg.addEventListener("pointerup", (e) => {
  const pr = press, box = band;
  press = undefined;
  band = undefined;
  lasso = undefined;
  if (!pr || pr.pan) return;
  if (pr.grip) { if (preview) commit(preview, true); else draw(); return; }
  // Select in 3D is for one turn or move: then the box (or lasso) again.
  const leaveSpace = () => { if (space) { space = false; selectIcon(); } };
  if (pr.rotate?.atoms && preview) { svg.style.cursor = ""; say(""); commit(respaced(preview), true); leaveSpace(); return; }
  if (pr.rotate?.atoms && !preview) {
    // Select in 3D, a click without a drag: selects what was clicked (an atom or bond; Shift adds), or clears.
    svg.style.cursor = "";
    const p = toDoc(e), atom = E.getAtomAt(doc, p, 0.3), bond = atom === undefined ? E.getBondAt(doc, p, 0.2) : undefined;
    const hit = atom !== undefined ? [atom] : bond !== undefined ? [...doc.bonds[bond].atoms] : [];
    selection = new Set(e.shiftKey ? [...selection, ...hit] : hit);
    if (!e.shiftKey) items = new Set();
    draw();
    return;
  }
  if (pr.rotate) { svg.style.cursor = ""; say(""); if (preview) commit(respaced(preview), true); else draw(); return; }
  // The Group tool: the atoms in the lasso grouped (a superatom, or a chelating ligand); a click alone does nothing.
  if (tool.kind === "group") {
    if (!pr.moved) return draw();
    if ([...selection].filter((i) => doc.atoms[i]).length < 2) { selection.clear(); say(T("Draw the lasso round at least two atoms.", "Das Lasso um mindestens zwei Atome ziehen.")); return draw(); }
    draw();
    return groupSelection();
  }
  // The Ungroup tool: a click on a group, chelating ligand or bracket (highlighted under the pointer), or a lasso round
  // them, ungroups it.
  if (tool.kind === "ungroup") {
    if (pr.moved && !selection.size) return draw();
    draw();
    return ungroup();
  }
  // The η tool: a bond from the metal to the middle of the π system it was dragged to (or clicked with the atoms selected).
  if (tool.kind === "hapto") {
    const r = haptoFrom(doc, pr.p, toDoc(e));
    if (!r) { say(T("η bond: drag from the metal into a ring, onto the middle atom of an allyl group or onto a double bond; or select the ligand's atoms and click the metal.", "η-Bindung: vom Metall in einen Ring, auf das mittlere Atom einer Allylgruppe oder auf eine Doppelbindung ziehen; oder die Atome des Liganden auswählen und das Metall anklicken.")); return draw(); }
    selection.clear();
    commit(r.mol);
    say("");
    // One η bond, then Single Bond again (the bond button shows it).
    setTool({ kind: "bond", spec: { type: 1 } });
    if (r.fresh !== undefined) labelBox(r.fresh);
    return;
  }
  // The Bracket tool's box: brackets round the atoms in it, then their label (n, or a number).
  if (pr.moved && tool.kind === "bracket" && box) {
    const snap = snapBrackets(doc, box);
    if (!snap) { say(T("Draw the brackets round the atoms of the repeat unit.", "Die Klammern um die Atome der Wiederholungseinheit ziehen.")); return draw(); }
    return addBrackets(snap.sh);
  }
  // The Erase tool's box: every atom in it goes with its bonds, and the arrows, brackets and text in it, as a frame selects them.
  if (pr.moved && tool.kind === "erase" && box) {
    const r = [Math.min(box[0][0], box[1][0]), Math.min(box[0][1], box[1][1]), Math.max(box[0][0], box[1][0]), Math.max(box[0][1], box[1][1])];
    const got = within(doc, (q) => inBox(q, r));
    if (!got.atoms.length && !got.items.length) return draw();
    return commit(deleteItems(got.atoms.length ? E.removeAtoms(doc, new Set(got.atoms)) : doc, new Set(got.items)));
  }
  if (pr.moved) {
    if (preview) {
      let m = preview;
      const before = doc.atoms.length;
      if (tool.kind === "bond" && tool.any) m = anyBonds(doc, m);
      if (tool.kind === "bond" && tool.end && m.atoms.length > before) m = labelAtom(m, m.atoms.length - 1, tool.end);
      const moved = tool.kind === "select" && pr.moving;
      commit(moved ? E.mergeOverlappingAtoms(m, selection).mol : m, moved);
      if (moved) leaveSpace();
      // A bond or chain drawn by dragging: its far end takes what is typed next.
      if (tool.kind === "bond" || tool.kind === "chain") {
        const end = doc.atoms.length > before ? doc.atoms.length - 1 : pr.end ? E.getAtomAt(doc, pr.end, 0.1) : undefined;
        // What is under the pointer now (hover is not updated during a drag).
        const now = E.getAtomAt(doc, toDoc(e), 0.3);
        hover = { atom: now };
        if (end !== undefined) { target = { atom: end, under: now }; draw(); }
      }
    } else draw();
    return;
  }
  if (tool.kind === "select" && e.shiftKey && pr.was) {
    const hit = pr.atom !== undefined ? [pr.atom] : pr.bond !== undefined ? [...doc.bonds[pr.bond].atoms] : [], item = !hit.length ? itemAt(doc, pr.p) : undefined;
    for (const i of hit) selection.delete(i);
    if (item !== undefined) items.delete(item);
    draw();
    return;
  }
  // A second click on the same atom soon after is a double-click: it takes back what the first click did and opens the
  // atom's text field. (The browser's dblclick never comes: each click redraws the canvas under the pointer.)
  const now = performance.now(), last = lastClick;
  lastClick = undefined;
  if (pr.atom !== undefined && last && last.atom === pr.atom && now - last.time < 450 && (tool.kind === "bond" || tool.kind === "select")) {
    if (last.changed && undos.length) { step(undos, redos); redos.pop(); }
    return labelBox(pr.atom);
  }
  // A double-click on empty canvas (any tool but the arrow tool): a new atom with its text field, for a metal or a
  // complex (Pd, CuI); left empty, the atom goes again.
  const empty = pr.atom === undefined && pr.bond === undefined && itemAt(doc, pr.p) === undefined;
  if (empty && last && last.at && last.atom === undefined && now - last.time < 450 && dist(last.at, pr.p) < 0.3 && tool.kind !== "arrow") {
    if (last.changed && undos.length) { step(undos, redos); redos.pop(); }
    commit({ ...doc, atoms: [...doc.atoms, { label: "C", location: [pr.p[0], pr.p[1], 0] }] });
    return labelBox(doc.atoms.length - 1, undefined, true);
  }
  const before = doc;
  click(pr.p, pr.atom, pr.bond, e.altKey);
  lastClick = { atom: pr.atom, time: now, changed: doc !== before, ...(empty ? { at: pr.p } : {}) };
});
svg.addEventListener("pointerleave", () => { if (!press && (hover.atom !== undefined || hover.bond !== undefined || hover.item !== undefined)) { hover = {}; draw(); } });

// An element or a label (OMe, CO2Et, Ph) on atom i. C makes a plain skeletal carbon.
// A residue the editor can read (Ph, OMe, CO2Et, Boc, NO2) is drawn out at once, its attachment atom on atom i.
function labelAtom(m: Molecule, i: number, text: string): Molecule {
  const spec = atomSpec(text);
  if (spec) {
    const set = E.setAtomElement(m, i, spec.label);
    return { ...set, atoms: set.atoms.map((a, k) => {
      if (k !== i) return a;
      const { isotope: _i, charge: _c, radical: _r, ...rest } = a;
      return { ...rest, ...(spec.isotope ? { isotope: spec.isotope } : {}), ...(spec.charge ? { charge: spec.charge } : {}), ...(spec.radical ? { radical: spec.radical } : {}) };
    }) };
  }
  if (text === "C" || isElementSymbol(text)) return E.setAtomElement(m, i, text);
  const g = labelGroup(text);
  return g ? E.expandGroup(m, i, g, JOIN) : E.setAtomLabel(m, i, text);
}
// An element written with what VectorMol's atom field takes along with it: a mass number before it (13C, 2H, 18O), a
// charge after it (N+, O-, Fe3+, Cu2+) and a radical dot or a carbene's colon (C., C:), in any combination (13C.).
const ATOM_SPEC = /^(\d{1,3})?([A-Z][a-z]?)(?:(\d?)([+-])|([+-])(\d?))?([.:•])?$/;
function atomSpec(t: string): { label: string; isotope?: number; charge?: number; radical?: number } | undefined {
  const r = ATOM_SPEC.exec(t.trim());
  if (!r) return undefined;
  const [, iso, el, n1, s1, s2, n2, rad] = r, sign = s1 ?? s2;
  if (!isElementSymbol(el) || (!iso && !sign && !rad) || (iso && (+iso < 1 || +iso > 300))) return undefined;
  const n = +(n1 || n2 || 1);
  return { label: el, ...(iso ? { isotope: +iso } : {}), ...(sign ? { charge: sign === "+" ? n : -n } : {}), ...(rad ? { radical: rad === ":" ? 3 : 1 } : {}) };
}
// An atom as the atom field writes it: 13C, N+, Fe3+, C. (or "" for a plain skeletal carbon).
function atomText(a: Molecule["atoms"][number]): string {
  if (a.text) return a.text;
  const c = a.charge ?? 0, plain = a.label === "C" && !a.shown && !a.isotope && !c && !a.radical;
  return plain ? "" : `${a.isotope ?? ""}${a.label}${c ? `${Math.abs(c) > 1 ? Math.abs(c) : ""}${c > 0 ? "+" : "-"}` : ""}${a.radical === 3 ? ":" : a.radical ? "." : ""}`;
}
// What was typed, as a label: an element symbol in any case (cl is Cl), or the text as typed.
function readLabel(raw: string): string {
  const t = raw.trim().slice(0, 30), first = t.charAt(0).toUpperCase() + t.slice(1), upper = t.toUpperCase();
  // An element only as it is written (Co is cobalt, Cn copernicium); a formula or residue as typed.
  if (knownLabel(t)) return t;
  // A common label in any case (ome is OMe, cn is CN).
  const common = SHORT_GROUPS.get(t.toLowerCase()) ?? LABEL_CASE.get(t.toLowerCase());
  if (common) return common;
  // Otherwise its letters as separate atoms (co is CO, not Co; o is O), or with the first letter capitalised (oMe is
  // OMe), but never as a two-letter element in another case (cl is not Cl).
  for (const c of [upper, first]) if (knownLabel(c) && !(c.length > 1 && isElementSymbol(c))) return c;
  return t;
}
// Common labels by their lower-case spelling, so ome, co2et or nme2 are read as typed with the shift key.
const LABEL_CASE = new Map(["OMe", "OEt", "OAc", "OBn", "OBz", "OTs", "OMs", "OTf", "OPh", "OtBu", "OTBS", "OTMS", "OTIPS", "OH", "SH", "NH2", "NHMe", "NMe2", "NEt2", "NHAc", "NHBoc", "NO2", "CN", "CF3", "CCl3",
  "CHO", "COOH", "CO2H", "CO2Me", "CO2Et", "CO2tBu", "COMe", "COPh", "CONH2", "SO2Me", "SO3H", "SMe", "SPh", "SiMe3", "SnBu3", "Bpin", "B(OH)2", "PPh3", "PCy3", "P(tBu)3"].map((l) => [l.toLowerCase(), l]));
// A label the editor can turn into atoms: an element, or a residue it can draw out. Nothing else goes to the lab journal.
// Generic query labels (R, R1, X, A, Q, M, G, ALK, ARY…, as ChemDraw has them) stay labels: they are for searches, and
// the lab journal decides what it takes. Ar is aryl, drawn out as phenyl.
const knownLabel = (t: string) => isElementSymbol(t) || isQueryLabel(t) || labelGroup(t) !== undefined || atomSpec(t) !== undefined;
const refuseLabel = (t: string) => say(T(`“${t}” is not an element or a known abbreviation, so it cannot go to the lab journal.`, `„${t}“ ist kein Element und kein bekanntes Kürzel und kann nicht ins Laborjournal.`));
// Atoms whose labels cannot be read (from a file or a paste): marked, and the drawing is not handed on while they remain.
const unreadable = (m: Molecule) => m.atoms.flatMap((a, i) => (a.text && !a.inner && !knownLabel(a.text) ? [i] : []));
// The drawing as the lab journal stores it (MOL or RXN), checked first. This runs whenever the lab journal takes the
// drawing (its OK button, its arrows to the next structure, a search), and for Export.
// - What cannot be fixed is refused, with a message: labels the editor cannot read, more than one reaction arrow.
//   Nothing is handed over; the lab journal keeps what it had and its window stays open.
// - What MOL and RXN cannot hold (text other than a plus sign, shapes, arrows that are not reaction arrows; in
//   structure mode also reaction arrows and plus signs) is listed in a confirmation. OK removes it from the drawing too,
//   so the drawing shows what was stored; Cancel hands nothing over.
function refuse(msg: string): never {
  say(msg);
  alert(msg);
  throw new Error(msg);
}
function unstorable(m: Molecule): { texts: Caption[]; arrows: Arrow[]; shapes: number } {
  const keepArrows = new Set(reactionArrows(m).map((a) => a.id));
  return {
    texts: (m.captions ?? []).filter((c) => MODE === "mol" || c.text.trim() !== "+"),
    arrows: (m.arrows ?? []).filter((a) => !keepArrows.has(a.id)),
    shapes: (m.shapes ?? []).filter((sh) => !isRepeat(sh)).length, // a repeat unit's brackets go into the molfile
  };
}
function transferable(m: Molecule): string {
  const bad = unreadable(m);
  if (bad.length) {
    const names = [...new Set(bad.map((i) => m.atoms[i].text))].join(", ");
    refuse(T(`Cannot hand on the structure: ${names} cannot be read. Draw it out or change the label.`, `Struktur kann nicht übergeben werden: ${names} ist nicht lesbar. Bitte ausschreiben oder Beschriftung ändern.`));
  }
  if (reactionArrows(m).length > 1)
    refuse(T("Cannot hand on the drawing: it has more than one reaction arrow. The lab journal stores one reaction per entry; remove the other arrows.",
      "Zeichnung kann nicht übergeben werden: Sie enthält mehr als einen Reaktionspfeil. Das Laborjournal speichert eine Reaktion pro Eintrag; bitte die übrigen Pfeile entfernen."));
  const drop = unstorable(m);
  if (drop.texts.length || drop.arrows.length || drop.shapes) {
    const n = (k: number, en1: string, enN: string, de1: string, deN: string) => (k ? `${k} ${T(k === 1 ? en1 : enN, k === 1 ? de1 : deN)}` : "");
    const plusOnly = drop.texts.filter((c) => c.text.trim() === "+").length;
    const list = [n(drop.texts.length - plusOnly, "text", "texts", "Text", "Texte"), n(plusOnly, "plus sign", "plus signs", "Pluszeichen", "Pluszeichen"),
      n(drop.arrows.length, "arrow", "arrows", "Pfeil", "Pfeile"), n(drop.shapes, "shape", "shapes", "Form", "Formen")].filter(Boolean).join(", ");
    if (!confirm(T(`These objects cannot be stored in the lab journal (MOL/RXN cannot hold them) and will be removed: ${list}.\n\nContinue?`,
      `Diese Objekte können im Laborjournal nicht gespeichert werden (MOL/RXN kann sie nicht aufnehmen) und werden entfernt: ${list}.\n\nFortfahren?`)))
      refuse_silently(T("Nothing handed over. The drawing is unchanged.", "Nichts übergeben. Die Zeichnung ist unverändert."));
    const texts = new Set(drop.texts.map((c) => c.id)), arrows = new Set(drop.arrows.map((a) => a.id));
    const cleaned: Molecule = { ...m, captions: (m.captions ?? []).filter((c) => !texts.has(c.id)), arrows: (m.arrows ?? []).filter((a) => !arrows.has(a.id)), shapes: (m.shapes ?? []).filter(isRepeat) };
    if (m === doc) commit(cleaned); // the drawing shows what was stored
    say(T(`Removed before handing on: ${list}.`, `Vor der Übergabe entfernt: ${list}.`));
    m = cleaned;
  }
  return handOn(m);
}
// The structure in the lab journal's format (handOnFormat); V3000 that cannot be written (polymer brackets) as V2000.
function handOn(m: Molecule): string {
  if (settings.expandR) m = expandResidues(m).mol; // drawn out, so the file has no labels (superatoms)
  if (handOnFormat() === "v3000") {
    const out = isReaction(m) ? writeRxnV3000(m, stepsOf(m)[0]) : writeMolV3000(m);
    if (out) return out;
    say(T("Handed on as V2000: V3000 cannot hold polymer brackets yet.", "Als V2000 übergeben: V3000 kann Polymerklammern noch nicht aufnehmen."));
  }
  return mdlOf(m);
}
function refuse_silently(msg: string): never {
  say(msg);
  throw new Error(msg);
}

// The residue just typed with Always expand R off (labelBox), or a group Return was pressed on (groupToggleAt): the next
// Return draws it out, the one after makes it its label again, and so on, while nothing else is changed. set: its atoms
// while drawn out. bridge: a chelating ligand (an arc between its donors, E.createBridge), group: its atoms drawn out.
let residueToggle: { doc: Molecule; atom: number; text: string; set?: Set<number>; bridge?: { donors: [number, number]; group?: Set<number> } } | undefined;
function toggleResidue() {
  const r = residueToggle!, a = doc.atoms[r.atom];
  if (r.bridge) {
    const [d0, d1] = r.bridge.donors, name = r.text || T("The chelating ligand", "Der Chelatligand");
    if (r.bridge.group) {
      commit(E.createBridge(doc, r.bridge.donors, r.bridge.group, r.text));
      residueToggle = { doc, atom: d0, text: r.text, bridge: { donors: r.bridge.donors } };
      return say(T(`${name} as its arc: Return draws it out.`, `${name} als Bogen: Return schreibt ihn aus.`));
    }
    const k = doc.bonds.findIndex((b) => b.inner && b.atoms.includes(d0) && b.atoms.includes(d1)), inner = doc.bonds[k]?.inner;
    if (!inner) { residueToggle = undefined; return; }
    const base = doc.atoms.length, [p0, p1] = doc.bonds[k].atoms;
    commit(E.expandBridge(doc, k));
    residueToggle = { doc, atom: d0, text: r.text, bridge: { donors: [p0, p1], group: new Set([p0, p1, ...Array.from({ length: inner.atoms.length - 2 }, (_, n) => base + n)]) } };
    return say(T(`${name} drawn out: Return makes it the arc again.`, `${name} ausgeschrieben: Return macht ihn wieder zum Bogen.`));
  }
  if (r.set) {
    commit(E.createGroup(doc, r.atom, r.set, r.text));
    residueToggle = { doc, atom: r.atom, text: r.text };
    return say(T(`${r.text} as its label: Return draws it out.`, `${r.text} als Kürzel: Return schreibt es aus.`));
  }
  const frag = a?.inner ?? labelGroup(r.text);
  if (!a || !frag || frag.atoms.length < 2) { residueToggle = undefined; return; }
  const base = doc.atoms.length;
  commit(a.inner ? E.expandGroup(doc, r.atom, frag, E.LAID) : E.expandGroup(doc, r.atom, frag, JOIN));
  residueToggle = { doc, atom: r.atom, text: r.text, set: new Set([r.atom, ...Array.from({ length: frag.atoms.length - 1 }, (_, k) => base + k)]) };
  say(T(`${r.text} drawn out: Return makes it the label again.`, `${r.text} ausgeschrieben: Return macht es wieder zum Kürzel.`));
}

// With Always expand R off, Return on a group (under the pointer, or the one atom or arc selected): an R, MeNAP or OMe drawn as its label, or a
// chelating ligand drawn as its arc, is drawn out; the next Return makes it the label again (toggleResidue). True if
// there was one.
function groupToggleAt(): boolean {
  const sel = [...selection].filter((i) => doc.atoms[i]);
  const i = hover.atom ?? (sel.length === 1 ? sel[0] : undefined), a = i !== undefined ? doc.atoms[i] : undefined;
  if (i !== undefined && a?.text && ((a.inner ?? labelGroup(a.text))?.atoms.length ?? 0) > 1) {
    residueToggle = { doc, atom: i, text: a.text };
    toggleResidue();
    return true;
  }
  const k = hover.bond ?? (sel.length === 2 ? doc.bonds.findIndex((b) => b.inner && sel.includes(b.atoms[0]) && sel.includes(b.atoms[1])) : -1);
  const b = k !== undefined && k >= 0 ? doc.bonds[k] : undefined;
  if (!b?.inner) return false;
  residueToggle = { doc, atom: b.atoms[0], text: b.text ?? "", bridge: { donors: [b.atoms[0], b.atoms[1]] } };
  toggleResidue();
  return true;
}

// Typing at an atom (double-click it, or Return over it), as in ChemDraw: Return sets the label, Escape leaves it.
const stage = document.getElementById("stage")!;
// The tool strip (setting toolStrip): the chosen tool's choices (all bonds, all rings, the charges, box or lasso; the
// templates chosen last) in a row along the top of the drawing, from its left edge, so one click takes another.
// Each source: its toolbar button, whether the tool is one of it, and its choices.
type StripItem = { label: string; icon?: string; glyph?: string; picture?: SVGSVGElement; colour?: string; checked: boolean; run: () => void };
// one: shown with a single choice too (the templates: the last one, to take again); a tool's strip needs two.
// row: one row across the window, scrolled with its arrows or the wheel (the rings with the arenes and heteroarenes).
const stripSources: { b: HTMLButtonElement; is: (t: Tool) => boolean; items: () => StripItem[]; one?: boolean; row?: boolean }[] = [];
const strip = Object.assign(document.createElement("div"), { className: "strip", hidden: true });
strip.setAttribute("role", "toolbar");
stage.appendChild(strip);
// row: one row across the window from its left edge, the rest reached with its arrows or the wheel (the atom field's
// atoms and groups).
let shownStrip: HTMLElement | undefined; // whose strip is shown
function showStrip(own?: { b: HTMLElement; items: () => StripItem[]; row?: boolean; one?: boolean }) {
  const src = own ?? (settings.toolStrip ? stripSources.find((x) => x.is(tool)) : undefined), list = src?.items() ?? [];
  if (!src || list.length < (src.one ? 1 : 2)) { strip.hidden = true; shownStrip = undefined; return; }
  const row = !!src.row, was = shownStrip === src.b ? strip.querySelector<HTMLElement>(".stripscroll")?.scrollLeft ?? 0 : 0;
  shownStrip = src.b;
  strip.classList.toggle("row", row);
  strip.classList.toggle("field", !!own?.b.classList.contains("elfield")); // the atom field's row: it goes again with a click in the drawing
  strip.setAttribute("aria-label", src.b.getAttribute("aria-label") ?? "");
  const buttons = list.map((c) => {
    const b = Object.assign(document.createElement("button"), { type: "button", title: c.label });
    b.setAttribute("aria-label", c.label);
    b.setAttribute("aria-pressed", String(c.checked));
    if (c.picture) { b.classList.add("pic"); b.append(c.picture); }
    else if (c.icon) b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${c.icon}</svg>`; // our own constant markup
    else b.textContent = c.glyph ?? c.label;
    if (c.colour) b.style.color = c.colour;
    b.addEventListener("click", () => { c.run(); svg.focus(); });
    return b;
  });
  if (row) {
    // A row longer than the window: arrows at its ends (each only while there is more that way) move it by nearly its
    // width, and the wheel moves it left and right.
    const scroller = Object.assign(document.createElement("div"), { className: "stripscroll" });
    scroller.append(...buttons);
    const arrow = (by: 1 | -1) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "stripmore", textContent: by < 0 ? "‹" : "›" });
      b.setAttribute("aria-label", by < 0 ? T("Further left", "Weiter links") : T("Further right", "Weiter rechts"));
      b.addEventListener("click", () => scroller.scrollBy({ left: Math.max(40, scroller.clientWidth - 48) * by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
      return b;
    };
    const back = arrow(-1), on = arrow(1);
    const look = () => { back.hidden = scroller.scrollLeft <= 1; on.hidden = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1; };
    scroller.addEventListener("scroll", look);
    scroller.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); scroller.scrollLeft += e.deltaY; } }, { passive: false });
    strip.replaceChildren(back, scroller, on);
    scroller.scrollLeft = was; // the same row again (a choice in it taken): where it was
    requestAnimationFrame(look);
  } else strip.replaceChildren(...buttons);
  strip.hidden = false;
  // Every strip starts at the window's left edge; the atom field's row runs across it.
  strip.style.maxWidth = `${stage.clientWidth - 8}px`;
  strip.style.left = "4px";
}
function labelBox(i: number, typedFirst?: string, fresh = false) {
  const a = doc.atoms[i];
  if (!a) return;
  const box = Object.assign(document.createElement("input"), { className: "labelbox", value: typedFirst ?? atomText(a), spellcheck: false });
  box.setAttribute("aria-label", T("Atom label", "Atombeschriftung"));
  box.style.left = `${(a.location[0] * L - view.x) * view.zoom}px`;
  box.style.top = `${(-a.location[1] * L - view.y) * view.zoom}px`;
  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    const t = readLabel(box.value);
    // An unreadable label is refused: the box stays open on Return, and closes unchanged when left.
    if (keep && t && !knownLabel(t)) { refuseLabel(t); box.classList.add("bad"); box.select(); return; }
    done = true;
    box.remove();
    svg.focus();
    // A new atom (double-click on empty canvas) left empty, or not kept, is taken away again.
    if (fresh && (!keep || !t)) { if (undos.length) { step(undos, redos); redos.pop(); } return; }
    if (keep && doc.atoms[i]) {
      say("");
      // Always expand R off: a residue stays its label; Return draws it out, Return again makes it the label (residueToggle).
      if (t && !settings.expandR && !atomSpec(t) && !isElementSymbol(t) && labelGroup(t)) {
        commit(E.setAtomLabel(doc, i, t));
        residueToggle = { doc, atom: i, text: t };
        say(T(`${t}: Return draws it out, Return again makes it the label.`, `${t}: Return schreibt es aus, nochmals Return macht es wieder zum Kürzel.`));
        return;
      }
      commit(t ? labelAtom(doc, i, t) : E.setAtomElement(doc, i, "C"));
    }
  };
  box.addEventListener("keydown", (e) => { e.stopPropagation(); box.classList.remove("bad"); if (e.key === "Enter") { e.preventDefault(); finish(true); } if (e.key === "Escape") { e.preventDefault(); finish(false); } });
  box.addEventListener("blur", () => { const t = readLabel(box.value); finish(!t || knownLabel(t)); });
  stage.appendChild(box);
  box.focus();
  if (typedFirst) box.setSelectionRange(box.value.length, box.value.length);
  else box.select();
}

// The any bond (MDL bond type 8, open enventory's coordinative or unknown bond), drawn dashed.
const anyBond = (b: Molecule["bonds"][number]): Molecule["bonds"][number] => ({ type: 1, atoms: b.atoms, query: "any", display: "dashed" });
// The bonds an edit added (atom pairs not bonded before) made any bonds.
function anyBonds(before: Molecule, after: Molecule): Molecule {
  const had = new Set(before.bonds.map((b) => [...b.atoms].sort((x, y) => x - y).join("-")));
  return { ...after, bonds: after.bonds.map((b) => (had.has([...b.atoms].sort((x, y) => x - y).join("-")) ? b : anyBond(b))) };
}
// A radical on atom i (1 a doublet, the dot; 3 a singlet carbene, the pair), or off again.
const toggleRadical = (m: Molecule, i: number, kind: number): Molecule => ({ ...m, atoms: m.atoms.map((a, k) => { if (k !== i) return a; const { radical, ...rest } = a; return radical === kind ? rest : { ...rest, radical: kind }; }) });
// Each atom's ink box in bond lengths (y up): its label, or its point.
function inkBox(m: Molecule): (i: number) => number[] | undefined {
  const labels = drawMolecule(m, STYLE, measure).label; // label boxes only: a bare carbon's ink is its bonds
  return (i) => { const b = labels[i]; return b && Number.isFinite(b[0]) ? [b[0] / L, -b[3] / L, b[2] / L, -b[1] / L] : undefined; };
}
// A small text field on the drawing at p (bond lengths): Return takes the text, Escape gives undefined, leaving it takes
// what is there.
function askText(p: P, value: string, placeholder: string, label: string, done: (t: string | undefined) => void) {
  const box = Object.assign(document.createElement("input"), { className: "labelbox askbox", value, placeholder, spellcheck: false, maxLength: 30 });
  box.setAttribute("aria-label", label);
  box.style.left = `${(p[0] * L - view.x) * view.zoom}px`;
  box.style.top = `${(-p[1] * L - view.y) * view.zoom}px`;
  let over = false;
  const finish = (t: string | undefined) => { if (over) return; over = true; box.remove(); svg.focus(); done(t); };
  box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") finish(box.value.trim()); if (e.key === "Escape") finish(undefined); });
  box.addEventListener("blur", () => finish(box.value.trim()));
  stage.appendChild(box);
  box.focus();
  box.select();
}
// ---- π complexes (the η tool) ----
const isMetalAt = (m: Molecule, i: number) => { const a = m.atoms[i]; return !!a && !a.centre && (a.text ? a.text === "M" : isElementSymbol(a.label) && !NONMETALS.has(a.label)); };
// The π system at p: the selected atoms (two or more); else the smallest ring round p (η5 Cp, η6 arene); else, on an
// atom with two neighbours outside a ring, it and its neighbours (η3 allyl); else, on a double bond, its two atoms (η2).
// toward: where the metal is, to choose between the two ring neighbours of a benzylic η3 group.
function haptoGroup(m: Molecule, p: P, toward?: P): number[] | undefined {
  const sel = [...selection].filter((i) => m.atoms[i] && !m.atoms[i].centre && !isMetalAt(m, i));
  if (sel.length >= 2) return sel;
  // One atom selected: the middle atom of an η3 group (allyl, benzyl, enolate), as if the drag went to it.
  if (sel.length === 1) p = atomPos(m, sel[0]);
  const plain = m.bonds.filter((b) => !b.atoms.some((i) => m.atoms[i].centre || isMetalAt(m, i)));
  const all = findRings(m.atoms.length, plain.map((b) => b.atoms));
  const atom = E.getAtomAt(m, p, 0.3);
  if (atom !== undefined && !isMetalAt(m, atom)) {
    const ns = plain.filter((b) => b.atoms.includes(atom)).map((b) => (b.atoms[0] === atom ? b.atoms[1] : b.atoms[0])).filter((j) => m.atoms[j].label === "C" && !m.atoms[j].text);
    const inRing = (i: number) => all.some((r) => r.includes(i));
    if (ns.length === 2 && !inRing(atom)) return [ns[0], atom, ns[1]];
    // η3 with a heteroatom at one end (an enolate O–C–C, an aza-allyl N–C–C, a thioenolate): the O, N or S doubly
    // bonded to the middle atom, and of its carbon neighbours the one nearer the metal.
    if (!inRing(atom) && m.atoms[atom].label === "C" && !m.atoms[atom].text) {
      const hetero = plain.flatMap((b) => {
        if (!b.atoms.includes(atom) || b.type !== 2) return [];
        const j = b.atoms[0] === atom ? b.atoms[1] : b.atoms[0], a = m.atoms[j];
        return (a.label === "O" || a.label === "N" || a.label === "S") && !a.text ? [j] : [];
      });
      if (hetero.length === 1 && ns.length >= 1) {
        const at = toward ?? p, c = [...ns].sort((x, y) => dist(atomPos(m, x), at) - dist(atomPos(m, y), at))[0];
        return [c, atom, hetero[0]];
      }
    }
    // η3 benzyl: the ring atom that carries the CH2 (or CHR) outside the ring, that carbon and the ring neighbour nearer
    // the metal (CH2–C(ipso)–C(ortho)).
    const outside = ns.filter((j) => !all.some((r) => r.includes(j) && r.includes(atom)));
    const inside = ns.filter((j) => all.some((r) => r.includes(j) && r.includes(atom)));
    if (inRing(atom) && outside.length === 1 && inside.length === 2) {
      const at = toward ?? p, ortho = dist(atomPos(m, inside[0]), at) <= dist(atomPos(m, inside[1]), at) ? inside[0] : inside[1];
      return [outside[0], atom, ortho];
    }
  }
  const ring = all.filter((r) => r.length <= 8 && inPolygon(p, r.map((i) => atomPos(m, i)))).sort((x, y) => x.length - y.length)[0];
  if (ring) return ring;
  const bond = E.getBondAt(m, p, 0.2);
  if (bond !== undefined && m.bonds[bond].type >= 2 && plain.includes(m.bonds[bond])) return [...m.bonds[bond].atoms];
  return undefined;
}
// The metal bonded to the middle of the group: a point there (no atom of its own, written as bonds to each atom), its
// σ bonds to the group's atoms gone.
// An allyl (an open chain of 3 or 5) is drawn as chemists draw it bonded η3: single bonds, an arc across it, and the
// bond to the metal meeting the arc (allylArc); its molfile is written as CH2=CH–CH2• all the same (mdl.ts).
function withHapto(m: Molecule, metal: number, group: number[]): Molecule {
  const set = new Set(group), path = oddChain(m, group), c = haptoPoint(m, group, m.atoms[metal].location);
  // A whole ring (η5 Cp, η6 arene, η7 C7H7) is drawn aromatic, with its circle, as the molfile holds it: so η5 on a
  // cyclopentadiene's ring cannot be mistaken for η4 on its two double bonds (those four atoms selected keep them).
  const inner = (b: Molecule["bonds"][number]) => set.has(b.atoms[0]) && set.has(b.atoms[1]);
  const ring = group.length >= 3 && group.every((i) => m.bonds.filter((b) => inner(b) && b.atoms.includes(i)).length === 2);
  let bonds = m.bonds.filter((b) => !(b.atoms.includes(metal) && b.atoms.some((i) => set.has(i)))).map((b) => {
    if (!(path || ring) || !inner(b)) return b;
    const { display: _, stereo: __, ...rest } = b;
    return { ...rest, type: ring ? AROMATIC : 1 };
  });
  if (path) bonds = rekekule(m, bonds, set);
  // A diene: a bond to the middle of each double bond, the chain drawn double, single, double as it is written.
  const pairs = dienePairs(m, group);
  if (pairs) {
    const twin = (b: Molecule["bonds"][number]) => pairs.some((p) => b.atoms.includes(p[0]) && b.atoms.includes(p[1]));
    const drawn = bonds.map((b) => { if (!inner(b)) return b; const { display: _, stereo: __, ...rest } = b; return { ...rest, type: twin(b) ? 2 : 1 }; });
    const mids = pairs.map((p) => ({ label: "C", location: [(atomPos(m, p[0])[0] + atomPos(m, p[1])[0]) / 2, (atomPos(m, p[0])[1] + atomPos(m, p[1])[1]) / 2, depthOf(m, p)], centre: { atoms: p } }) as Molecule["atoms"][number]);
    return { ...m, atoms: [...m.atoms, ...mids], bonds: [...drawn, ...mids.map((_, k) => ({ type: 1, atoms: [metal, m.atoms.length + k] as [number, number] }))] };
  }
  return { ...m, atoms: [...m.atoms, { label: "C", location: [c[0], c[1], depthOf(m, group)], centre: { atoms: [...group] } }], bonds: [...bonds, { type: 1, atoms: [metal, m.atoms.length] }] };
}
// An allyl group that runs into a ring (η3 benzyl: CH2–C(ipso)–C(ortho)): the ring system's double bonds laid out again
// on its other atoms (the rest of a benzene ring a diene), so each atom keeps its hydrogens: C7H7 with the metal.
function rekekule(m: Molecule, bonds: Molecule["bonds"], group: Set<number>): Molecule["bonds"] {
  const plain = bonds.filter((b) => !b.atoms.some((i) => m.atoms[i].centre || isMetalAt(m, i)));
  const all = findRings(m.atoms.length, plain.map((b) => b.atoms));
  // The rings that touch the group, and the rings fused to them.
  const system = new Set<number>();
  let grew = true;
  const taken = new Set<number[]>();
  while (grew) {
    grew = false;
    for (const r of all) if (!taken.has(r) && r.some((i) => group.has(i) || system.has(i))) { taken.add(r); r.forEach((i) => system.add(i)); grew = true; }
  }
  if (![...group].some((i) => system.has(i))) return bonds;
  const inRingBond = (b: Molecule["bonds"][number]) => [...taken].some((r) => r.includes(b.atoms[0]) && r.includes(b.atoms[1]));
  const ringBond = bonds.map((b) => inRingBond(b) && !(group.has(b.atoms[0]) && group.has(b.atoms[1])));
  // Atoms that had a double (or aromatic) bond in the ring system and are not in the group take one again.
  const had = new Set(bonds.flatMap((b, k) => (ringBond[k] && (b.type === 2 || b.type === AROMATIC) ? b.atoms : [])));
  const can = [...system].filter((i) => had.has(i) && !group.has(i));
  const pickFrom = bonds.flatMap((b, k) => (ringBond[k] && !group.has(b.atoms[0]) && !group.has(b.atoms[1]) ? [k] : []));
  const pick = getKekuleBonds(pickFrom.map((k) => bonds[k].atoms), can);
  const double = new Set(pickFrom.filter((_, n) => pick[n]));
  return bonds.map((b, k) => {
    if (!ringBond[k]) return b;
    const { display: _, stereo: __, ...rest } = b;
    return { ...rest, type: double.has(k) ? 2 : 1 };
  });
}
// The η bond a drag from one point to another makes: from a metal to a π system or the other way; from a π system to
// empty space, a new metal there (M, its label asked for next). Undefined when the drag joins no metal to a π system.
function haptoFrom(m: Molecule, from: P, to: P): { mol: Molecule; fresh?: number } | undefined {
  const a = E.getAtomAt(m, from, 0.3), b = E.getAtomAt(m, to, 0.3);
  if (a !== undefined && isMetalAt(m, a)) { const g = haptoGroup(m, to, from); return g ? { mol: withHapto(m, a, g) } : undefined; }
  if (b !== undefined && isMetalAt(m, b)) { const g = haptoGroup(m, from, to); return g ? { mol: withHapto(m, b, g) } : undefined; }
  const g = haptoGroup(m, from);
  if (!g) return undefined;
  // A click on a ligand already bonded to a metal (a σ bond drawn with the bond tool): that bond becomes the η bond.
  const bonded = m.bonds.flatMap((x) => { const [p, q] = x.atoms; return g.includes(p) && isMetalAt(m, q) ? [q] : g.includes(q) && isMetalAt(m, p) ? [p] : []; });
  if (bonded.length && dist(from, to) < 0.8) return { mol: withHapto(m, bonded[0], g) };
  if (b !== undefined || dist(from, to) < 0.8) return undefined;
  const add: Molecule = { ...m, atoms: [...m.atoms, { label: "C", text: "M", location: [to[0], to[1], 0] }] };
  return { mol: withHapto(add, add.atoms.length - 1, g), fresh: add.atoms.length - 1 };
}

// Brackets dragged with the Bracket tool, snapped onto the atoms inside the box: through the middles of the bonds that
// leave them (bracketAround), so it is clear which atoms and bonds they take. Undefined while the box holds no atom.
function snapBrackets(m: Molecule, [a, b]: [P, P]): { sh: Omit<Shape, "id">; atoms: number[] } | undefined {
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  const atoms = m.atoms.flatMap((_, i) => (inBox(atomPos(m, i), box) && !m.atoms[i].centre ? [i] : []));
  if (!atoms.length) return undefined;
  const sh: Omit<Shape, "id"> = { ...bracketAround(m, atoms, inkBox(m)), polymer: { usage: "sru" } };
  return { sh, atoms: enclosed(m, { ...sh, id: 0 }).atoms };
}
// Brackets added round a repeat unit, then their label asked for (n, or the number of repeats).
function addBrackets(sh: Omit<Shape, "id">) {
  const [m, id] = E.insertBrackets(doc, sh);
  commit(m);
  editBrackets(id, true);
}
// The label of a pair of brackets: n (or m, x…) for a polymer, a number from 2 for an oligomer or hydrate. Empty takes
// the brackets away. fresh: brackets just drawn, which Escape takes away again.
function editBrackets(id: number, fresh = false) {
  const sh = doc.shapes?.find((x) => x.id === id);
  if (!sh) return;
  const [x, y] = bracketLabelAt(sh, 1, doc);
  say(T("Repeat unit: n (or another letter) for a polymer, a number for an oligomer or a hydrate; Return.", "Wiederholungseinheit: n (oder ein anderer Buchstabe) für ein Polymer, eine Zahl für ein Oligomer oder Hydrat; Return."));
  askText([x + 0.4, -y + 0.2], sh.polymer ? repeatLabel(sh.polymer) : "n", "n", T("Label of the repeat unit", "Beschriftung der Wiederholungseinheit"), (t) => {
    say("");
    if (t === undefined) { if (fresh && undos.length) { step(undos, redos); redos.pop(); } return; }
    if (!t) return commit(deleteItems(doc, new Set([id])));
    const polymer = polymerOf(t), e = enclosed(doc, { ...sh, polymer });
    commit({ ...doc, shapes: doc.shapes!.map((x) => (x.id === id ? { ...x, polymer } : x)) });
    if (polymer.usage === "mult" && e.crossing.length !== 0 && e.crossing.length !== 2) say(T("A repeated unit must have two bonds leaving it (a chain link) or none (a hydrate): the molfile cannot hold this one.", "Eine wiederholte Einheit braucht zwei herausführende Bindungen (Kettenglied) oder keine (Hydrat): Das Molfile kann diese nicht aufnehmen."));
    else if (polymer.usage === "sru" && e.crossing.length !== 2) say(T(`The repeat unit has ${e.crossing.length} bonds leaving it; a polymer chain has two.`, `Die Wiederholungseinheit hat ${e.crossing.length} herausführende Bindungen; eine Polymerkette hat zwei.`));
  });
}
// Group (Ctrl+G), as VectorMol's: the selected atoms of one structure become one group. With at most one bond leaving
// them, a named atom group (a superatom, written to the molfile as an SUP S-group with its atoms); with exactly two, a
// repeat unit in brackets (n for a polymer, a number for an oligomer), unless both go to one atom: then a chelating
// ligand (two donors on one metal), drawn as its donors joined by an arc, P^N, with a label if one is given.
function groupSelection() {
  const sel = [...selection].filter((i) => doc.atoms[i]);
  if (sel.length < 2) return say(T("Select the atoms of the group first (Select tool), then Group (Ctrl+G).", "Erst die Atome der Gruppe auswählen (Auswahlwerkzeug), dann Gruppieren (Strg+G)."));
  const set = new Set(sel);
  // A π ligand: its η point goes with it (the point overlaps its atoms, so a lasso may miss it), and its η bond to the
  // metal is the bond leaving the group; the point counts as joined to its atoms.
  const points = doc.atoms.flatMap((a, i) => (a.centre && !a.centre.variable && a.centre.atoms.length && a.centre.atoms.every((j) => set.has(j)) ? [i] : []));
  for (const i of points) set.add(i);
  for (const i of [...set]) if (doc.atoms[i].centre && !points.includes(i)) set.delete(i); // a point without its atoms
  if (points.length) sel.splice(0, sel.length, ...set);
  const linked = (i: number) => [...E.getNeighbours(doc, i), ...(doc.atoms[i].centre?.atoms ?? []), ...points.filter((p) => doc.atoms[p].centre!.atoms.includes(i))];
  // A chelating ligand: all of it selected, only its backbone between the donors, or its donors with the metal caught
  // in the lasso too (E.chelateOf takes the rest in and leaves the metal out).
  const chelate = E.chelateOf(doc, set);
  const seen = new Set([sel[0]]), todo = [sel[0]];
  while (todo.length) for (const j of linked(todo.pop()!)) if (set.has(j) && !seen.has(j)) { seen.add(j); todo.push(j); }
  if (!chelate && seen.size !== set.size) return say(T("A group must be one connected piece of one structure.", "Eine Gruppe muss ein zusammenhängendes Stück einer Struktur sein."));
  const crossing = doc.bonds.filter((b) => set.has(b.atoms[0]) !== set.has(b.atoms[1]));
  if (chelate) {
    const { donors, group } = chelate;
    if (group.size !== set.size || [...set].some((i) => !group.has(i))) { selection = new Set(group); draw(); } // what will be grouped, shown while the label is asked
    const mid = (atomPos(doc, donors[0]).map((v, k) => (v + atomPos(doc, donors[1])[k]) / 2)) as P;
    say(T("Label of the chelating ligand (L, dppf …), or none for its donors only (P^N); Return.", "Bezeichnung des Chelatliganden (L, dppf …) oder keine, nur seine Donoren (P^N); Return."));
    askText(mid, "", T("Label (optional)", "Bezeichnung (optional)"), T("Label of the chelating ligand", "Bezeichnung des Chelatliganden"), (t) => {
      say("");
      if (t === undefined) return;
      commit(E.createBridge(doc, donors, group, t));
    });
    return;
  }
  // Any other group becomes a superatom (R, Ar, Boc …), with every bond leaving it kept (E.createGroup); repeat units
  // are the Repeat unit button's.
  const keep = points.find((i) => crossing.some((b) => b.atoms.includes(i))) ?? (crossing.length ? (set.has(crossing[0].atoms[0]) ? crossing[0].atoms[0] : crossing[0].atoms[1]) : sel[0]);
  const c = sel.reduce((q, i) => [q[0] + atomPos(doc, i)[0] / sel.length, q[1] + atomPos(doc, i)[1] / sel.length] as P, [0, 0] as P);
  say(T("Name of the superatom (R, Ar, Boc, Linker …); Return.", "Name des Superatoms (R, Ar, Boc, Linker …); Return."));
  askText(c, "R", T("Name", "Name"), T("Name of the group", "Name der Gruppe"), (t) => {
    say("");
    if (!t) return;
    if (isElementSymbol(t) || atomSpec(t)) return say(T(`“${t}” is an element; a group needs a name.`, `„${t}“ ist ein Element; eine Gruppe braucht einen Namen.`));
    commit(E.createGroup(doc, keep, set, t));
  });
}
// Ungroup (Ctrl+Shift+G or Ctrl+U): the groups selected or under the pointer drawn out again, and their brackets taken
// away. A label the editor knows (Ph, Boc, CO2Et) is drawn out too, as VectorMol does.
function ungroup() {
  // Chelating ligands (arcs, E.createBridge): the one under the pointer, or each with both donors selected.
  const arcs = doc.bonds.flatMap((b, k) => (b.inner && (k === hover.bond || (selection.has(b.atoms[0]) && selection.has(b.atoms[1]))) ? [k] : []));
  const atoms = [...new Set([...selection, ...(hover.atom !== undefined ? [hover.atom] : [])])].filter((i) => { const a = doc.atoms[i]; return a?.text && (a.inner || labelGroup(a.text)); }).sort((x, y) => y - x);
  const brackets = new Set([...items, ...(hover.item !== undefined ? [hover.item] : [])].filter((id) => doc.shapes?.some((sh) => sh.id === id && isBracket(sh))));
  // Nothing to ungroup: the Ungroup tool is taken, so the next click (or lasso) shows what.
  if (!atoms.length && !brackets.size && !arcs.length) {
    if (tool.kind !== "ungroup") setTool({ kind: "ungroup" });
    selection.clear();
    draw();
    return say(T("Ungroup: click a group, chelating ligand or bracket (or draw a lasso round them).", "Gruppierung aufheben: auf eine Gruppe, einen Chelatliganden oder eine Klammer klicken (oder ein Lasso darum ziehen)."));
  }
  let m = deleteItems(doc, brackets);
  for (const k of arcs.sort((x, y) => y - x)) m = E.expandBridge(m, k); // from the last: each takes its bond away
  for (const i of atoms) { const a = m.atoms[i], frag = a.inner ?? labelGroup(a.text!); if (frag && frag.atoms.length > 1) m = a.inner ? E.expandGroup(m, i, frag, E.LAID) : E.expandGroup(m, i, frag, JOIN); }
  commit(m);
}
// The parts of the molfile getMolRxnfile() writes: one for a structure; for a reaction its $MOL blocks (reactants,
// products, agents). Each part's atoms and bonds in the file's order, 0-based, as VectorMol numbers them: the points in
// the middle of a π ring are not atoms there (residues drawn out add atoms after these).
function partsOf(m: Molecule): number[][] {
  if (!isReaction(m)) return [m.atoms.map((_, i) => i)];
  const s = stepsOf(m)[0];
  return [...s.reactants, ...s.products, ...s.agents];
}
const partCount = (m: Molecule) => partsOf(m).length;
const fileAtoms = (m: Molecule, part = 0) => [...(partsOf(m)[part] ?? [])].sort((x, y) => x - y).filter((i) => !(m.atoms[i].centre && !m.atoms[i].centre!.variable));
function fileBonds(m: Molecule, part = 0): number[] {
  const set = new Set(fileAtoms(m, part));
  return m.bonds.flatMap((b, k) => (set.has(b.atoms[0]) && set.has(b.atoms[1]) && b.type !== HBOND ? [k] : []));
}
let showNumbers = false;

function click(p: P, atom: number | undefined, bond: number | undefined, alt: boolean) {
  const on = atom !== undefined ? { atom } : bond !== undefined ? { bond } : { point: p };
  switch (tool.kind) {
    case "select":
      if (atom === undefined && bond === undefined && itemAt(doc, p) === undefined) { selection.clear(); items.clear(); }
      draw(); // the selection, and its rotation handle, as they are now
      return;
    case "bond": {
      const before = doc.atoms.length;
      // The single bond tool on a plain bond raises its order as far as its atoms allow, then back to single (E.cycleBondOrder);
      // Alt-click keeps the old rule.
      const raised = bond !== undefined && !alt && tool.spec.type === 1 && !tool.spec.stereo ? E.cycleBondOrder(doc, bond) : undefined;
      const spec = tool.spec;
      let m = atom !== undefined ? inPlane(doc, { atom }, (d) => E.addBond(d, atom, spec)) : bond !== undefined ? raised ?? E.setBond(doc, bond, tool.spec, p) : E.addBond(doc, p, tool.spec);
      // The any bond (open enventory's type 8): a click on a bond makes it one; a new bond is one.
      if (tool.any) m = bond !== undefined ? { ...doc, bonds: doc.bonds.map((b, k) => (k === bond ? anyBond(b) : b)) } : anyBonds(doc, m);
      if (tool.end && m.atoms.length > before) m = labelAtom(m, m.atoms.length - 1, tool.end);
      commit(m);
      if (doc.atoms.length > before) { target = { atom: doc.atoms.length - 1, under: atom }; draw(); }
      return;
    }
    case "chain": {
      let last = -1;
      const mol = inPlane(doc, atom !== undefined ? { atom } : { point: p }, (d) => { const c = E.addChainAtoms(d, atom ?? p, 3); last = c.last; return c.mol; });
      const r = { mol, last };
      commit(r.mol);
      target = { atom: r.last, under: atom };
      draw();
      return;
    }
    case "ring":
      { const t = tool; return commit(inPlane(doc, on, (d) => E.insertRing(d, t.n, t.aromatic, on, { onNewBond: alt }))); }
    case "template":
      // one template, then back to Single Bond (the panel picks the next one); its hint goes with it
      { const t = tool.mol; commit(inPlane(doc, on, (d) => E.attachTemplate(d, t, on))); }
      return setTool({ kind: "bond", spec: { type: 1 } });
    case "element": {
      if (atom !== undefined) return commit(labelAtom(doc, atom, tool.label));
      if (bond !== undefined) return;
      const m: Molecule = { ...doc, atoms: [...doc.atoms, { label: "C", location: [p[0], p[1], 0] }] };
      return commit(labelAtom(m, m.atoms.length - 1, tool.label));
    }
    case "charge":
      if (atom !== undefined) commit(E.changeCharge(doc, atom, tool.d));
      return;
    case "radical":
      if (atom !== undefined) commit(toggleRadical(doc, atom, 1));
      return;
    case "bracket": {
      // On brackets: their label again. On a structure: brackets round all of it (a hydrate's water, ·3 H2O).
      const sh = bracketAt(doc, p);
      if (sh) return editBrackets(sh.id);
      const one = atom ?? (bond !== undefined ? doc.bonds[bond].atoms[0] : undefined);
      if (one === undefined) return say(T("Drag a box round the repeat unit, or click a structure to put brackets round it.", "Einen Rahmen um die Wiederholungseinheit ziehen, oder eine Struktur anklicken, um sie einzuklammern."));
      const frag = E.getMolecules(doc).find((f) => f.includes(one)) ?? [one];
      return addBrackets({ ...bracketAround(doc, frag, inkBox(doc)), polymer: { usage: "sru" } });
    }
    case "hotspot":
      // The template's attachment atom (open enventory's M  ATT): one atom only, its shortcuts and name kept.
      if (atom !== undefined) {
        const was = doc.atoms.find((a) => (a as AttAtom).att) as AttAtom | undefined, att = was?.att ?? { shortcuts: "", name: "" };
        return commit({ ...doc, atoms: doc.atoms.map((a, k) => { const { att: _, ...rest } = a as AttAtom; return k === atom ? { ...rest, att } : rest; }) });
      }
      return;
    case "erase": {
      if (atom !== undefined) return commit(E.removeAtom(doc, atom));
      if (bond !== undefined) return commit(E.removeBond(doc, bond));
      const a = arrowAt(doc, p), c = captionAt(doc, p), sh = bracketAt(doc, p);
      if (sh) return commit(deleteItems(doc, new Set([sh.id])));
      if (a) return commit({ ...doc, arrows: doc.arrows!.filter((x) => x !== a) });
      if (c) return commit({ ...doc, captions: doc.captions!.filter((x) => x !== c) });
      return;
    }
    case "arrow":
      // Once a reaction arrow is drawn, a click on an atom marks it for the product instead of drawing another arrow.
      if (atom !== undefined && reactionArrows(doc).length) return markAtom(atom);
      if (bond !== undefined && reactionArrows(doc).length) return markBond(bond);
      if (tool.marking) return say(T("Click the reacting atoms and leaving groups; Escape returns to Single Bond. The arrow button draws another arrow.",
        "Reagierende Atome und Abgangsgruppen anklicken; Escape kehrt zur Einfachbindung zurück. Der Pfeil-Knopf zeichnet einen weiteren Pfeil."));
      return commit(E.insertArrow(doc, { kind: "reaction", from: p, to: [p[0] + 2.5, p[1]] })[0]);
    case "plus":
      // One plus sign, then Single Bond again: the next thing drawn is a structure.
      commit(E.addText(doc, { text: "+", x: p[0] - 0.2, y: p[1] - 0.15, size: 10 })[0]);
      return setTool({ kind: "bond", spec: { type: 1 } });
  }
}

svg.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = svg.getBoundingClientRect(), k = Math.exp(-e.deltaY * 0.0015), zoom = Math.max(0.2, Math.min(8, view.zoom * k));
  const px = view.x + (e.clientX - r.left) / view.zoom, py = view.y + (e.clientY - r.top) / view.zoom;
  view = { zoom, x: px - (e.clientX - r.left) / zoom, y: py - (e.clientY - r.top) / zoom };
  draw();
}, { passive: false });

// ---- Keyboard: ChemDraw's hotkeys on the atom or bond under the pointer ----
const SHORT_GROUPS = new Map(Object.keys(ABBREVIATIONS).map((g) => [g.toLowerCase(), g]));
const BOND_KEYS: Record<string, BondSpec> = { "1": { type: 1 }, "2": { type: 2 }, "3": { type: 3 }, w: { type: 1, stereo: 1 }, h: { type: 1, stereo: 6 } };
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).closest?.("input,select,textarea")) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key;
  if (readOnly) return; // the viewer takes no edits
  if (mod && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? step(redos, undos) : step(undos, redos); }
  if (mod && k.toLowerCase() === "y") { e.preventDefault(); return step(redos, undos); }
  if (mod && k.toLowerCase() === "a") { e.preventDefault(); selection = new Set(doc.atoms.map((_, i) => i)); items = new Set(objectIds(doc)); setTool({ kind: "select" }); return; }
  // Group and Ungroup, as VectorMol's.
  if (mod && k.toLowerCase() === "g") { e.preventDefault(); return e.shiftKey ? ungroup() : groupSelection(); }
  if (mod && k.toLowerCase() === "u") { e.preventDefault(); return ungroup(); }
  if (mod) return;
  if (k === "?") { e.preventDefault(); return openInfo(); }
  // Always expand R off: Return switches a residue or group between its label and drawn out (toggleResidue).
  if (k === "Enter" && !settings.expandR && residueToggle && residueToggle.doc === doc) { e.preventDefault(); return toggleResidue(); }
  if (k === "Enter" && !settings.expandR && !target && groupToggleAt()) { e.preventDefault(); return; }
  if (k === "Enter" && pendingByproduct) {
    e.preventDefault(); pendingByproduct = false; selection.clear(); items.clear(); say(""); draw(); return;
  }
  // The arrow keys move the selection by a tenth of a bond (Alt: a fiftieth), or the view when nothing is selected.
  if (k.startsWith("Arrow")) {
    e.preventDefault();
    const d = e.altKey ? 0.02 : 0.1, v: P = k === "ArrowLeft" ? [-d, 0] : k === "ArrowRight" ? [d, 0] : k === "ArrowUp" ? [0, d] : [0, -d];
    if (selection.size || items.size) return commit(moveSelection(doc, v), true);
    view.x -= v[0] * 4 * L; view.y += v[1] * 4 * L;
    return draw();
  }
  if (k === "PageUp" || k === "PageDown") { e.preventDefault(); return zoomBy(k === "PageUp" ? 1.25 : 0.8); }
  // Escape always goes back to the start: Single Bond (resetTools).
  if (k === "Escape") { e.preventDefault(); return resetTools(); }
  // Return completes the active reaction.
  if (tool.kind === "arrow" && (marks.join.length || marks.leave.length)) {
    if (k === "Enter") { e.preventDefault(); return drawProduct(); }
  }
  // The end of the bond just drawn takes what is typed, unless the pointer has moved to another atom: a letter starts
  // its label (OMe, CO2Et, Ph, Na …; Return sets it), + and − its charge, Delete takes it away.
  if (target && doc.atoms[target.atom] && (hover.atom === undefined || hover.atom === target.under || hover.atom === target.atom) && !selection.size && !items.size) {
    const i = target.atom;
    if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); target = undefined; draw(); return labelBox(i, k); }
    if (k === "Enter") { e.preventDefault(); target = undefined; draw(); return labelBox(i); }
    if (k === "+" || k === "-") { commit(E.changeCharge(doc, i, k === "+" ? 1 : -1)); target = { atom: i }; draw(); return; }
    if (k === "." || k === ":") { commit(toggleRadical(doc, i, k === "." ? 1 : 3)); target = { atom: i }; draw(); return; }
    if (k === "Delete" || k === "Backspace") { e.preventDefault(); return commit(E.removeAtom(doc, i)); }
  }
  if (k === "Delete" || k === "Backspace") {
    e.preventDefault();
    if (selection.size || items.size) { const m = deleteSelection(doc); selection.clear(); items.clear(); return commit(m); }
    if (hover.item !== undefined) return commit(deleteItems(doc, new Set([hover.item])));
    if (hover.atom !== undefined) return commit(E.removeAtom(doc, hover.atom));
    if (hover.bond !== undefined) return commit(E.lowerBondOrder(doc, hover.bond) ?? E.removeBond(doc, hover.bond));
    return;
  }
  // + − . : with atoms selected: on all of them (the selection stays, so + again makes 2+).
  if ((k === "+" || k === "-" || k === "." || k === ":") && selection.size && (hover.atom === undefined || selection.has(hover.atom)))
    return markAtoms([...selection], k === "+" || k === "-" ? { kind: "charge", d: k === "+" ? 1 : -1 } : { kind: "radical", r: k === "." ? 1 : 3 });
  if (hover.atom !== undefined) {
    if (k === "Enter") { e.preventDefault(); return labelBox(hover.atom); }
    if (k === "+" || k === "-") return commit(E.changeCharge(doc, hover.atom, k === "+" ? 1 : -1));
    // A radical dot (.) or a carbene's pair (:), as VectorMol's; again takes it off.
    if (k === "." || k === ":") return commit(toggleRadical(doc, hover.atom, k === "." ? 1 : 3));
    // All typed labels use the same field and commit only on Return (or leaving the field).
    if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); return labelBox(hover.atom, k); }
    if (/^[3-8]$/.test(k)) return commit(E.insertRing(doc, +k, false, { atom: hover.atom }));
  }
  if (hover.bond !== undefined && (k === "Enter" || /^[a-zA-Z]$/.test(k)) && !BOND_KEYS[k]) {
    const [a, b] = doc.bonds[hover.bond].atoms;
    const i = dist(pointer, atomPos(doc, a)) <= dist(pointer, atomPos(doc, b)) ? a : b;
    e.preventDefault();
    return labelBox(i, k === "Enter" ? undefined : k);
  }
  if (hover.bond !== undefined && BOND_KEYS[k]) return commit(E.setBondByKey(doc, hover.bond, BOND_KEYS[k]));
  if (hover.bond !== undefined && /^[4-8]$/.test(k)) return commit(E.insertRing(doc, +k, false, { bond: hover.bond }));
  // 1 away from a bond: the single bond tool.
  if (k === "1") return setTool({ kind: "bond", spec: { type: 1 } });
});

// ---- Clipboard: MOL/RXN text out (ChemDraw and others paste it); MOL, RXN or CDXML text in ----
addEventListener("copy", (e) => {
  if ((e.target as HTMLElement).closest?.("input,textarea")) return;
  const part = selection.size ? E.getSelectionAsMolecule(doc, selection) : doc;
  if (!part.atoms.length) return;
  e.preventDefault();
  e.clipboardData?.setData("text/plain", mdlOf(part));
});
// Cut: copied as above, then deleted.
addEventListener("cut", (e) => {
  if ((e.target as HTMLElement).closest?.("input,textarea") || readOnly || !(selection.size || items.size)) return;
  const part = selection.size ? E.getSelectionAsMolecule(doc, selection) : undefined;
  e.preventDefault();
  if (part?.atoms.length) e.clipboardData?.setData("text/plain", mdlOf(part));
  const m = deleteSelection(doc);
  selection.clear(); items.clear();
  commit(m);
});
addEventListener("paste", (e) => {
  const text = e.clipboardData?.getData("text/xml") || e.clipboardData?.getData("text/plain");
  if ((e.target as HTMLElement).closest?.("input,textarea")) return;
  if (!text) return;
  e.preventDefault();
  try { say(""); addBeside(readText(text)); if (unreadable(doc).length) say(T("Marked red: labels that cannot be read.", "Rot markiert: nicht lesbare Beschriftungen.")); } catch (err) { say(T("Nothing to paste that VectorMol 2 can read.", "Die Zwischenablage enthält keine lesbare Struktur.") + " " + (err as Error).message); }
});
// A file dropped opens; a template dragged from the panel goes where it is dropped: onto an atom, a bond, or empty space,
// as a click with it would place it (its preview follows the pointer).
stage.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (!dragged || readOnly) return;
  const p = toDoc(e), atom = E.getAtomAt(doc, p, 0.3), bond = atom === undefined ? E.getBondAt(doc, p, 0.2) : undefined;
  const moved = Math.hypot(p[0] - pointer[0], p[1] - pointer[1]) > 0.05;
  pointer = p;
  if (atom !== hover.atom || bond !== hover.bond || (moved && atom === undefined && bond === undefined)) { hover = { atom, bond }; draw(); }
});
stage.addEventListener("drop", (e) => {
  e.preventDefault();
  if (dragged) {
    const t = dragged, p = toDoc(e), atom = E.getAtomAt(doc, p, 0.3), bond = atom === undefined ? E.getBondAt(doc, p, 0.2) : undefined;
    dragged = undefined;
    const at = atom !== undefined ? { atom } : bond !== undefined ? { bond } : { point: p };
    if (!readOnly) commit(inPlane(doc, at, (d) => E.attachTemplate(d, t, at)));
    svg.focus();
    return;
  }
  const f = e.dataTransfer?.files[0];
  if (f) void openFile(f);
});

// ---- Toolbar ----
// VectorMol 2's own icons (24 × 24, drawn as 1.6 px lines unless filled).
const ICON = {
  select: '<rect x="4.5" y="4.5" width="15" height="15" rx="2.5" stroke-dasharray="3.2 2.6"/>',
  lasso: '<path d="M6.5 14.2C4.9 13.2 4 11.8 4 10.2 4 7 7.6 4.5 12 4.5s8 2.5 8 5.7-3.6 5.7-8 5.7c-1.3 0-2.6-.2-3.7-.6" stroke-dasharray="2.6 2.2"/><path d="M8.3 15.1c-1.3.7-1.5 2.1-.6 2.9.8.7 2.2.6 2.5 1.8.2.7-.1 1.5-.7 1.9"/>',
  // An eraser of our own: a block tilted 45°, its top filled, its bottom an outline with rounded corners, on a line.
  erase: '<g transform="rotate(45 12 11)"><path d="M8.5 3.5h7v8h-7z" fill="currentColor"/><path d="M8.5 11.5h7v6a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2z"/></g><path d="M7.5 20.5h12"/>',
  single: '<path d="M4.5 18.5L19.5 5.5"/>',
  double: '<path d="M3.5 16L16.5 4.5M7.5 19.5L20.5 8"/>',
  triple: '<path d="M2.5 14L14 3.5M5.5 17.5L18 6M9.5 20.5L21 10"/>',
  wedge: '<path d="M4.5 19.5L17.2 4.2 20.2 7.2z" fill="currentColor" stroke-linejoin="round"/>',
  hash: '<path d="M5.5 18.5l.8.8M8 15.6l1.9 1.9M10.5 12.7l3 3M13 9.8l4.1 4.1M15.5 6.9l5.2 5.2"/>',
  chain: '<path d="M2.5 15.5l4.8-6.5 4.7 6.5 4.7-6.5 4.8 6.5"/><circle cx="2.5" cy="15.5" r="1.1" fill="currentColor"/>',
  arrow: '<path d="M3 12h14"/><path d="M21.5 12l-6.5 4V8z" fill="currentColor"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  // Clean Up: three sparkles, the large one drawn, the small ones filled (a tidy drawing, not a chemical sign).
  clean: '<path d="M10 6.0Q10 13.5 17.5 13.5Q10 13.5 10 21.0Q10 13.5 2.5 13.5Q10 13.5 10 6.0Z" stroke-linejoin="round"/><path d="M18 2.3Q18 5.5 21.2 5.5Q18 5.5 18 8.7Q18 5.5 14.8 5.5Q18 5.5 18 2.3ZM19 15.3Q19 17.5 21.2 17.5Q19 17.5 19 19.7Q19 17.5 16.8 17.5Q19 17.5 19 15.3Z" fill="currentColor" stroke-width="0.8" stroke-linejoin="round"/>',
  undo: '<path d="M8.5 13.5L4 9l4.5-4.5"/><path d="M4.5 9H14a5.5 5.5 0 010 11h-3.5"/>',
  redo: '<path d="M15.5 13.5L20 9l-4.5-4.5"/><path d="M19.5 9H10a5.5 5.5 0 000 11h3.5"/>',
  open: '<path d="M3.5 18.5V6.5a1.5 1.5 0 011.5-1.5h4.2l2 2H19a1.5 1.5 0 011.5 1.5v1.5"/><path d="M3.5 18.5l2.6-7.2a1.5 1.5 0 011.4-1h13.3l-2.7 8.2z"/>',
  save: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5 4.5-4.5"/><path d="M4.5 15.5v3.5h15v-3.5"/>',
  clear: '<path d="M6 3.5h8l4.5 4.5v12.5H6z"/><path d="M14 3.5V8h4.5"/>',
  fit: '<path d="M4 9.5V4h5.5M20 9.5V4h-5.5M4 14.5V20h5.5M20 14.5V20h-5.5"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
  web: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M5 7.5h14M5 16.5h14M12 3.5c-2.3 2.5-3.3 5.3-3.3 8.5s1 6 3.3 8.5M12 3.5c2.3 2.5 3.3 5.3 3.3 8.5s-1 6-3.3 8.5"/>',
  hotspot: '<circle cx="12" cy="12" r="2.5" fill="currentColor"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  settings: '<path d="M10.3 3.5h3.4l.5 2.4 1.6.9 2.3-.8 1.7 2.9-1.8 1.6v1.9l1.8 1.6-1.7 2.9-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8L4.2 15.4l1.8-1.6v-1.9L4.2 10.4l1.7-2.9 2.3.8 1.6-.9z"/><circle cx="12" cy="12" r="2.8"/>',
  templates: '<path d="M8 3.5l4 2.3v4.6L8 12.7 4 10.4V5.8z"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><path d="M17 13.5v7M13.5 17h7"/>',
  wavy: '<path d="M4 20c1.8-.4 1.6-3 3.2-3.5s2.6 1.3 3.8-.2-.4-3.2 1-4.4 2.7.6 3.9-.8-.3-3.3 1.2-4.4 2.4.3 3.4-1.7"/>',
  any: '<path d="M4.5 18.5L19.5 5.5" stroke-dasharray="3 2.6"/>',
  bracket: '<path d="M7.5 4h-3v15h3M14.5 4h3v15h-3"/><path d="M19.2 22v-2.6m0 .9c.3-.6.8-.9 1.3-.9.6 0 1 .4 1 1.1V22" stroke-width="1.3"/>',
  // Group: an R in a lasso (the selection becomes a superatom).
  group: '<path d="M6.5 15.4C4.6 14.2 3.5 12.4 3.5 10.5 3.5 6.9 7.3 4 12 4s8.5 2.9 8.5 6.5-3.8 6.5-8.5 6.5c-1.3 0-2.6-.2-3.7-.6" stroke-dasharray="2.6 2.2"/><path d="M8.3 16.4c-1.3.7-1.5 2.1-.6 2.9.8.7 2.2.6 2.5 1.8.2.7-.1 1.5-.7 1.9"/><path d="M10 14V7.2h2.6a1.9 1.9 0 0 1 0 3.8H10M12.3 11l2.3 3" stroke-width="1.8" stroke-linejoin="round"/>',
  ungroup: '<circle cx="7" cy="12" r="1.8"/><circle cx="17" cy="12" r="1.8"/><path d="M8.8 12h1.6M13.6 12h1.6"/><path d="M3.5 7V5.5h4M20.5 7V5.5h-4M3.5 17v1.5h4M20.5 17v1.5h-4"/>',
};
// A ring icon: a regular polygon with a corner at the top; benzene with its three double bonds drawn inside.
const corners = (n: number, r: number) => Array.from({ length: n }, (_, k) => { const a = (2 * Math.PI * k) / n - Math.PI / 2; return [12 + r * Math.cos(a), 12 + r * Math.sin(a)]; });
const poly = (n: number) => `<polygon points="${corners(n, 8.5).map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ")}" stroke-linejoin="round"/>`;
const benzene = poly(6) + corners(6, 5.6).flatMap((q, k, all) => (k % 2 ? [] : [`<path d="M${q[0].toFixed(1)} ${q[1].toFixed(1)}L${all[(k + 1) % 6][0].toFixed(1)} ${all[(k + 1) % 6][1].toFixed(1)}"/>`])).join("");
// A heteroarene's icon, in the ring icons' style: its ring with a gap at each heteroatom and the atom's letter there, and
// its double bonds inside (edge k runs from corner k to corner k+1, corner 0 at the top).
function heteroIcon(n: number, hetero: Record<number, string>, doubles: number[]): string {
  const outer = corners(n, 8.5), inner = corners(n, 5.6), f = (v: number) => v.toFixed(1);
  const cut = (a: number[], b: number[], ka: number, kb: number, gap: number) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d], s0 = hetero[ka] ? gap : 0, s1 = hetero[kb] ? gap : 0;
    return `<path d="M${f(a[0] + u[0] * s0)} ${f(a[1] + u[1] * s0)}L${f(b[0] - u[0] * s1)} ${f(b[1] - u[1] * s1)}"/>`;
  };
  const edges = outer.map((q, k) => cut(q, outer[(k + 1) % n], k, (k + 1) % n, 3.4)).join("");
  const dbl = doubles.map((k) => cut(inner[k], inner[(k + 1) % n], k, (k + 1) % n, 1.6)).join("");
  const letters = Object.entries(hetero).map(([k, el]) => `<text x="${f(outer[+k][0])}" y="${f(outer[+k][1])}" text-anchor="middle" dominant-baseline="central" font-size="7.5" font-family="Arial, Helvetica, sans-serif" fill="currentColor" stroke="none">${el}</text>`).join("");
  return edges + dbl + letters;
}
// The heteroarenes of the ring strip (setting toolStrip), each the library's template of that name (English).
const HETEROARENES: { name: string; de: string; icon: string }[] = [
  { name: "Pyridine", de: "Pyridin", icon: heteroIcon(6, { 0: "N" }, [1, 3, 5]) },
  { name: "Pyrimidine", de: "Pyrimidin", icon: heteroIcon(6, { 0: "N", 2: "N" }, [1, 3, 5]) },
  { name: "Pyrazine", de: "Pyrazin", icon: heteroIcon(6, { 0: "N", 3: "N" }, [0, 2, 4]) },
  { name: "Pyrrole", de: "Pyrrol", icon: heteroIcon(5, { 0: "N" }, [1, 3]) },
  { name: "Furan", de: "Furan", icon: heteroIcon(5, { 0: "O" }, [1, 3]) },
  { name: "Thiophene", de: "Thiophen", icon: heteroIcon(5, { 0: "S" }, [1, 3]) },
  { name: "Imidazole", de: "Imidazol", icon: heteroIcon(5, { 0: "N", 2: "N" }, [1, 3]) },
  { name: "Pyrazole", de: "Pyrazol", icon: heteroIcon(5, { 0: "N", 1: "N" }, [1, 3]) },
  { name: "Oxazole", de: "Oxazol", icon: heteroIcon(5, { 0: "O", 2: "N" }, [1, 3]) },
  { name: "Thiazole", de: "Thiazol", icon: heteroIcon(5, { 0: "S", 2: "N" }, [1, 3]) },
];

const bar = document.getElementById("bar")!;
const toolButtons: { b: HTMLButtonElement; is: (t: Tool) => boolean }[] = [];
function button(label: string, icon: string | undefined, run: () => void, cls = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  if (cls) b.className = cls;
  if (icon) b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`; // our own constant markup
  else b.textContent = label;
  b.addEventListener("click", () => run()); // not the click event as run's first argument (fit's max)
  bar.appendChild(b);
  return b;
}
function toolButton(label: string, icon: string | undefined, t: Tool, is: (x: Tool) => boolean, cls = "", text?: string) {
  const b = button(label, icon, () => setTool(t), cls);
  if (text) b.textContent = text;
  b.setAttribute("aria-pressed", "false");
  toolButtons.push({ b, is });
  return b;
}
const sep = () => bar.appendChild(Object.assign(document.createElement("span"), { className: "sep" }));
// The element buttons take the atom colours when coloured atoms are on.
function colourButtons() {
  for (const b of document.querySelectorAll<HTMLButtonElement>("#bar button.el")) {
    const c = settings.colourAtoms ? colourOf(b.textContent ?? "") : undefined;
    b.style.color = c ?? "";
  }
}
// A bond tool then an element: the bond tool keeps going, each new bond ending on that element (single bond and F, four
// clicks on B: BF4-). The element again, C, or a bond button takes it off.
// A charge or a radical put on atoms at once (the selected ones): each charge one more; the radical on all, or off all
// when each has it already.
function markAtoms(ids: number[], t: { kind: "charge"; d: number } | { kind: "radical"; r?: number }) {
  let m = doc;
  if (t.kind === "charge") for (const i of ids) m = E.changeCharge(m, i, t.d);
  else {
    const r = t.r ?? 1, off = ids.every((i) => doc.atoms[i]?.radical === r), set = new Set(ids);
    m = { ...m, atoms: m.atoms.map((a, i) => { if (!set.has(i)) return a; const { radical: _, ...rest } = a; return off ? rest : { ...rest, radical: r }; }) };
  }
  commit(m, true);
}
// Escape, wherever the focus is (the drawing, the atom field, a toolbar button): everything back to the start. The
// reaction marks, a template, the mark on a new bond end, the selection, the atom field and the hint go, and Single
// Bond is the tool, as when the editor opens. A label being typed (its own field) is only left, as before.
function resetTools() {
  if (space) { space = false; selectIcon(); } // Escape ends Select in 3D: the box (or lasso) again
  marks = { join: [], leave: [] };
  pendingByproduct = false;
  target = undefined;
  selection.clear();
  items.clear();
  field.value = "";
  field.classList.remove("bad");
  showField();
  toolMenu.hidden = true;
  say("");
  setTool({ kind: "bond", spec: { type: 1 } });
  svg.focus();
}
// alone: the atom field's own change, which takes the Atom tool on its own (the bond tool off).
function setTool(t: Tool, alone = false) {
  // The charge and radical tools taken with atoms selected act on them at once, as the keys do.
  if ((t.kind === "charge" || t.kind === "radical") && selection.size) markAtoms([...selection], t);
  if (t.kind === "element" && tool.kind === "bond" && !alone) t = { kind: "bond", spec: tool.spec, ...(tool.any ? { any: true } : {}), ...(t.label !== "C" && t.label !== tool.end ? { end: t.label } : {}) };
  // A bond taken while the atom field holds an atom: its new bonds end on it.
  const own = fieldLabel();
  if (t.kind === "bond" && t.end === undefined && own) t = { ...t, end: own };
  if (t.kind !== "select" && t.kind !== "hapto") { selection.clear(); items.clear(); } // the η tool takes the selected atoms
  if (t.kind !== "arrow") marks = { join: [], leave: [] };
  if (tool.kind === "template" && t.kind !== "template") say(""); // "cod: click an atom …" ends with the template
  tool = t;
  if (t.kind !== "template") showCursorTemplate();
  for (const f of choiceFollows) f(t);
  for (const { b, is } of toolButtons) b.setAttribute("aria-pressed", String(is(t)));
  document.querySelector(".elfield")?.classList.toggle("on", (t.kind === "element" && t.label !== "C") || (t.kind === "bond" && !!t.end));
  showStrip();
  draw();
}
const sameBond = (s: BondSpec) => (t: Tool) => t.kind === "bond" && t.spec.type === s.type && (t.spec.stereo ?? 0) === (s.stereo ?? 0);

// In the lab journal the editor opens empty or with the journal's structure, and hands it back; a file is rarely opened
// there (drag and drop or paste still work), but MOL export is wanted now and then.
// Each button's key, for putting the toolbar in its order once it is built (arrangeBar).
const mark = (k: string) => { (bar.lastElementChild as HTMLElement).dataset.k = k; };
if (!EMBEDDED) {
  button(T("New", "Neu"), ICON.clear, () => { commit({ atoms: [], bonds: [] }); fit(); });
  mark("new");
  button(T("Open MOL, RXN, SDF, CDX, CDXML, SKC", "Öffnen: MOL, RXN, SDF, CDX, CDXML, SKC"), ICON.open, () => (document.getElementById("file") as HTMLInputElement).click());
  mark("open");
}
button(T("Export as MOL/RXN file", "Als MOL/RXN-Datei exportieren"), ICON.save, () => saveFile());
mark("export");
sep();
button(T("Undo", "Rückgängig"), ICON.undo, () => step(undos, redos));
mark("undo");
button(T("Redo", "Wiederholen"), ICON.redo, () => step(redos, undos));
mark("redo");
sep();
toolButton(T("Select", "Auswählen"), ICON.select, { kind: "select" }, (t) => t.kind === "select");
mark("select");
// The Select tool's button shows a box or a lasso, as the settings choose.
const selectButton = toolButtons[toolButtons.length - 1].b;
function selectIcon() {
  selectButton.innerHTML = space ? `<span class="glyph">3D</span>` : `<svg viewBox="0 0 24 24" aria-hidden="true">${settings.lasso ? ICON.lasso : ICON.select}</svg>`; // our own constant markup
  const label = space ? T("Select in 3D", "Auswählen in 3D") : settings.lasso ? T("Select (lasso)", "Auswählen (Lasso)") : T("Select", "Auswählen");
  if (space) {
    selectButton.title = label + T(": drag turns in space (the selection, the molecule pressed, or all) · Shift+drag: move · Ctrl+drag: select in a frame · click: select",
      ": Ziehen dreht im Raum (die Auswahl, das angeklickte Molekül oder alles) · Umschalt+Ziehen: verschieben · Strg+Ziehen: im Rahmen auswählen · Klick: auswählen");
    selectButton.setAttribute("aria-label", label);
    return;
  }
  // The tooltip says what a click does, so Ctrl+click (the whole molecule) is found.
  selectButton.title = label + T(": click an atom or bond · Ctrl+click: the whole molecule · drag: all in the frame · Shift: add to the selection",
    ": Atom oder Bindung anklicken · Strg+Klick: das ganze Molekül · Ziehen: alles im Rahmen · Umschalt: zur Auswahl hinzu");
  selectButton.setAttribute("aria-label", label);
}
selectIcon();
function setLasso(on: boolean) {
  settings.lasso = on;
  space = false;
  saveSettings();
  selectIcon();
  setTool({ kind: "select" });
}

// Buttons with a choice behind them (Select: box or lasso; the bonds; charges and radical; groups): hold the button
// (half a second) or right-click it, and pick from the small menu. A short click takes what the button shows; on a
// tool button that is already on, a short click opens the menu.
// An item with a column (1, 2, ...) puts the menu in columns, each item showing only its text.
type MenuItem = { text: string; icon?: string; glyph?: string; checked?: boolean; col?: number; colour?: string; run: () => void };
const toolMenu = Object.assign(document.createElement("div"), { className: "toolmenu", hidden: true });
toolMenu.setAttribute("role", "menu");
document.body.appendChild(toolMenu);
let menuOwner: HTMLButtonElement | undefined;
// focus: the menu takes the keyboard focus (not when it opens under the atom field, which keeps it for typing).
function openMenu(owner: HTMLButtonElement, name: string, list: MenuItem[], focus = true) {
  toolMenu.setAttribute("aria-label", name);
  const cols = list.some((it) => it.col), rows = new Map<number, number>();
  toolMenu.classList.toggle("cols", cols);
  toolMenu.replaceChildren(...list.map((it) => {
    const b = Object.assign(document.createElement("button"), { type: "button" });
    b.setAttribute("role", it.checked === undefined ? "menuitem" : "menuitemradio");
    if (it.checked !== undefined) b.setAttribute("aria-checked", String(it.checked));
    if (it.colour) b.style.color = it.colour;
    if (cols) {
      const c = it.col ?? 1, r = (rows.get(c) ?? 0) + 1;
      rows.set(c, r);
      b.style.gridColumn = String(c);
      b.style.gridRow = String(r);
      b.dataset.col = String(c);
      b.dataset.row = String(r);
    } else if (it.icon) b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${it.icon}</svg>`; // our own constant markup
    else b.append(Object.assign(document.createElement("span"), { className: "glyph", textContent: it.glyph ?? "" }));
    b.append(it.text);
    b.addEventListener("click", () => { toolMenu.hidden = true; it.run(); svg.focus(); });
    return b;
  }));
  const r = owner.getBoundingClientRect();
  toolMenu.style.left = `${r.left}px`;
  toolMenu.style.top = `${r.bottom + 4}px`;
  toolMenu.hidden = false;
  menuOwner = owner;
  if (focus) ((toolMenu.querySelector('[aria-checked="true"]') ?? toolMenu.querySelector("button")) as HTMLButtonElement | null)?.focus();
}
// clickOpens: whether a short click opens the menu instead of the button's own action; by default when the button's
// tool is already on.
function withMenu(b: HTMLButtonElement, name: string, list: () => MenuItem[], clickOpens = () => b.getAttribute("aria-pressed") === "true") {
  let timer: number | undefined, held = false;
  b.classList.add("more"); // a small corner mark: the button has a choice behind it
  b.setAttribute("aria-haspopup", "menu");
  b.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; held = false; timer = window.setTimeout(() => { held = true; openMenu(b, name, list()); }, 450); });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) b.addEventListener(ev, () => clearTimeout(timer));
  // After a hold has opened the menu, the click that ends it does not also count as a click on the button. A short
  // click on a button whose choice is already made opens (or closes) its menu, as a drop-down would: users expect that.
  b.addEventListener("click", (e) => {
    if (held) { held = false; e.stopImmediatePropagation(); return; }
    if (!clickOpens() || settings.toolStrip) return; // with the tool strip its choices are there
    e.stopImmediatePropagation();
    if (!toolMenu.hidden && menuOwner === b) { toolMenu.hidden = true; return; }
    openMenu(b, name, list());
  }, { capture: true });
  // With the tool strip (setting toolStrip), a button with no tool strip of its own (Clean up) shows its choices there
  // after its click, even two.
  b.addEventListener("click", () => {
    if (!settings.toolStrip || stripSources.some((x) => x.b === b)) return;
    showStrip({ b, items: () => list().map((it) => ({ label: it.text, icon: it.icon, glyph: it.glyph, checked: !!it.checked, run: it.run })) });
  });
  b.addEventListener("contextmenu", (e) => { e.preventDefault(); openMenu(b, name, list()); });
}
toolMenu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { toolMenu.hidden = true; menuOwner?.focus(); }
  if (toolMenu.classList.contains("cols") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    // Across the columns: the item in the same row of the next column (or the last one it has).
    e.preventDefault();
    const at = document.activeElement as HTMLElement, c = Number(at.dataset.col) + (e.key === "ArrowRight" ? 1 : -1), r = Number(at.dataset.row);
    const there = [...toolMenu.querySelectorAll("button")].filter((b) => Number(b.dataset.col) === c);
    (there.find((b) => Number(b.dataset.row) === r) ?? there[there.length - 1])?.focus();
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const bs = [...toolMenu.querySelectorAll("button")], n = bs.indexOf(document.activeElement as HTMLButtonElement); bs[(n + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length]?.focus(); }
});
addEventListener("pointerdown", (e) => { if (!toolMenu.hidden && !toolMenu.contains(e.target as Node) && !menuOwner?.contains(e.target as Node)) toolMenu.hidden = true; }, true);
function setSpace() {
  space = true;
  selectIcon();
  setTool({ kind: "select" });
  say(T("Select in 3D: drag turns in space, Shift+drag moves, Ctrl+drag selects in a frame.", "Auswählen in 3D: Ziehen dreht im Raum, Umschalt+Ziehen verschiebt, Strg+Ziehen wählt im Rahmen aus."));
}
const selectChoices = (): MenuItem[] => [
  ...([[false, T("Box", "Rechteck"), ICON.select], [true, "Lasso", ICON.lasso]] as const).map(([on, text, icon]) => ({ text, icon, checked: !space && settings.lasso === on, run: () => setLasso(on) })),
  { text: T("3D: turn and move in space", "3D: im Raum drehen und verschieben"), glyph: "3D", checked: space, run: setSpace },
];
withMenu(selectButton, T("Selection", "Auswahl"), selectChoices);
stripSources.push({ b: selectButton, is: (t) => t.kind === "select", items: () => selectChoices().map((x) => ({ ...x, checked: !!x.checked, label: x.text })) });
// A button that shows one of several tools (the last one picked) and offers the others in its menu.
const choiceFollows: ((t: Tool) => void)[] = [];
type ToolChoice = { label: string; icon?: string; glyph?: string; tool: Tool };
function choiceButton(name: string, choices: ToolChoice[], key: "bond" | "mark" | "ring", matches: (c: ToolChoice, t: Tool) => boolean, cls = "") {
  const pick = () => choices[settings[key]] ?? choices[0];
  const b = button(name, undefined, () => setTool(pick().tool), cls);
  const show = () => {
    const c = pick();
    b.title = c.label;
    b.setAttribute("aria-label", c.label);
    if (c.icon) b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${c.icon}</svg>`; // our own constant markup
    else b.textContent = c.glyph ?? "";
  };
  b.setAttribute("aria-pressed", "false");
  toolButtons.push({ b, is: (t) => choices.some((c) => matches(c, t)) });
  // A tool taken another way (a key, a bond button's element) that this button offers becomes the one it shows.
  choiceFollows.push((t) => { const n = choices.findIndex((c) => matches(c, t)); if (n >= 0 && n !== settings[key]) { settings[key] = n; saveSettings(); show(); } });
  const items = () => choices.map((c, n) => ({ text: c.label, icon: c.icon, glyph: c.glyph, checked: n === settings[key], run: () => { settings[key] = n; saveSettings(); show(); setTool(c.tool); } }));
  withMenu(b, name, items);
  stripSources.push({ b, is: (t) => choices.some((c) => matches(c, t)), items: () => items().map((x, n) => ({ ...x, label: x.text, checked: matches(choices[n], tool) })) });
  show();
  return b;
}
// The atom field: empty for carbon, showing "Atom/group"; an element or label typed in
// it (N, Pd, OMe, CO2Et) is the Atom tool on its own: a click on an atom makes it that, a click on empty space puts one
// there. A bond button then takes the bond tool again, its new bonds ending on the field's atom (single bond and F,
// four clicks on B: BF4-). A hold (or right-click) lists the common atoms and groups. Escape empties it.
const ATOM_LIST = ["C", "H", "N", "O", "S", "P", "F", "Cl", "Br", "I", "B", "Si"];
const GROUP_LIST = ["tBu", "Ph", "OMe", "COOH", "CHO", "Ac", "CN", "NO2", "OTf", "Ts", "Boc", "TMS"];
const field = Object.assign(document.createElement("input"), { className: "elfield", placeholder: T("Atom/group", "Atom/Rest"), maxLength: 30, spellcheck: false });
field.title = T("Atom or group (N, Pd, OMe, CO2Et, Ph): type it, then click atoms or empty space; a bond button then draws bonds ending on it. Hold it, or click it again, for a list. Escape empties it.",
  "Atom oder Rest (N, Pd, OMe, CO2Et, Ph): eingeben, dann Atome oder leere Fläche anklicken; ein Bindungsknopf zeichnet danach Bindungen, die darauf enden. Lang drücken oder noch einmal anklicken für eine Liste. Escape leert es.");
field.setAttribute("aria-label", T("Atom or group", "Atom oder Rest"));
// The field's atom when it holds one other than carbon.
function fieldLabel(): string | undefined { const t = readLabel(field.value); return t && t !== "C" && knownLabel(t) ? t : undefined; }
function showField() {
  const t = fieldLabel(), c = t && settings.colourAtoms ? colourOf(t) : undefined;
  field.style.color = c ?? "";
}
function setField(label: string) {
  field.value = label === "C" ? "" : label;
  field.classList.remove("bad");
  showField();
  setTool({ kind: "element", label }, true);
}
field.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.stopPropagation(); resetTools(); return; }
  if (e.key !== "Enter") return;
  const t = readLabel(field.value);
  if (!t) { setField("C"); return; }
  field.value = t;
  if (!knownLabel(t)) { refuseLabel(t); field.classList.add("bad"); field.select(); return; }
  setField(t);
  say("");
  svg.focus();
});
// The field's atom is the tool as soon as it can be read (no Return needed), and again whenever the field is clicked.
const useField = () => {
  if (!field.value.trim()) return setTool({ kind: "element", label: "C" }, true);
  const t = readLabel(field.value);
  if (t && knownLabel(t)) setTool({ kind: "element", label: t }, true);
};
field.addEventListener("input", () => { field.classList.remove("bad"); say(""); showField(); useField(); });
field.addEventListener("focus", useField);
bar.appendChild(field);
mark("field");
{
  // A hold or right-click on the field: the common atoms, then the common groups. A click on the field when it
  // already has the focus opens the list too, leaving the focus in the field (typing closes the list).
  let timer: number | undefined, had = false, held = false;
  const name = T("Atoms and groups", "Atome und Reste"), owner = field as unknown as HTMLButtonElement;
  // The atoms on the left, the groups on the right.
  const item = (label: string, col: number) => ({ text: label, col, colour: col === 1 && settings.colourAtoms ? colourOf(label) : undefined, checked: (fieldLabel() ?? "C") === label, run: () => setField(label) });
  const list = () => [...ATOM_LIST.map((l) => item(l, 1)), ...GROUP_LIST.map((l) => item(l, 2))];
  field.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    had = document.activeElement === field;
    held = false;
    timer = window.setTimeout(() => { held = true; if (settings.toolStrip) inRow(); else openMenu(owner, name, list()); }, 450);
  });
  // With the tool strip (setting toolStrip): a click shows them in one row along the top instead.
  const inRow = () => showStrip({ b: field, row: true, items: () => list().map((it) => ({ label: it.text, glyph: it.text, colour: it.colour, checked: it.checked, run: it.run })) });
  field.addEventListener("click", () => {
    if (held) { held = false; return; }
    if (settings.toolStrip) { toolMenu.hidden = true; return inRow(); }
    if (!had) return;
    if (!toolMenu.hidden && menuOwner === owner) toolMenu.hidden = true;
    else openMenu(owner, name, list(), false);
  });
  const closeList = () => { if (menuOwner === owner) toolMenu.hidden = true; if (strip.classList.contains("field")) showStrip(); };
  field.addEventListener("input", closeList);
  field.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "Enter") closeList();
    // Down arrow: into the open list.
    if (e.key === "ArrowDown" && !toolMenu.hidden && menuOwner === owner) {
      e.preventDefault();
      ((toolMenu.querySelector('[aria-checked="true"]') ?? toolMenu.querySelector("button")) as HTMLButtonElement | null)?.focus();
    }
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) field.addEventListener(ev, () => clearTimeout(timer));
  field.addEventListener("contextmenu", (e) => { e.preventDefault(); if (settings.toolStrip) inRow(); else openMenu(owner, name, list()); });
  // The row goes when the drawing is clicked (the tool's own strip, if any, comes back).
  svg.addEventListener("pointerdown", () => { if (strip.classList.contains("field")) showStrip(); });
}
toolButton(T("Erase", "Löschen"), ICON.erase, { kind: "erase" }, (t) => t.kind === "erase");
toolButtons[toolButtons.length - 1].b.title = T("Erase: click an atom, bond, arrow or text · drag: all in the frame", "Löschen: Atom, Bindung, Pfeil oder Text anklicken · Ziehen: alles im Rahmen");
mark("erase");
sep();
// The bonds on one button, as VectorMol's bond menu: hold it or right-click it for the others.
const BOND_CHOICES: ToolChoice[] = [
  { label: T("Single bond", "Einfachbindung"), icon: ICON.single, tool: { kind: "bond", spec: { type: 1 } } },
  { label: T("Double bond", "Doppelbindung"), icon: ICON.double, tool: { kind: "bond", spec: { type: 2 } } },
  { label: T("Triple bond", "Dreifachbindung"), icon: ICON.triple, tool: { kind: "bond", spec: { type: 3 } } },
  { label: T("Wedge bond", "Keilbindung"), icon: ICON.wedge, tool: { kind: "bond", spec: { type: 1, stereo: 1 } } },
  { label: T("Hashed wedge bond", "Gestrichelte Keilbindung"), icon: ICON.hash, tool: { kind: "bond", spec: { type: 1, stereo: 6 } } },
  { label: T("Wavy bond (stereo unknown)", "Wellenbindung (Stereo unbekannt)"), icon: ICON.wavy, tool: { kind: "bond", spec: { type: 1, display: "wavy" } } },
  { label: T("Any bond (coordinative, unknown)", "Beliebige Bindung (koordinativ, unbekannt)"), icon: ICON.any, tool: { kind: "bond", spec: { type: 1 }, any: true } },
  { label: T("η bond (π complex)", "η-Bindung (π-Komplex)"), glyph: "η", tool: { kind: "hapto" } },
];
const sameBondTool = (c: ToolChoice, t: Tool) => (c.tool.kind === "hapto" && t.kind === "hapto") || (c.tool.kind === "bond" && t.kind === "bond" && sameBond(c.tool.spec)(t) && (t.spec.display ?? "") === (c.tool.spec.display ?? "") && !!t.any === !!c.tool.any);
choiceButton(T("Bonds", "Bindungen"), BOND_CHOICES, "bond", sameBondTool);
mark("bond");
toolButton(T("Chain", "Kette"), ICON.chain, { kind: "chain" }, (t) => t.kind === "chain");
mark("chain");
sep();
// The rings on one button: benzene, then 3- to 8-membered rings; hold it or right-click it for the others.
const RING_CHOICES: ToolChoice[] = [
  { label: T("Benzene", "Benzol"), icon: benzene, tool: { kind: "ring", n: 6, aromatic: true } },
  ...[3, 4, 5, 6, 7, 8].map((n): ToolChoice => ({ label: T(`${n}-membered ring`, `${n}-Ring`), icon: poly(n), tool: { kind: "ring", n, aromatic: false } })),
];
const ringButton = choiceButton(T("Rings", "Ringe"), RING_CHOICES, "ring", (c, t) => c.tool.kind === "ring" && t.kind === "ring" && c.tool.n === t.n && c.tool.aromatic === t.aromatic);
mark("ring");
const templateButton = button(T("Templates", "Vorlagen"), ICON.templates, () => templateClick());
mark("templates");
templateButton.setAttribute("aria-haspopup", "dialog");
toolButtons.push({ b: templateButton, is: (t) => t.kind === "template" });
sep();
// Charges and the radical on one button.
const MARK_CHOICES: ToolChoice[] = [
  { label: T("Positive charge (+ key)", "Positive Ladung (Taste +)"), glyph: "⊕", tool: { kind: "charge", d: 1 } },
  { label: T("Negative charge (− key)", "Negative Ladung (Taste −)"), glyph: "⊖", tool: { kind: "charge", d: -1 } },
  { label: T("Radical (. key; : for a carbene)", "Radikal (Taste .; : für ein Carben)"), glyph: "•", tool: { kind: "radical" } },
];
choiceButton(T("Charges and radical", "Ladungen und Radikal"), MARK_CHOICES, "mark", (c, t) => c.tool.kind === t.kind && (t.kind !== "charge" || (c.tool.kind === "charge" && Math.sign(c.tool.d) === Math.sign(t.d))), "el");
mark("charges");
sep();
toolButton(T("Repeat unit: drag brackets round it, or click a structure (n for a polymer, a number for an oligomer)", "Wiederholungseinheit: Klammern darum ziehen oder Struktur anklicken (n für ein Polymer, eine Zahl für ein Oligomer)"), ICON.bracket, { kind: "bracket" }, (t) => t.kind === "bracket");
mark("bracket");
// Shown or not as the settings choose.
// Group: a tool (a lasso round the atoms, then their name); with atoms already selected, it groups them at once.
// Its menu (hold the button, right-click, or click it when it is on) also ungroups.
function groupTool() {
  if ([...selection].filter((i) => doc.atoms[i]).length >= 2) return groupSelection();
  setTool({ kind: "group" });
  say(T("Group: draw a lasso round the atoms of the group (for a chelating ligand its backbone is enough), then name it.", "Gruppieren: ein Lasso um die Atome der Gruppe ziehen (bei einem Chelatliganden genügt sein Rückgrat), dann benennen."));
}
const groupButton = button(T("Group as a superatom, R: draw a lasso round the atoms (Ctrl+G groups the selection)", "Als Superatom gruppieren, R: Lasso um die Atome ziehen (Strg+G gruppiert die Auswahl)"), ICON.group, groupTool);
// The tool strip while Group or Ungroup is the tool: both.
stripSources.push({ b: groupButton, is: (t) => t.kind === "group" || t.kind === "ungroup", items: () => [
  { label: T("Group", "Gruppieren"), icon: ICON.group, checked: tool.kind === "group", run: groupTool },
  { label: T("Ungroup", "Gruppierung aufheben"), icon: ICON.ungroup, checked: tool.kind === "ungroup", run: ungroup },
] });
groupButton.setAttribute("aria-pressed", "false");
toolButtons.push({ b: groupButton, is: (t) => t.kind === "group" || t.kind === "ungroup" });
mark("group");
withMenu(groupButton, T("Groups", "Gruppen"), () => [
  { text: T("Group the selection (Ctrl+G)", "Auswahl gruppieren (Strg+G)"), icon: ICON.group, run: groupSelection },
  { text: T("Ungroup (Ctrl+Shift+G)", "Gruppierung aufheben (Strg+Umschalt+G)"), icon: ICON.ungroup, run: ungroup },
]);

if (MODE !== "mol") {
  sep();
  toolButton(T("Reaction arrow", "Reaktionspfeil"), ICON.arrow, { kind: "arrow" }, (t) => t.kind === "arrow");
  mark("arrow");
  toolButton(T("Plus sign", "Pluszeichen"), ICON.plus, { kind: "plus" }, (t) => t.kind === "plus");
  mark("plus");
}
if (MODE === "tmpl") { toolButton(T("Attachment point of the template", "Anknüpfungspunkt der Vorlage"), ICON.hotspot, { kind: "hotspot" }, (t) => t.kind === "hotspot"); mark("hotspot"); }
sep();
// Clean Up: a click cleans up flat (2D); its menu (hold, or right-click) also cleans up in 3D.
const cleanFlat = () => { try { commit(cleanAll(doc)); } catch (e) { say((e as Error).message); } };
const cleanSpace = () => { try { commit(cleanAll3d(doc)); say(T("Cleaned up in 3D: Ctrl and the round arrow turn it in space.", "Räumlich (3D) aufgeräumt: Strg und der runde Pfeil drehen es im Raum.")); } catch (e) { say((e as Error).message); } };
const cleanButton = button(T("Clean up structure (hold for 3D)", "Struktur aufräumen (halten für 3D)"), ICON.clean, cleanFlat);
mark("clean");
withMenu(cleanButton, T("Clean up", "Aufräumen"), () => [
  { text: T("Clean up in 2D (flat)", "Flach (2D) aufräumen"), icon: ICON.clean, run: cleanFlat },
  { text: T("Clean up in 3D (the selection, or all)", "Räumlich (3D) aufräumen (die Auswahl oder alles)"), glyph: "3D", run: cleanSpace },
], () => false);
button(T("Fit to window", "An Fenster anpassen"), ICON.fit, fit);
mark("fit");
// Info and help, with the credits: the ? button at the end of the toolbar, or the ? key.
let info: HTMLDialogElement | undefined;
const openInfo = () => {
  info ??= infoDialog(DE, () => settings.showHelpOnStartup, (show) => {
    settings.showHelpOnStartup = show;
    saveSettings();
    if (!settingsPanel.hidden) buildSettings();
  });
  if (!info.open) info.showModal();
};
const settingsPanel = Object.assign(document.createElement("div"), { className: "tplpanel settings", hidden: true });
settingsPanel.setAttribute("role", "dialog");
settingsPanel.setAttribute("aria-label", T("Settings", "Einstellungen"));
document.body.appendChild(settingsPanel);
function buildSettings() {
  const check = Object.assign(document.createElement("input"), { type: "checkbox", checked: settings.colourAtoms, id: "set-colour" });
  check.addEventListener("change", () => { settings.colourAtoms = check.checked; saveSettings(); colourButtons(); showField(); draw(); });
  const colourRow = Object.assign(document.createElement("label"), { className: "setrow", htmlFor: "set-colour" });
  colourRow.append(check, T("Coloured atoms (O red, N blue …)", "Atome farbig (O rot, N blau …)"));
  const helpCheck = Object.assign(document.createElement("input"), { type: "checkbox", checked: settings.showHelpOnStartup, id: "set-startup-help" });
  helpCheck.addEventListener("change", () => { settings.showHelpOnStartup = helpCheck.checked; saveSettings(); });
  const helpRow = Object.assign(document.createElement("label"), { className: "setrow", htmlFor: helpCheck.id });
  helpRow.append(helpCheck, T("Show help on startup", "Hilfe beim Start anzeigen"));
  const option = (key: "templatePreview" | "expandR" | "depth" | "toolStrip", text: string, then: () => void) => {
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: settings[key], id: `set-${key}` });
    box.addEventListener("change", () => { settings[key] = box.checked; saveSettings(); then(); });
    const row = Object.assign(document.createElement("label"), { className: "setrow", htmlFor: box.id });
    row.append(box, text);
    return row;
  };
  const previewRow = option("templatePreview", T("Preview of templates and rings at the pointer", "Vorschau von Vorlagen und Ringen am Mauszeiger"), () => { showCursorTemplate(); draw(); });
  const repeatRow = option("expandR", T("Always expand R: residues handed on drawn out (off: Return switches a typed residue between label and drawn out)", "R immer ausschreiben: Reste ausgeschrieben übergeben (aus: Return wechselt einen getippten Rest zwischen Kürzel und ausgeschrieben)"), () => { residueToggle = undefined; });
  const stripRow = option("toolStrip", T("Choices of the tool along the top (all bonds, all rings, the last templates)", "Auswahl des Werkzeugs am oberen Rand (alle Bindungen, alle Ringe, die letzten Vorlagen)"), showStrip);
  const depthRow = option("depth", T("Depth for molecules turned in 3D: front bonds bold, rear ones grey", "Tiefe bei räumlich gedrehten Molekülen: vordere Bindungen fett, hintere grau"), draw);
  // Format handed on to the lab journal (handOn): chosen here, unless the lab journal sets it (?format=).
  const formatBox = Object.assign(document.createElement("fieldset"), { className: "setgroup" });
  formatBox.append(Object.assign(document.createElement("legend"), { textContent: T("Format for the lab journal", "Format für das Laborjournal") }));
  for (const [value, text] of [["v3000", T("V3000 (η and coordinative bonds as drawn; open enventory keeps them)", "V3000 (η- und koordinative Bindungen wie gezeichnet; open enventory behält sie)")], ["v2000", T("V2000 (every lab journal, also older ones)", "V2000 (jedes Laborjournal, auch ältere)")]] as const) {
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: "set-format", id: `set-format-${value}`, checked: handOnFormat() === value, disabled: !!hostFormat || !V3000_ALLOWED });
    radio.addEventListener("change", () => { if (radio.checked) { settings.mdlFormat = value; saveSettings(); } });
    const row = Object.assign(document.createElement("label"), { className: "setrow", htmlFor: radio.id });
    row.classList.toggle("off", value === "v3000" && !V3000_ALLOWED);
    row.append(radio, text);
    formatBox.append(row);
  }
  if (!V3000_ALLOWED) formatBox.append(Object.assign(document.createElement("p"), { className: "setnote", textContent: T("This lab journal takes V2000 only.", "Dieses Laborjournal nimmt nur V2000.") }));
  else if (hostFormat) formatBox.append(Object.assign(document.createElement("p"), { className: "setnote", textContent: T("Set by the lab journal.", "Vom Laborjournal festgelegt.") }));
  formatBox.append(Object.assign(document.createElement("p"), { className: "setnote", textContent: T("Both formats are read.", "Gelesen werden beide Formate.") }));
  settingsPanel.replaceChildren(Object.assign(document.createElement("h2"), { textContent: T("Settings", "Einstellungen") }), colourRow, helpRow, previewRow, repeatRow, stripRow, depthRow, formatBox);
}
let settingsButton: HTMLButtonElement | undefined;
function toggleSettings() {
  if (!settingsPanel.hidden) { settingsPanel.hidden = true; return; }
  buildSettings();
  const r = settingsButton!.getBoundingClientRect();
  settingsPanel.style.left = `${Math.max(8, r.right - 260)}px`;
  settingsPanel.style.top = `${r.bottom + 4}px`;
  settingsPanel.hidden = false;
}
addEventListener("pointerdown", (e) => { if (!settingsPanel.hidden && !settingsPanel.contains(e.target as Node) && !settingsButton?.contains(e.target as Node)) settingsPanel.hidden = true; }, true);
addEventListener("keydown", (e) => { if (e.key === "Escape") settingsPanel.hidden = true; });
// The toolbar in the order of the usual work: Select first, then draw (bonds, ring, chain), fetch (web search), name
// (atom or group), templates, correct (erase), then the reaction (plus sign, arrow); then the rest; settings and help at
// the right. Separators go
// between the groups; a group with none of its buttons here (no reaction tools for a structure, no web search) goes.
function arrangeBar() {
  const groups = [["select"], ["bond", "ring", "chain", "web", "field", "templates", "erase", "plus", "arrow"], ["charges"], ["bracket", "group", "hotspot"],
    ["clean", "fit"], ["undo", "redo"], ["new", "open", "export"], ["settings", "help"]];
  const byKey = new Map([...bar.children].flatMap((e) => ((e as HTMLElement).dataset.k ? [[(e as HTMLElement).dataset.k!, e]] : [])));
  for (const s of [...bar.querySelectorAll(".sep")]) s.remove();
  const rows = groups.map((g) => g.flatMap((k) => (byKey.has(k) ? [byKey.get(k)!] : []))).filter((g) => g.length);
  rows.forEach((g, n) => {
    if (n && n < rows.length - 1) bar.appendChild(Object.assign(document.createElement("span"), { className: "sep" }));
    for (const e of g) bar.appendChild(e);
  });
}
queueMicrotask(() => {
  settingsButton = button(T("Settings", "Einstellungen"), ICON.settings, toggleSettings, "gear");
  mark("settings");
  settingsButton.setAttribute("aria-haspopup", "dialog");
  const b = button(T("Info and help", "Info und Hilfe"), undefined, openInfo, "help");
  b.textContent = "?";
  mark("help");
  arrangeBar();
});

// ---- Web search: a name, trade name, CAS number or InChIKey, looked up at PubChem; a click adds the molecule ----
const webPanel = Object.assign(document.createElement("div"), { className: "tplpanel webpanel", hidden: true });
webPanel.setAttribute("role", "dialog");
webPanel.setAttribute("aria-label", T("Structures found on the web", "Im Web gefundene Strukturen"));
document.body.appendChild(webPanel);
const webField = Object.assign(document.createElement("input"), { className: "webfield", type: "search", maxLength: 200, spellcheck: false, placeholder: T("Name, CAS…", "Name, CAS…") });
webField.title = T("Look up a structure at PubChem by name, trade name, CAS number or InChIKey, then press Return. A lab journal code (GOZ-123) brings that entry's product from the lab journal.",
  "Struktur bei PubChem suchen: Name, Handelsname, CAS-Nummer oder InChIKey eingeben, dann Return. Ein Laborjournal-Code (GOZ-123) holt das Produkt dieses Eintrags aus dem Laborjournal.");
webField.setAttribute("aria-label", T("Search the web for a structure", "Struktur im Web suchen"));
const webNote = (text: string) => Object.assign(document.createElement("p"), { className: "webnote", textContent: text });
let asked = 0;
// A lab journal entry's code: three letters and a number (GOZ-123, GOZ 123, goz123). The lab journal answers it, through
// the function it sets on this window (README: labjournalSearch), with the product of that entry as a molfile.
const LAB_CODE = /^[A-Za-z]{3}[-\s]?\d+$/;
type LabSearch = (code: string) => Promise<string> | string;
async function labjournalSearch(code: string, mine: number) {
  const ask = (window as unknown as { labjournalSearch?: LabSearch }).labjournalSearch!;
  webPanel.replaceChildren(webNote(T(`Asking the lab journal for ${code}…`, `Frage das Laborjournal nach ${code} …`)));
  try {
    const text = String((await ask(code)) ?? "");
    if (mine !== asked) return;
    if (!text.trim()) return void webPanel.replaceChildren(webNote(T(`The lab journal has no structure for ${code}.`, `Das Laborjournal hat keine Struktur zu ${code}.`)));
    // Read as any file is: the editor's own reader, its size limit; scaled to the preset bond length without hydrogens.
    const mol = E.normaliseMolecule(withoutHydrogens(readText(text)));
    if (!mol.atoms.length) return void webPanel.replaceChildren(webNote(T(`The lab journal's answer for ${code} holds no structure.`, `Die Antwort des Laborjournals zu ${code} enthält keine Struktur.`)));
    webPanel.hidden = true;
    addBeside(mol);
    say(T(`${code} added from the lab journal.`, `${code} aus dem Laborjournal eingefügt.`));
    svg.focus();
  } catch (e) {
    if (mine !== asked) return;
    webPanel.replaceChildren(webNote(T(`The lab journal could not give ${code}: `, `Das Laborjournal konnte ${code} nicht liefern: `) + String((e as Error)?.message ?? e)));
  }
}
async function runWebSearch(term: string) {
  const t = term.trim();
  if (!t) return;
  const mine = ++asked, r = webField.getBoundingClientRect();
  webPanel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 560))}px`;
  webPanel.style.top = `${r.bottom + 4}px`;
  webPanel.hidden = false;
  // A lab journal code goes to the lab journal (when it offers the search), not to PubChem.
  if (LAB_CODE.test(t) && typeof (window as unknown as { labjournalSearch?: LabSearch }).labjournalSearch === "function") return labjournalSearch(t.toUpperCase(), mine);
  webPanel.replaceChildren(webNote(T(`Searching PubChem for “${t}”…`, `Suche bei PubChem nach „${t}“…`)));
  try {
    const hits = await webSearch(t);
    if (mine !== asked) return;
    if (!hits.length) {
      const names = await webSuggest(t).catch(() => [] as string[]);
      if (mine !== asked) return;
      const chips = Object.assign(document.createElement("div"), { className: "tabs" });
      for (const n of names) {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: n });
        b.addEventListener("click", () => { webField.value = n; void runWebSearch(n); });
        chips.appendChild(b);
      }
      // A lab journal code that could not go to the lab journal: say why, rather than only that PubChem lacks it.
      const lab = LAB_CODE.test(t) ? T(" This page offers no lab journal search (labjournalSearch is not set).", " Diese Seite bietet keine Laborjournal-Suche (labjournalSearch ist nicht gesetzt).") : "";
      webPanel.replaceChildren(webNote(T(`PubChem has no structure for “${t}”.`, `PubChem kennt keine Struktur für „${t}“.`) + lab + (names.length ? T(" Did you mean:", " Meinten Sie:") : "")), chips);
      return;
    }
    const grid = Object.assign(document.createElement("div"), { className: "grid" });
    for (const h of hits) {
      let mol: Molecule;
      // Scaled to the preset bond length once the hydrogens are gone: PubChem draws C–H bonds short, so scaling with
      // them in (as readMol does) left every other bond 1.6 times too long and the labels small beside it.
      try { mol = E.normaliseMolecule(withoutHydrogens(readMol(h.molfile))); } catch { continue; }
      const b = Object.assign(document.createElement("button"), { type: "button", className: "thumb", title: `${h.title} · ${h.formula} · PubChem CID ${h.cid}` });
      b.setAttribute("aria-label", `${h.title}, ${h.formula}`);
      const s = document.createElementNS(NS, "svg");
      s.setAttribute("aria-hidden", "true");
      const d = paint(mol, s), [x0, y0, x1, y1] = d.box, pad = 4;
      s.setAttribute("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
      b.append(s, Object.assign(document.createElement("span"), { textContent: h.title }), Object.assign(document.createElement("span"), { className: "formula", textContent: h.formula }));
      b.addEventListener("click", () => { addBeside(mol); webPanel.hidden = true; say(T(`${h.title} added (PubChem CID ${h.cid}).`, `${h.title} eingefügt (PubChem CID ${h.cid}).`)); svg.focus(); });
      grid.appendChild(b);
    }
    webPanel.replaceChildren(webNote(T("Click a structure to add it. Source: PubChem.", "Zum Einfügen anklicken. Quelle: PubChem.")), grid);
  } catch (e) {
    if (mine !== asked) return;
    webPanel.replaceChildren(webNote(T("PubChem cannot be reached. ", "PubChem ist nicht erreichbar. ") + ((e as Error).name === "AbortError" ? "" : (e as Error).message)));
  }
}
webField.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void runWebSearch(webField.value);
  if (e.key === "Escape") { webPanel.hidden = true; resetTools(); }
});
if (WEB) {
  sep();
  // The search: a globe that opens into its field while it has the focus (Return searches; no button).
  const wrap = Object.assign(document.createElement("span"), { className: "webwrap" });
  wrap.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON.web}</svg>`; // our own constant markup
  wrap.append(webField);
  // It opens leftwards over the toolbar, or rightwards where the window has no room on the left (the globe sits near the
  // left edge): never past the window's edge.
  webField.addEventListener("focus", () => { const r = wrap.getBoundingClientRect(); wrap.classList.toggle("right", r.right - 220 < 4); });
  bar.appendChild(wrap);
  mark("web");
}
addEventListener("pointerdown", (e) => { if (!webPanel.hidden && !webPanel.contains(e.target as Node) && e.target !== webField) webPanel.hidden = true; }, true);
setTool(tool);

// ---- Templates: the common structures (templates.json, loaded the first time the panel opens) and the lab journal's own ----
type Template = { name: string; mol: Molecule; also?: string };
const OWN = T("Own templates", "Eigene Vorlagen");
let library: { name: string; items: Template[] }[] | undefined, shownCategory = "";
const panel = Object.assign(document.createElement("div"), { className: "tplpanel", hidden: true });
panel.setAttribute("role", "dialog");
panel.setAttribute("aria-label", T("Templates", "Vorlagen"));
const tabs = Object.assign(document.createElement("div"), { className: "tabs" }), grid = Object.assign(document.createElement("div"), { className: "grid" });
const search = Object.assign(document.createElement("input"), { className: "search", type: "search", placeholder: T("Search templates", "Vorlagen suchen") });
search.setAttribute("aria-label", T("Search templates", "Vorlagen suchen"));
search.addEventListener("input", () => showCategory(shownCategory));
search.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePanel(); resetTools(); } });
panel.append(search, tabs, grid);
document.body.appendChild(panel);

const categories = () => [...(templates.length ? [{ name: OWN, items: templates }] : []), ...(library ?? [])];
// The template library, loaded when first wanted (it is large). arenes: its heteroarenes of the ring strip (HETEROARENES),
// with their icons.
let arenes: (Template & { icon: string; label: string })[] | undefined;
async function loadLibrary() {
  if (library) return;
  const { default: list } = (await import("./templates.json")) as unknown as { default: { en: string; de: string; items: Template[] }[] };
  library = list.map((c) => ({ name: DE ? c.de : c.en, items: c.items }));
  const all = list.flatMap((c) => c.items);
  arenes = HETEROARENES.flatMap((h) => { const t = all.find((x) => x.name === h.name); return t ? [{ ...t, icon: h.icon, label: T(h.name, h.de) }] : []; });
}
async function openPanel() {
  await loadLibrary();
  const r = templateButton.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 560))}px`;
  panel.style.top = `${r.bottom + 4}px`;
  panel.hidden = false;
  templateButton.setAttribute("aria-expanded", "true");
  showCategory(shownCategory || categories()[0].name);
  search.focus();
}
function closePanel() {
  panel.hidden = true;
  templateButton.setAttribute("aria-expanded", "false");
}
function showCategory(name: string) {
  shownCategory = name;
  const q = search.value.trim().toLowerCase();
  tabs.replaceChildren(...categories().map((c) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: c.name });
    b.setAttribute("aria-pressed", String(!q && c.name === name));
    b.addEventListener("click", () => { search.value = ""; showCategory(c.name); });
    return b;
  }));
  const items = q ? categories().flatMap((c) => c.items).filter((t) => `${t.name} ${t.also ?? ""}`.toLowerCase().includes(q)) : categories().find((c) => c.name === name)?.items ?? [];
  grid.replaceChildren(...items.slice(0, 120).map((t) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "thumb", title: t.name });
    b.setAttribute("aria-label", t.name);
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("aria-hidden", "true");
    const d = paint(t.mol, s);
    const [x0, y0, x1, y1] = d.box, pad = 4;
    s.setAttribute("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
    b.append(s, Object.assign(document.createElement("span"), { textContent: t.name }));
    b.addEventListener("click", () => { rememberTemplate(t); setTool({ kind: "template", mol: t.mol }); closePanel(); say(T(`${t.name}: click an atom, a bond or empty space.`, `${t.name}: auf ein Atom, eine Bindung oder freie Fläche klicken.`)); svg.focus(); });
    // Or dragged onto the drawing: the panel lets the pointer through to it meanwhile, and closes after the drop.
    b.draggable = true;
    b.addEventListener("dragstart", (e) => {
      rememberTemplate(t);
      dragged = t.mol;
      e.dataTransfer?.setData("text/plain", t.name);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
      requestAnimationFrame(() => panel.classList.add("dragging"));
    });
    b.addEventListener("dragend", () => {
      dragged = undefined;
      panel.classList.remove("dragging");
      closePanel();
      hover = {};
      draw();
    });
    return b;
  }));
}
addEventListener("pointerdown", (e) => { if (!panel.hidden && !panel.contains(e.target as Node) && !templateButton.contains(e.target as Node)) closePanel(); }, true);
// The Templates button. With the tool strip (setting toolStrip) and templates chosen before, a click takes the last one
// and shows the last ones in the strip; a click while a template is the tool opens the panel (with its search). A long
// press opens the panel at once. Otherwise a click opens or closes the panel.
function templateClick() {
  if (!panel.hidden) return closePanel();
  const last = recentTemplates[0];
  if (settings.toolStrip && last && tool.kind !== "template") {
    setTool({ kind: "template", mol: last.mol });
    return say(T(`${last.name}: click an atom, a bond or empty space; the Templates button again for all templates.`, `${last.name}: auf ein Atom, eine Bindung oder freie Fläche klicken; nochmals der Vorlagenknopf für alle Vorlagen.`));
  }
  void openPanel();
}
{
  let timer: number | undefined, held = false;
  templateButton.addEventListener("pointerdown", (e) => { if (e.button !== 0) return; held = false; timer = window.setTimeout(() => { held = true; if (panel.hidden) void openPanel(); }, 450); });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) templateButton.addEventListener(ev, () => clearTimeout(timer));
  templateButton.addEventListener("click", (e) => { if (held) { held = false; e.stopImmediatePropagation(); } }, { capture: true });
}
// The templates chosen last (in the panel, or dragged from it), the latest first: the tool strip's choices while a
// template is the tool (setting toolStrip). For this session.
const recentTemplates: Template[] = [];
function rememberTemplate(t: Template) {
  const n = recentTemplates.findIndex((x) => x.name === t.name);
  if (n >= 0) recentTemplates.splice(n, 1);
  recentTemplates.unshift(t);
  recentTemplates.length = Math.min(recentTemplates.length, 10);
}
function templatePicture(t: Template): SVGSVGElement {
  const s = document.createElementNS(NS, "svg") as SVGSVGElement;
  s.setAttribute("aria-hidden", "true");
  const d = paint(t.mol, s), [x0, y0, x1, y1] = d.box, pad = 4;
  s.setAttribute("viewBox", `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  return s;
}
// The ring strip: the rings, then the heteroarenes (pyridine, pyrimidine, pyrrole, furan, thiophene …, HETEROARENES) as
// icons of the same kind, in one row across the window; one of those taken keeps the ring strip (it comes first among
// the sources).
{
  const src = stripSources.find((x) => x.b === ringButton)!, rings = src.items, ringTool = src.is;
  const isArene = (t: Tool) => t.kind === "template" && !!arenes?.some((a) => a.mol === t.mol);
  src.row = true;
  src.is = (t) => ringTool(t) || isArene(t);
  src.items = () => {
    if (!arenes) { void loadLibrary().then(() => { if (src.is(tool)) showStrip(); }); return rings(); }
    return [...rings().map((x) => ({ ...x, checked: x.checked && !isArene(tool) })), ...arenes.map((a) => ({ label: a.label, icon: a.icon, checked: tool.kind === "template" && tool.mol === a.mol,
      run: () => { setTool({ kind: "template", mol: a.mol }); say(T(`${a.label}: click an atom, a bond or empty space.`, `${a.label}: auf ein Atom, eine Bindung oder freie Fläche klicken.`)); } }))];
  };
}
stripSources.push({ b: templateButton, one: true, is: (t) => t.kind === "template", items: () => recentTemplates.map((t) => ({ label: t.name, picture: templatePicture(t), checked: tool.kind === "template" && tool.mol === t.mol, run: () => { rememberTemplate(t); setTool({ kind: "template", mol: t.mol }); say(T(`${t.name}: click an atom, a bond or empty space.`, `${t.name}: auf ein Atom, eine Bindung oder freie Fläche klicken.`)); } })) });

function saveFile(name?: string) {
  if (!doc.atoms.length) return;
  let text: string;
  try { text = transferable(doc); } catch { return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "chemical/x-mdl-molfile" }));
  a.download = isReaction(doc) ? `${name || "reaction"}.rxn` : `${name || "structure"}.mol`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
(document.getElementById("file") as HTMLInputElement).addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement, f = input.files?.[0];
  if (f) void openFile(f);
  input.value = "";
});
new ResizeObserver(() => draw()).observe(svg);

// ---- VectorMol's interface for open enventory ----
declare global {
  interface Window {
    isReady: boolean;
    getMolRxnfile: () => string;
    setMolRxnfile: (text: string) => void;
    addTemplate: (zlibBase64: string) => Promise<void>;
  }
}
window.isReady = true; // nothing to load: the chemistry is the editor's own
// Throws, rather than hand the lab journal a structure with labels it cannot read (the editor says why).
window.getMolRxnfile = () => (doc.atoms.length ? transferable(doc) : writeMol({ atoms: [], bonds: [] }));
window.setMolRxnfile = (text: string) => {
  if (!text || !text.trim()) { say(""); load({ atoms: [], bonds: [] }); return; }
  try { say(""); load(readText(String(text))); undos.length = 0; } catch (e) { say(readError(e)); }
};
window.addTemplate = async (zlibBase64: string) => {
  const bytes = Uint8Array.from(atob(zlibBase64), (c) => c.charCodeAt(0));
  const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
  let mol = readMol(text);
  // Its attachment atom (M  ATT) first: a template placed on an atom joins there (edit.ts addTemplate).
  const att = mol.atoms.findIndex((a) => (a as AttAtom).att), at = att >= 0 ? (mol.atoms[att] as AttAtom).att! : undefined;
  if (att > 0) {
    const order = [att, ...mol.atoms.map((_, i) => i).filter((i) => i !== att)], to = new Map(order.map((i, k) => [i, k]));
    mol = { ...mol, atoms: order.map((i) => mol.atoms[i]), bonds: mol.bonds.map((b) => ({ ...b, atoms: [to.get(b.atoms[0])!, to.get(b.atoms[1])!] as [number, number] })) };
  }
  mol = { ...mol, atoms: mol.atoms.map(({ att: _, ...a }: AttAtom) => a) };
  const name = at?.name || text.split(/\r?\n/)[0].trim() || T(`Template ${templates.length + 1}`, `Vorlage ${templates.length + 1}`);
  templates.push({ name: at?.shortcuts ? `${name} (${at.shortcuts})` : name, mol });
  if (!panel.hidden) showCategory(shownCategory);
};

// ---- VectorMol's interface for pages that build tools on the editor ----
// As VectorMol's functions of the same names. Atoms and bonds are numbered as the molfile getMolRxnfile() lists them,
// from 0; part is the $MOL block of an RXN file (0 for a molfile). Highlights, colours and numbers are for display only:
// they go into no molfile, take no undo step and fire no change event.
const hex = (c: unknown): string | undefined => {
  if (typeof c !== "string" || !c) return undefined;
  const g = document.createElement("canvas").getContext("2d")!;
  g.fillStyle = "#000001";
  g.fillStyle = c;
  return COLOUR.test(g.fillStyle) && g.fillStyle !== "#000001" ? g.fillStyle : COLOUR.test(c) ? c : undefined;
};
const HIGHLIGHT = "#FF9F1C"; // a highlight's colour when none is given: drawn pale, as a disc or band under the ink
const look = (m: Molecule) => { doc = m; draw(); };
const atomsOf = (list: number | number[], part?: number) => { const f = fileAtoms(doc, part ?? 0); return (Array.isArray(list) ? list : [list]).flatMap((n) => (f[n] !== undefined ? [f[n]] : [])); };
const bondsOf = (list: number | number[], part?: number) => { const f = fileBonds(doc, part ?? 0); return (Array.isArray(list) ? list : [list]).flatMap((n) => (f[n] !== undefined ? [f[n]] : [])); };
const inPart = (part?: number) => new Set(part === undefined ? doc.atoms.map((_, i) => i) : fileAtoms(doc, part));
function setReadOnly(on: boolean) {
  readOnly = !!on;
  bar.style.display = readOnly ? "none" : "";
  selection.clear(); items.clear(); target = undefined;
  draw();
}
function svgText(title = "", desc = ""): string {
  if (!doc.atoms.length && !doc.arrows?.length && !doc.captions?.length) return "";
  const out = document.createElementNS(NS, "svg");
  const d = paint(coloured(doc), out);
  let [x0, y0, x1, y1] = Number.isFinite(d.box[0]) ? d.box : [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of [...(doc.arrows ?? []).flatMap((a) => [a.from, a.to]), ...(doc.shapes ?? []).flatMap((sh) => [sh.from, [Math.max(sh.from[0], sh.to[0]) + 0.6, sh.to[1]]]), ...(doc.captions ?? []).flatMap((c) => { const b = captionBox(c); return [[b[0], b[1]], [b[2], b[3]]]; })]) {
    x0 = Math.min(x0, q[0] * L); x1 = Math.max(x1, q[0] * L); y0 = Math.min(y0, -q[1] * L); y1 = Math.max(y1, -q[1] * L);
  }
  const pad = 8;
  out.setAttribute("xmlns", NS);
  out.setAttribute("viewBox", `${(x0 - pad).toFixed(1)} ${(y0 - pad).toFixed(1)} ${(x1 - x0 + 2 * pad).toFixed(1)} ${(y1 - y0 + 2 * pad).toFixed(1)}`);
  out.setAttribute("width", (x1 - x0 + 2 * pad).toFixed(0));
  out.setAttribute("height", (y1 - y0 + 2 * pad).toFixed(0));
  out.setAttribute("style", "color:#000;background:#fff");
  if (desc) out.prepend(el("desc", {}, undefined, desc));
  if (title) out.prepend(el("title", {}, undefined, title));
  return new XMLSerializer().serializeToString(out);
}
function download(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
Object.assign(window, {
  // highlightAtom(atoms, part, on = true, colour): a pale disc behind each atom (a number or a list).
  highlightAtom(list: number | number[], part?: number, on = true, colour?: string) { const ids = new Set(atomsOf(list, part)), c = hex(colour) ?? HIGHLIGHT; look({ ...doc, atoms: doc.atoms.map((a, i) => { if (!ids.has(i)) return a; const { halo: _, ...rest } = a; return on ? { ...rest, halo: c } : rest; }) }); },
  highlightBond(list: number | number[], part?: number, on = true, colour?: string) { const ids = new Set(bondsOf(list, part)), c = hex(colour) ?? HIGHLIGHT; look({ ...doc, bonds: doc.bonds.map((b, k) => { if (!ids.has(k)) return b; const { halo: _, ...rest } = b; return on ? { ...rest, halo: c } : rest; }) }); },
  unhighlightAtoms(part?: number) { const ids = inPart(part); look({ ...doc, atoms: doc.atoms.map((a, i) => { if (!ids.has(i) || !a.halo) return a; const { halo: _, ...rest } = a; return rest; }) }); },
  unhighlightBonds(part?: number) { const ids = inPart(part); look({ ...doc, bonds: doc.bonds.map((b) => { if (!ids.has(b.atoms[0]) || !b.halo) return b; const { halo: _, ...rest } = b; return rest; }) }); },
  unhighlightAll(part?: number) { const w = window as unknown as Record<string, (p?: number) => void>; w.unhighlightAtoms(part); w.unhighlightBonds(part); },
  // setAtomColors(colours, part): each atom's ink (its label, marks and half of each bond), a list by atom number or an
  // object; an empty entry gives the atom its own colour back.
  setAtomColors(colours: Record<number, string | null | undefined> | (string | null | undefined)[], part?: number) {
    const f = fileAtoms(doc, part ?? 0), want = new Map<number, string | undefined>();
    for (const [n, c] of Object.entries(colours ?? {})) if (f[+n] !== undefined) want.set(f[+n], hex(c));
    look({ ...doc, atoms: doc.atoms.map((a, i) => { if (!want.has(i)) return a; const { colour: _, ...rest } = a, c = want.get(i); return c ? { ...rest, colour: c } : rest; }) });
  },
  // setColor(colour, atoms, part): the atoms (all when none are given) and the bonds between them in one colour, as
  // VectorMol's Reaction.setColor; no colour gives them their own back.
  setColor(colour?: string, list?: number | number[], part?: number) {
    const ids = list === undefined ? inPart(part) : new Set(atomsOf(list, part)), c = hex(colour);
    const paintIt = <X extends { colour?: string }>(x: X): X => { const { colour: _, ...rest } = x; return (c ? { ...rest, colour: c } : rest) as X; };
    look({ ...doc, atoms: doc.atoms.map((a, i) => (ids.has(i) ? paintIt(a) : a)), bonds: doc.bonds.map((b) => (ids.has(b.atoms[0]) && ids.has(b.atoms[1]) ? paintIt(b) : b)) });
  },
  setDisplayAtomNumbers(on: boolean) { showNumbers = !!on; draw(); },
  getDisplayAtomNumbers: () => showNumbers,
  zoomIn: () => zoomBy(1.25),
  zoomOut: () => zoomBy(0.8),
  zoomFit: (max?: number) => fit(typeof max === "number" && max > 0 ? max : 1.5),
  // rotate3D(x, y): the whole drawing turned in space about its middle (radians, up and across), for display and
  // animation: as VectorMol's Selection.rotate3D on everything.
  rotate3D(ax: number, ay: number) { const b = E.getAtomBox(doc); if (b) look(rotate3D(doc, new Set(doc.atoms.map((_, i) => i)), [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], +ax || 0, +ay || 0)); },
  getSVG: (title?: string, desc?: string) => svgText(title, desc),
  saveSVG(name?: string) { const t = svgText(name); if (t) download(t, `${name || "structure"}.svg`, "image/svg+xml"); },
  saveFile,
  setReadOnly,
  getReadOnly: () => readOnly,
  getMode: () => MODE,
  clearReaction: () => { commit({ atoms: [], bonds: [] }); fit(); },
  getSelectionAsMolfile: () => writeMol(E.copyAtoms(doc, [...selection])),
  getNonselectionAsMolfile: () => writeMol(E.copyAtoms(doc, doc.atoms.map((_, i) => i).filter((i) => !selection.has(i)))),
  // getAtoms(part): what each atom is, by its number in the molfile, for tools that read the drawing.
  getAtoms: (part?: number) => fileAtoms(doc, part ?? 0).map((i, n) => { const a = doc.atoms[i]; return { index: n, label: a.label, text: a.text, charge: a.charge ?? 0, isotope: a.isotope, radical: a.radical, x: a.location[0], y: a.location[1], z: a.location[2] ?? 0 }; }),
  // findAtoms(label, part): the numbers of the atoms with this element or label (R1, Ph, Bx).
  findAtoms: (label: string, part?: number) => fileAtoms(doc, part ?? 0).flatMap((i, n) => (doc.atoms[i].text === label || (!doc.atoms[i].text && doc.atoms[i].label === label) ? [n] : [])),
});
if (readOnly) setReadOnly(true);
fit();
// Not in the viewer (readonly=true), where nothing is drawn, and not in a small embedded field (the lab journal's
// structure search in its side panel), where the help would cover the whole editor; the ? button still opens it.
const smallEmbedded = EMBEDDED && (window.innerWidth < 640 || window.innerHeight < 480);
if (settings.showHelpOnStartup && !readOnly && !smallEmbedded) openInfo();
