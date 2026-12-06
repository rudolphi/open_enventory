// VectorMol 2's CDX reader (src/import/cdx.ts), with small CDX files built here byte by byte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cdxTree, isCdx } from "../src/import/cdx.ts";
import { readCDXML } from "../src/import/cdxml.ts";

// A tiny writer: objects and properties as CDX stores them (little-endian, coordinates in 1/65536 pt).
const u16 = (v) => [v & 0xff, (v >> 8) & 0xff];
const u32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
const fix = (pt) => u32(Math.round(pt * 65536));
const prop = (tag, data) => [...u16(tag), ...u16(data.length), ...data];
const obj = (tag, id, ...body) => [...u16(tag), ...u32(id), ...body.flat(), 0, 0];
const pos = (x, y) => prop(0x0200, [...fix(y), ...fix(x)]); // y first
const str = (s, size = 10) => [...u16(1), ...u16(0), ...u16(3), ...u16(0x60), ...u16(size * 20), ...u16(0), ...[...s].map((c) => c.charCodeAt(0))];
const file = (...pageBody) => Uint8Array.from([..."VjCD0100"].map((c) => c.charCodeAt(0)).concat([4, 3, 2, 1], new Array(10).fill(0),
  obj(0x8000, 0, prop(0x0805, fix(14.4)), obj(0x8001, 1, ...pageBody))));

// Ethanol with its OH written, a charged nitrogen, a double bond and a wedge; a reaction arrow and a caption.
const sample = () => file(
  obj(0x8003, 2,
    obj(0x8004, 3, pos(100, 100)),
    obj(0x8004, 4, pos(112.47, 107.2)),
    obj(0x8004, 5, pos(124.94, 100), prop(0x0402, u16(8)), prop(0x042b, u16(1)), obj(0x8006, 0, pos(121, 104), prop(0x0700, str("OH")))),
    obj(0x8004, 6, pos(112.47, 121.6), prop(0x0402, u16(7)), prop(0x0421, [1])),
    obj(0x8005, 7, prop(0x0604, u32(3)), prop(0x0605, u32(4)), prop(0x0601, u16(6))),
    obj(0x8005, 8, prop(0x0604, u32(4)), prop(0x0605, u32(5))),
    obj(0x8005, 9, prop(0x0604, u32(4)), prop(0x0605, u32(6)), prop(0x0600, u16(2)), prop(0x0603, u16(1)))),
  obj(0x8007, 20, prop(0x0204, [...fix(110), ...fix(190), ...fix(110), ...fix(150)]), prop(0x0a00, [1]), prop(0x0a02, [2])),
  obj(0x8006, 21, pos(150, 130), prop(0x0700, str("rt, 2 h"))));

test("a CDX file reads as its CDXML would", () => {
  const bytes = sample();
  assert.ok(isCdx(bytes));
  const m = readCDXML(cdxTree(bytes));
  assert.deepEqual(m.atoms.map((a) => a.label), ["C", "C", "O", "N"]);
  assert.equal(m.atoms[3].charge, 1);
  assert.equal(m.atoms[2].text, undefined); // OH as valence gives
  assert.equal(m.bonds.length, 3);
  assert.equal(m.bonds[0].stereo, 1); // WedgeBegin
  assert.equal(m.bonds[2].type, 2);
  const l = Math.hypot(m.atoms[0].location[0] - m.atoms[1].location[0], m.atoms[0].location[1] - m.atoms[1].location[1]);
  assert.ok(Math.abs(l - 1) < 1e-3, "in bond lengths");
  assert.ok(m.atoms[1].location[1] < m.atoms[0].location[1], "y is up");
  assert.equal(m.arrows?.length, 1);
  assert.equal(m.arrows[0].kind, "reaction");
  assert.ok(m.arrows[0].to[0] > m.arrows[0].from[0], "the head is at the first point of the line");
  assert.deepEqual(m.captions?.map((c) => c.text), ["rt, 2 h"]);
});

test("an arrow object with no line it superseded is drawn from its tail to its head", () => {
  const p3 = (x, y) => [...fix(x), ...fix(y), ...fix(0)];
  const m = readCDXML(cdxTree(file(obj(0x8021, 30, prop(0x0207, p3(200, 50)), prop(0x0208, p3(160, 50))))));
  assert.equal(m.arrows?.length, 1);
  assert.ok(m.arrows[0].to[0] > m.arrows[0].from[0]);
});

test("damaged, cut-off or foreign bytes throw a short message", () => {
  const good = sample();
  assert.throws(() => cdxTree(good.slice(0, good.length - 7)), /damaged/);
  assert.throws(() => cdxTree(Uint8Array.from([1, 3, 0, 0])), /damaged/);
  const bad = good.slice();
  bad[30] = 0xff; bad[31] = 0xff; // a property length beyond the end
  assert.throws(() => cdxTree(bad), /damaged/);
  // Nesting beyond the cap.
  let deep = [];
  for (let k = 0; k < 100; k++) deep = obj(0x8002, k + 2, deep);
  assert.throws(() => cdxTree(file(deep)), /damaged/);
});
