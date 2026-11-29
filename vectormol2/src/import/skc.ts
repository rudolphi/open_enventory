// VectorMol 2's own BIOVIA Draw (.skc) import, Goossen group, Ruhr-Universität Bochum, 2026 (first written for the group's Octet build). Apache License 2.0.
 // base64 of the file's first bytes, 01 03 00
export const NOT_SKC = "This file is not a BIOVIA Draw sketch.";
const MAX_RECORDS = 2_000_000, MAX_DEPTH = 32, MAX_TEXT = 10_000;

type Obj = { kind: number; props: Map<number, Uint8Array>; kids: Obj[] };
type Run = { text: string; face: number; size: number; colour?: number };

// The records as a tree of objects; the file's own properties sit on the root (kind -1).
export function skcTree(bytes: Uint8Array): Obj {
  if (bytes.length < 4 || bytes[0] !== 1 || bytes[1] !== 3 || bytes[2] !== 0) throw new Error(NOT_SKC);
  const root: Obj = { kind: -1, props: new Map(), kids: [] }, stack: Obj[] = [root];
  let p = 0, n = 0;
  while (p < bytes.length) {
    if (++n > MAX_RECORDS) throw new Error(NOT_SKC);
    let t = bytes[p], h = 1;
    if (t === 0xff) { t = 0xff00 | bytes[p + 1]; h = 2; }
    if (p + h + 2 > bytes.length) throw new Error(NOT_SKC);
    const len = bytes[p + h] | (bytes[p + h + 1] << 8);
    if (len < 2 || p + h + len > bytes.length) throw new Error(NOT_SKC);
    const d = bytes.subarray(p + h + 2, p + h + len), parent = stack[stack.length - 1];
    if (t === 0x03 && d.length) parent.kids.push({ kind: d[0], props: new Map(), kids: [] });
    else if (t === 0x13) {
      const last = parent.kids[parent.kids.length - 1];
      if (!last || stack.length > MAX_DEPTH) throw new Error(NOT_SKC);
      stack.push(last);
    } else if (t === 0x14) { if (stack.length > 1) stack.pop(); }
    else (parent.kids[parent.kids.length - 1] ?? parent).props.set(t, d);
    p += h + len;
  }
  return root;
}

