// VectorMol 2's own reader for ChemDraw's binary CDX, Goossen group, Ruhr-Universität Bochum, 2026. Apache License 2.0.
// A CDX file is the CDXML tree in binary: objects (a 16-bit tag with the top bit set, a 32-bit id, then their
// properties and child objects, closed by a 0 tag) and properties (a 16-bit tag, a 16-bit length, the data). This file
// reads it into the tree parseXML gives for the same drawing, with only what readCDXML uses translated: nodes,
// bonds, text, lines, arrows and brackets, in points with y down. Every other object and property is passed over.
// Like the XML reader, it treats the bytes as hostile: every length is checked, objects and nesting are capped.

import type { XmlNode } from "./xml.ts";

export const NOT_CDX = "This file is damaged or is not a ChemDraw drawing.";
const MAX_OBJECTS = 1_000_000, MAX_DEPTH = 64, HEADER = 22;

// "VjCD0100", the file's first 8 bytes.
export const isCdx = (b: Uint8Array) => b.length >= HEADER + 6 && [0x56, 0x6a, 0x43, 0x44, 0x30, 0x31, 0x30, 0x30].every((v, i) => b[i] === v);

const OBJECTS: Record<number, string> = { 0x8001: "page", 0x8002: "group", 0x8003: "fragment", 0x8004: "n", 0x8005: "b", 0x8006: "t", 0x8007: "graphic", 0x8021: "arrow" };
const NODE_TYPES = ["Unspecified", "Element", "ElementList", "ElementListNickname", "Nickname", "Fragment", "Formula", "GenericNickname",
  "AnonymousAlternativeGroup", "NamedAlternativeGroup", "MultiAttachment", "VariableAttachment", "ExternalConnectionPoint", "LinkNode"];
const DISPLAYS = ["Solid", "Dash", "Hash", "WedgedHashBegin", "WedgedHashEnd", "Bold", "WedgeBegin", "WedgeEnd", "Wavy", "HollowWedgeBegin",
  "HollowWedgeEnd", "WavyWedgeBegin", "WavyWedgeEnd", "Dot", "DashDot"];
const GRAPHIC_TYPES = ["Undefined", "Line", "Arc", "Rectangle", "Oval", "Orbital", "Bracket", "Symbol"];
const BRACKET_TYPES = ["RoundPair", "SquarePair", "CurlyPair", "Square", "Curly", "Round"];
const RADICALS = ["", "Singlet", "Doublet", "Triplet"];
// Bond orders are bits; several set make a query bond (CDXML writes them space-separated).
const ORDERS: [number, string][] = [[0x1, "1"], [0x2, "2"], [0x4, "3"], [0x8, "4"], [0x10, "5"], [0x20, "6"], [0x40, "0.5"], [0x80, "1.5"],
  [0x100, "2.5"], [0x200, "3.5"], [0x400, "4.5"], [0x800, "5.5"], [0x1000, "dative"], [0x2000, "ionic"], [0x4000, "hydrogen"], [0x8000, "threecenter"]];
const ARROW_TYPES: [number, string][] = [[0x20, "RetroSynthetic"], [0x10, "Hollow"], [0x8, "Equilibrium"], [0x4, "Resonance"], [0x2, "FullHead"], [0x1, "HalfHead"]];

const cp1252 = new TextDecoder("windows-1252");
const coord = (v: number) => String(Math.round((v / 65536) * 1000) / 1000);

