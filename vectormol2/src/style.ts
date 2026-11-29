// The drawing's sizes in px, read from theme.css, and label widths measured in the label font.
import type { Style } from "./core/draw.ts";

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const pt = (name: string) => (parseFloat(token(name)) * 4) / 3; // pt to px
const BOND = pt("--bond-length");
const FONT = token("--atom-label-font") || "Arial, Helvetica, sans-serif";
export const STYLE: Style = {
  bond: BOND,
  line: pt("--bond-width"),
  bold: pt("--bond-bold"),
  spacing: (parseFloat(token("--bond-spacing")) / 100) * BOND,
  hash: pt("--hash-spacing"),
  margin: pt("--margin-width") * 0.8,
  size: pt("--atom-label-size"),
  font: FONT,
};

// A text's width in px at a size, in the label font (cached).
const ctx = document.createElement("canvas").getContext("2d")!, widths = new Map<string, number>();
export function measure(text: string, size: number): number {
  const key = `${size}|${text}`, hit = widths.get(key);
  if (hit !== undefined) return hit;
  ctx.font = `${size}px ${FONT}`;
  const w = ctx.measureText(text).width;
  if (widths.size > 4000) widths.clear();
  widths.set(key, w);
  return w;
}