const u16 = (d: Uint8Array, i: number) => d[i] | (d[i + 1] << 8);
const i16 = (d: Uint8Array, i: number) => (u16(d, i) << 16) >> 16;
const f32 = (d: Uint8Array, i: number) => new DataView(d.buffer, d.byteOffset + i, 4).getFloat32(0, true);
const cp1252 = new TextDecoder("windows-1252");
const pascal = (d?: Uint8Array) => (d && d.length ? cp1252.decode(d.subarray(1, 1 + Math.min(d[0], d.length - 1))) : "");
const num = (v: number) => String(Math.round(v * 100) / 100);
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const el = (name: string, a: Record<string, string | number | undefined>, inner?: string) =>
  `<${name}${Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(String(v))}"`).join("")}${inner === undefined ? "/>" : `>${inner}</${name}>`}`;

// A box (x1 y1 x2 y2, in pt), its points in the order the file gives them.
const boxOf = (o: Obj) => { const d = o.props.get(0x0d); return d && d.length >= 8 ? [0, 2, 4, 6].map((i) => i16(d, i) / 10) : undefined; };
const rgb = (d?: Uint8Array) => (d && d.length >= 3 ? (d[0] << 16) | (d[1] << 8) | d[2] : undefined);

// BIOVIA's own rich text (record 0x15): a style table (font, flags, size) then each character with its style's number.
function richText(d: Uint8Array): { runs: Run[]; align: string } | undefined {
  if (d.length < 28) return;
  const count = Math.min(u16(d, 14) | (u16(d, 16) << 16), MAX_TEXT), nStyles = u16(d, 18), styles: { face: number; size: number }[] = [];
  if (nStyles < 1 || nStyles > 64 || 28 + nStyles * 35 + count * 2 > d.length) return;
  for (let s = 0; s < nStyles; s++) {
    const at = 28 + s * 35, flags = d[at + 32];
    styles.push({ face: (flags & 1 ? 1 : 0) | (flags & 2 ? 2 : 0) | (flags & 4 ? 4 : 0) | (flags & 0x10 ? 0x20 : 0) | (flags & 8 ? 0x40 : 0), size: u16(d, at + 33) / 10 });
  }
  const runs: Run[] = [], at = 28 + nStyles * 35;
  for (let k = 0; k < count; k++) {
    const ch = cp1252.decode(d.subarray(at + 2 * k, at + 2 * k + 1)), st = styles[d[at + 2 * k + 1] & 0x7f] ?? styles[0];
    const last = runs[runs.length - 1];
    if (last && last.face === st.face && last.size === st.size) last.text += ch; else runs.push({ text: ch, ...st });
  }
  const j = d[26];
  return { runs, align: j === 0x12 ? "Center" : j === 0x13 ? "Right" : "Left" };
}

// Rich Text Format (record 0xFF11), as Windows' RichEdit writes it: bold, italic, underline, sub- and superscript,
// size and colour; other control words are skipped.
function rtfText(src: string): { runs: Run[]; align: string } {
  const runs: Run[] = [], colours: (number | undefined)[] = [];
  let st = { face: 0, size: 12, colour: undefined as number | undefined, skip: false }, align = "Left";
  const stack: (typeof st)[] = [];
  const add = (s: string) => {
    if (st.skip || !s) return;
    const last = runs[runs.length - 1];
    if (last && last.face === st.face && last.size === st.size && last.colour === st.colour) last.text += s; else runs.push({ text: s, face: st.face, size: st.size, colour: st.colour });
  };
  const table = /\{\\colortbl\s*;?([^}]*)\}/.exec(src);
  if (table) for (const c of table[1].split(";")) { const m = /\\red(\d+)\\green(\d+)\\blue(\d+)/.exec(c); colours.push(m ? (+m[1] << 16) | (+m[2] << 8) | +m[3] : undefined); }
  let i = 0, total = 0;
  while (i < src.length && total < MAX_TEXT) {
    const c = src[i];
    if (c === "{") { stack.push({ ...st }); if (stack.length > MAX_DEPTH) break; i++; if (/^\\\*|^\\(fonttbl|colortbl|stylesheet|info|generator)/.test(src.slice(i, i + 12))) st.skip = true; continue; }
    if (c === "}") { st = stack.pop() ?? st; i++; continue; }
    if (c === "\r" || c === "\n") { i++; continue; }
    if (c !== "\\") { const m = /^[^\\{}\r\n]+/.exec(src.slice(i))!; add(m[0]); total += m[0].length; i += m[0].length; continue; }
    const hexChar = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(i, i + 4));
    if (hexChar) { add(cp1252.decode(new Uint8Array([parseInt(hexChar[1], 16)]))); i += 4; continue; }
    const w = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i, i + 40));
    if (!w) { add(src[i + 1] ?? ""); i += 2; continue; }
    i += w[0].length;
    const on = w[2] === undefined || w[2] !== "0", n = w[2] === undefined ? undefined : +w[2];
    switch (w[1]) {
      case "b": st.face = on ? st.face | 1 : st.face & ~1; break;
      case "i": st.face = on ? st.face | 2 : st.face & ~2; break;
      case "ul": st.face = on ? st.face | 4 : st.face & ~4; break;
      case "ulnone": st.face &= ~4; break;
      case "sub": st.face = (st.face & ~0x60) | 0x20; break;
      case "super": st.face = (st.face & ~0x60) | 0x40; break;
      case "nosupersub": st.face &= ~0x60; break;
      case "fs": if (n) st.size = n / 2; break;
      case "cf": st.colour = n ? colours[n] : undefined; break;
      case "par": case "line": add("\n"); break;
      case "tab": add("\t"); break;
      case "qc": align = "Center"; break;
      case "qr": align = "Right"; break;
      case "ql": align = "Left"; break;
      case "u": if (n !== undefined) { add(String.fromCharCode(n < 0 ? n + 65536 : n)); if (src[i] === "?") i++; } break;
    }
  }
  // The paragraph mark RichEdit ends with is not a line.
  const last = runs[runs.length - 1];
  if (last) last.text = last.text.replace(/\n+$/, "");
  return { runs: runs.filter((r) => r.text), align };
}

// The sketch as a CDXML document.
export function skcToCdxml(bytes: Uint8Array): string {
  const root = skcTree(bytes);
  const colours: number[] = [0xffffff, 0x000000];
  const colour = (v?: number) => { if (v === undefined || v === 0) return undefined; let k = colours.indexOf(v); if (k < 0) { colours.push(v); k = colours.length - 1; } return k + 2; };
  let id = 1;
  const fresh = () => id++;
  const out: string[] = [];
  const xs: number[] = [], ys: number[] = [];
  const see = (x: number, y: number) => { xs.push(x); ys.push(y); };

  // An atom's label (its symbol, or an abbreviation's text) at its own size.
  const label = (o: Obj, text: string, p: number[]) => {
    const font = o.props.get(0x0b), size = font && font.length > font[0] + 2 ? u16(font, font[0] + 1) / 10 : undefined;
    return el("t", { p: `${num(p[0] - 3)} ${num(p[1] + 4)}`, LabelJustification: "Left" }, el("s", { font: 3, size: size && size >= 4 && size <= 72 ? num(size) : 12, face: 96 }, esc(text)));
  };

  // A molecule's children (atoms, bonds, abbreviations) as CDXML, with ids for the external connection points of an
  // abbreviation's own atoms; `outside` holds the atoms that stand for the atom the abbreviation hangs on.
  function fragment(m: Obj, outside = new Set<number>()): string {
    const ids = m.kids.map((k) => (k.kind === 0x21 || k.kind === 0x20 ? fresh() : 0));
    // A bond to several atoms at once (η, record 0x23): its star atom (code 0x103) first, then the atoms it binds.
    const centres = new Map<number, number[]>();
    for (const g of m.kids) {
      const fb = g.kind === 0x23 ? g.props.get(0xfb) : undefined;
      if (!fb || fb.length < 6) continue;
      const list = Array.from({ length: Math.min(fb.length >> 1, 64) }, (_, j) => u16(fb, 2 * j));
      centres.set(list[0], list.slice(1).filter((j) => m.kids[j]?.kind === 0x21));
    }
    let xml = "";
    m.kids.forEach((a, k) => {
      if (a.kind !== 0x21) return;
      const pos = a.props.get(0x16);
      if (!pos || pos.length < 8) return;
      const p = [f32(pos, 0) / 10, f32(pos, 4) / 10];
      if (!p.every(Number.isFinite)) return;
      see(p[0], p[1]);
      const z = a.props.get(0x17), Z = z && z.length >= 2 ? u16(z, 0) : 6, sym = pascal(a.props.get(0xe8)), c = colour(rgb(a.props.get(0x58)));
      if (outside.has(k)) { xml += el("n", { id: ids[k], p: `${num(p[0])} ${num(p[1])}`, NodeType: "ExternalConnectionPoint" }); return; }
      if (Z === 0x103 && centres.get(k)?.length) {
        xml += el("n", { id: ids[k], p: `${num(p[0])} ${num(p[1])}`, NodeType: "MultiAttachment", Attachments: centres.get(k)!.map((j) => ids[j]).join(" ") });
        return;
      }
      if (Z === 0x110) {
        // An abbreviation: its atoms, with the bond out of it to a connection point, in a fragment of its own.
        const info = a.kids.find((x) => x.kind === 0x22), a4 = info?.props.get(0xa4), cross = new Set<number>();
        if (a4) for (let j = 0, at = 2; j < a4[0] && at + 4 <= a4.length; j++, at += 7) {
          const b = a.kids[u16(a4, at)], ends = b?.props.get(0x27);
          if (b?.kind === 0x20 && ends && ends.length >= 4) for (const e of [u16(ends, 0), u16(ends, 2)]) if (e !== u16(a4, at + 2)) cross.add(e);
        }
        // "^" marks the attached atom in BIOVIA's name for it; it is not part of the label.
        const text = (pascal(a.props.get(0x19)) || pascal(info?.props.get(0x34))).replace(/\^/g, "") || "R";
        xml += el("n", { id: ids[k], p: `${num(p[0])} ${num(p[1])}`, NodeType: "Fragment", color: c }, fragment(a, cross) + label(a, text, p));
        return;
      }
      const element = Z >= 1 && Z <= 118 ? Z : undefined, generic = element === undefined ? sym || "R" : undefined;
      const inner = element === 6 ? "" : label(a, generic ?? sym, p);
      xml += el("n", { id: ids[k], p: `${num(p[0])} ${num(p[1])}`, Element: element && element !== 6 ? element : undefined, NodeType: generic ? "GenericNickname" : undefined, GenericNickname: generic, color: c }, inner || undefined);
    });
    m.kids.forEach((b, k) => {
      const ends = b.props.get(0x27);
      if (b.kind !== 0x20 || !ends || ends.length < 4) return;
      const B = ids[u16(ends, 0)], E = ids[u16(ends, 2)];
      if (!B || !E || B === E) return;
      const order = b.props.get(0x28)?.[0];
      xml += el("b", { id: ids[k], B, E, Order: order === 2 ? 2 : order === 3 ? 3 : undefined, color: colour(rgb(b.props.get(0x58))) });
    });
    return el("fragment", { id: fresh() }, xml);
  }

  // A line, arrow or arc: tail to head, with heads where flag 0x38 puts them (1 at the end, 2 at the start).
  function arrow(o: Obj, from: number[], to: number[], mid?: number[]) {
    const flags = o.props.get(0x38)?.[0] ?? 0, c = colour(rgb(o.props.get(0x58))), e5 = o.props.get(0xe5);
    const lw = 0.7, size = e5 && e5.length >= 4 ? [u16(e5, 0) / 10, u16(e5, 2) / 10] : [8, 4.5];
    const heads = flags & 3 ? { HeadSize: Math.round((size[0] / lw) * 100), ArrowheadCenterSize: Math.round((size[0] * 0.875 / lw) * 100), ArrowheadWidth: Math.round((size[1] / 2 / lw) * 100), ArrowheadType: "Solid" } : {};
    const a: Record<string, string | number | undefined> = { id: fresh(), Z: fresh(), color: c, LineWidth: lw, ArrowheadHead: flags & 1 ? "Full" : undefined, ArrowheadTail: flags & 2 ? "Full" : undefined, ...heads,
      Head3D: `${num(to[0])} ${num(to[1])} 0`, Tail3D: `${num(from[0])} ${num(from[1])} 0` };
    see(from[0], from[1]); see(to[0], to[1]);
    if (mid) {
      // The circle through the three points; AngularSize is minus the sweep from tail to head through the middle.
      const [ax, ay] = from, [bx, by] = mid, [cx, cy] = to, d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) > 1e-6) {
        const ox = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
        const oy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d, r = Math.hypot(ax - ox, ay - oy);
        const ang = (x: number, y: number) => Math.atan2(y - oy, x - ox), turn = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const s = ang(ax, ay), toMid = turn(ang(bx, by) - s), toEnd = turn(ang(cx, cy) - s), sweep = toMid <= toEnd ? toEnd : toEnd - 2 * Math.PI;
        Object.assign(a, { AngularSize: num((-sweep * 180) / Math.PI), Center3D: `${num(ox)} ${num(oy)} 0`, MajorAxisEnd3D: `${num(ox + r)} ${num(oy)} 0`, MinorAxisEnd3D: `${num(ox)} ${num(oy + r)} 0` });
        see(bx, by);
      }
    }
    out.push(el("arrow", a));
  }

  // A text box: BIOVIA's rich text or RTF, placed with its first baseline in the box's first line.
  function text(o: Obj) {
    const box = boxOf(o), raw = o.props.get(0x15), rtf = o.props.get(0xff11);
    if (!box || (box[0] === box[2] && box[1] === box[3])) return; // a box of no size draws nothing
    const read = raw ? richText(raw) : rtf && rtf.length > 2 ? rtfText(cp1252.decode(rtf.subarray(2))) : undefined;
    if (!read || !read.runs.some((r) => r.text.trim())) return;
    const all = o.props.get(0x58) ? rgb(o.props.get(0x58)) : undefined, lines = read.runs.reduce((n, r) => n + (r.text.match(/\n/g)?.length ?? 0), 1);
    const size = Math.max(...read.runs.map((r) => r.size)), lineH = (box[3] - box[1]) / lines;
    const x = read.align === "Center" ? (box[0] + box[2]) / 2 : read.align === "Right" ? box[2] : box[0], y = box[1] + lineH / 2 + 0.35 * size;
    see(box[0], box[1]); see(box[2], box[3]);
    const inner = read.runs.map((r) => el("s", { font: 3, size: num(r.size), face: r.face || undefined, color: colour(r.colour ?? all) ?? 3 }, esc(r.text))).join("");
    out.push(el("t", { id: fresh(), Z: fresh(), p: `${num(x)} ${num(y)}`, Justification: read.align, LineHeight: lines > 1 ? num(lineH) : undefined }, inner));
  }

  const walk = (list: Obj[]) => {
    for (const o of list) {
      const box = boxOf(o);
      switch (o.kind) {
        case 0x0c: out.push(fragment(o)); break;
        case 0x09: text(o); break;
        case 0x0e: case 0x04: if (box) arrow(o, box.slice(0, 2), box.slice(2)); break;
        case 0x18: {
          const cd = o.props.get(0xcd);
          if (cd && cd.length >= 12) { const q = [0, 2, 4, 6, 8, 10].map((i) => i16(cd, i) / 10); arrow(o, q.slice(0, 2), q.slice(2, 4), q.slice(4, 6)); }
          break;
        }
        case 0x02: if (box) { out.push(el("graphic", { id: fresh(), Z: fresh(), GraphicType: "Rectangle", BoundingBox: box.map(num).join(" "), color: colour(rgb(o.props.get(0x58))) })); see(box[0], box[1]); see(box[2], box[3]); } break;
        default: if (o.kids.length) walk(o.kids); // a group: its members
      }
    }
  };
  walk(root.kids);
  const pad = 36, W = Math.max(540, (xs.length ? Math.max(...xs) : 0) + pad), H = Math.max(720, (ys.length ? Math.max(...ys) : 0) + pad);
  const table = colours.map((v) => el("color", { r: num((v >> 16) / 255), g: num(((v >> 8) & 255) / 255), b: num((v & 255) / 255) })).join("");
  return `<?xml version="1.0" encoding="UTF-8" ?>\n` + el("CDXML", { BondLength: 17, LineWidth: 0.7, BoldWidth: 2.6, HashSpacing: 2.6, MarginWidth: 1.6, LabelFont: 3, LabelSize: 12, LabelFace: 96, CaptionFont: 3, CaptionSize: 10 },
    el("colortable", {}, table) + el("fonttable", {}, el("font", { id: 3, charset: "iso-8859-1", name: "Arial" })) + el("page", { id: fresh(), BoundingBox: `0 0 ${num(W)} ${num(H)}` }, out.join("")));
}
