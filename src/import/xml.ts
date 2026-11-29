// VectorMol 2's own small XML reader for ChemDraw's CDXML.
// The text is hostile until read: its size, element count and nesting are capped, entities are only the five named
// ones and character references (a DOCTYPE is skipped, never expanded), and every step moves forward through the text,
// so no input takes more than linear time.

export type XmlNode = { name: string; attrs: Record<string, string>; kids: XmlNode[]; text: string };

export const DAMAGED = "This file is damaged or is not a ChemDraw drawing.";
export const TOO_BIG = "This file is too big to open.";
export const MAX_CHARS = 20 * 1024 * 1024, MAX_ELEMENTS = 1_000_000, MAX_DEPTH = 64;

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
// Entities and character references; an unknown one stays as written.
function decode(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,4});/g, (all, e: string) => {
    if (e[0] !== "#") return NAMED[e] ?? all;
    const n = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
}

const NAME = /[A-Za-z_:][\w.:-]*/y;
const ATTR = /\s*([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

// The document's root element. Throws DAMAGED or TOO_BIG.
export function parseXML(src: string): XmlNode {
  if (typeof src !== "string") throw new Error(DAMAGED);
  if (src.length > MAX_CHARS) throw new Error(TOO_BIG);
  const fail = (): never => { throw new Error(DAMAGED); };
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined, i = src.charCodeAt(0) === 0xfeff ? 1 : 0, count = 0;
  const skipTo = (end: string, from: number) => { const k = src.indexOf(end, from); if (k < 0) fail(); return k + end.length; };
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    const textEnd = lt < 0 ? src.length : lt;
    if (textEnd > i) {
      const top = stack[stack.length - 1];
      if (top) top.text += decode(src.slice(i, textEnd));
      else if (src.slice(i, textEnd).trim()) fail(); // text outside the root
    }
    if (lt < 0) break;
    i = lt;
    if (src.startsWith("<?", i)) { i = skipTo("?>", i + 2); continue; }
    if (src.startsWith("<!--", i)) { i = skipTo("-->", i + 4); continue; }
    if (src.startsWith("<![CDATA[", i)) {
      const k = src.indexOf("]]>", i + 9);
      if (k < 0) fail();
      const top = stack[stack.length - 1];
      if (!top) fail();
      top!.text += src.slice(i + 9, k);
      i = k + 3;
      continue;
    }
    if (src.startsWith("<!", i)) {
      // A DOCTYPE (with an internal subset in brackets) or another declaration: skipped, never expanded.
      let k = i + 2, depth = 0;
      for (; k < src.length; k++) {
        const c = src[k];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      if (k >= src.length) fail();
      i = k + 1;
      continue;
    }
    if (src[i + 1] === "/") {
      NAME.lastIndex = i + 2;
      const m = NAME.exec(src);
      if (!m) fail();
      const top = stack.pop();
      if (!top || top.name !== m![0]) fail();
      const gt = src.indexOf(">", NAME.lastIndex);
      if (gt < 0 || src.slice(NAME.lastIndex, gt).trim()) fail();
      i = gt + 1;
      continue;
    }
    NAME.lastIndex = i + 1;
    const m = NAME.exec(src);
    if (!m) fail();
    if (++count > MAX_ELEMENTS || stack.length >= MAX_DEPTH) throw new Error(TOO_BIG);
    const el: XmlNode = { name: m![0], attrs: Object.create(null), kids: [], text: "" };
    let k = NAME.lastIndex;
    for (;;) {
      ATTR.lastIndex = k;
      const a = ATTR.exec(src);
      if (!a) break;
      if (!(a[1] in el.attrs)) el.attrs[a[1]] = decode(a[2] ?? a[3]);
      k = ATTR.lastIndex;
    }
    while (k < src.length && /\s/.test(src[k])) k++;
    const selfClosing = src.startsWith("/>", k);
    if (!selfClosing && src[k] !== ">") fail();
    i = k + (selfClosing ? 2 : 1);
    const parent = stack[stack.length - 1];
    if (parent) parent.kids.push(el);
    else if (root) fail(); // a second root
    else root = el;
    if (!selfClosing) stack.push(el);
  }
  if (!root || stack.length) fail();
  return root!;
}