// The drawing in a CDX file as the CDXML tree readCDXML reads. Throws NOT_CDX on anything else or anything damaged.
export function cdxTree(bytes: Uint8Array): XmlNode {
  if (!isCdx(bytes)) throw new Error(NOT_CDX);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = (): never => { throw new Error(NOT_CDX); };
  const root: XmlNode = { name: "CDXML", attrs: {}, kids: [], text: "" };
  // The open objects: their node in the tree (undefined for one passed over) and their CDX tag.
  const stack: { node: XmlNode; tag: number }[] = [];
  const superseded = new Set<string>(), arrows: { id: string; head?: [number, number]; tail?: [number, number] }[] = [];
  let p = HEADER, count = 0;

  const int = (at: number, len: number) => (len === 1 ? view.getInt8(at) : len === 2 ? view.getInt16(at, true) : len >= 4 ? view.getInt32(at, true) : 0);
  // A CDXString: style runs (start, font, face, size in 1/20 pt, colour), then the characters.
  const text = (at: number, len: number): { runs: { start: number; size: number }[]; chars: string } => {
    if (len < 2) return { runs: [], chars: "" };
    const n = view.getUint16(at, true), start = at + 2 + n * 10;
    if (start > at + len) fail();
    const runs = Array.from({ length: n }, (_, k) => ({ start: view.getUint16(at + 2 + k * 10, true), size: view.getUint16(at + 2 + k * 10 + 6, true) / 20 }));
    return { runs, chars: cp1252.decode(bytes.subarray(start, at + len)) };
  };

  const property = (node: XmlNode, tag: number, at: number, len: number) => {
    const a = node.attrs;
    switch (tag) {
      case 0x0200: if (len >= 8) a.p = `${coord(int(at + 4, 4))} ${coord(int(at, 4))}`; break; // y first
      case 0x0204: if (len >= 16) a.BoundingBox = [4, 0, 12, 8].map((k) => coord(int(at + k, 4))).join(" "); break; // top left bottom right
      case 0x0013: superseded.add(String(view.getUint32(at, true))); break;
      case 0x0805: if (node === root && len >= 4) a.BondLength = coord(int(at, 4)); break;
    }
    switch (node.name) {
      case "n":
        if (tag === 0x0400) a.NodeType = NODE_TYPES[int(at, len)] ?? "Unspecified";
        else if (tag === 0x0402) a.Element = String(int(at, len));
        else if (tag === 0x0420) a.Isotope = String(int(at, len));
        else if (tag === 0x0421) a.Charge = String(int(at, len));
        else if (tag === 0x0422) { const r = RADICALS[int(at, len)]; if (r) a.Radical = r; }
        else if (tag === 0x042b) a.NumHydrogens = String(int(at, len));
        else if (tag === 0x0432 && len >= 2) a.Attachments = Array.from({ length: Math.min(view.getUint16(at, true), (len - 2) >> 2) }, (_, k) => view.getUint32(at + 2 + k * 4, true)).join(" ");
        else if (tag === 0x0433) a.GenericNickname = text(at, len).chars;
        break;
      case "b":
        if (tag === 0x0604 && len >= 4) a.B = String(view.getUint32(at, true));
        else if (tag === 0x0605 && len >= 4) a.E = String(view.getUint32(at, true));
        else if (tag === 0x0600) { const v = int(at, len) & 0xffff; a.Order = v === 0xffff ? "any" : ORDERS.filter(([bit]) => v & bit).map(([, s]) => s).join(" ") || "1"; }
        else if (tag === 0x0601) { const d = DISPLAYS[int(at, len)]; if (d) a.Display = d; }
        else if (tag === 0x0603) a.DoublePosition = ["Center", "Right", "Left"][int(at, len) & 0xff] ?? "Center";
        break;
      case "t":
        if (tag === 0x0700) {
          const { runs, chars } = text(at, len);
          const starts = runs.length ? runs : [{ start: 0, size: 0 }];
          node.kids = starts.map((r, k) => ({ name: "s", attrs: (r.size ? { size: String(r.size) } : {}) as Record<string, string>, kids: [], text: chars.slice(r.start, starts[k + 1]?.start ?? chars.length) }));
        }
        break;
      case "graphic":
        if (tag === 0x0a00) a.GraphicType = GRAPHIC_TYPES[int(at, len)] ?? "Undefined";
        else if (tag === 0x0a02) { const v = int(at, len); a.ArrowType = ARROW_TYPES.find(([bit]) => v & bit)?.[1] ?? "NoHead"; }
        else if (tag === 0x0a06) a.BracketType = BRACKET_TYPES[int(at, len)] ?? "SquarePair";
        break;
      case "arrow":
        if ((tag === 0x0207 || tag === 0x0208) && len >= 8) { // x, y (and z), unlike the 2D points
          const pt: [number, number] = [int(at, 4), int(at + 4, 4)];
          if (tag === 0x0207) arrows[arrows.length - 1].head = pt; else arrows[arrows.length - 1].tail = pt;
        }
        break;
    }
  };

  while (p + 2 <= bytes.length) {
    const tag = view.getUint16(p, true);
    p += 2;
    if (tag === 0) { // end of an object
      if (!stack.length) fail();
      stack.pop();
      if (!stack.length) break; // the document is closed
      continue;
    }
    if (tag & 0x8000) {
      if (p + 4 > bytes.length || ++count > MAX_OBJECTS || stack.length >= MAX_DEPTH) fail();
      const id = view.getUint32(p, true);
      p += 4;
      if (!stack.length) { if (tag !== 0x8000) fail(); stack.push({ node: root, tag }); continue; }
      const name = OBJECTS[tag] ?? "other", node: XmlNode = { name, attrs: { id: String(id) }, kids: [], text: "" };
      stack[stack.length - 1].node.kids.push(node);
      if (name === "arrow") arrows.push({ id: String(id) });
      stack.push({ node, tag });
      continue;
    }
    if (!stack.length || p + 2 > bytes.length) fail();
    let len = view.getUint16(p, true);
    p += 2;
    if (len === 0xffff) { if (p + 4 > bytes.length) fail(); len = view.getUint32(p, true); p += 4; }
    if (p + len > bytes.length) fail();
    property(stack[stack.length - 1].node, tag, p, len);
    p += len;
  }
  if (stack.length) fail(); // cut off

  // Arrows: drawn from the line each arrow superseded (readCDXML knows those); an arrow without one, as a line from
  // its tail to its head (the head first, as ChemDraw writes a line's box).
  const drop = (el: XmlNode) => { el.kids = el.kids.filter((k) => k.name !== "arrow"); el.kids.forEach(drop); };
  drop(root);
  for (const a of arrows) {
    if (superseded.has(a.id) || !a.head || !a.tail) continue;
    root.kids.push({ name: "graphic", attrs: { GraphicType: "Line", ArrowType: "FullHead", BoundingBox: [...a.head, ...a.tail].map(coord).join(" ") }, kids: [], text: "" });
  }
  return root; // SupersededBy is never written, so readCDXML takes the superseded lines
}
