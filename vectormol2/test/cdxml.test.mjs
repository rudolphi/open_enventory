// VectorMol 2's CDXML reader (src/import/cdxml.ts), with small hand-written files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { readCDXML, parseXML, attachElement } from "../src/import/cdxml.ts";
import { skcToCdxml } from "../src/import/skc.ts";

const doc = (inner, attrs = 'BondLength="14.4"') =>
  `<?xml version="1.0" encoding="UTF-8" ?>\n<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd" >\n<CDXML ${attrs}><page id="1">${inner}</page></CDXML>`;
const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("ethanol", () => {
  const m = readCDXML(doc(`<fragment id="2">
    <n id="3" p="100 100"/><n id="4" p="112.47 107.2"/>
    <n id="5" p="124.94 100" Element="8" NumHydrogens="1"><t p="121 104"><s font="3" size="10" face="96">OH</s></t></n>
    <b id="6" B="3" E="4"/><b id="7" B="4" E="5"/></fragment>`));
  assert.deepEqual(m.atoms.map((a) => a.label), ["C", "C", "O"]);
  assert.equal(m.bonds.length, 2);
  assert.equal(m.atoms[2].text, undefined);
  assert.equal(m.atoms[2].implicitHCount, undefined); // as valence gives
  close(Math.hypot(m.atoms[0].location[0] - m.atoms[1].location[0], m.atoms[0].location[1] - m.atoms[1].location[1]), 1);
  assert.ok(m.atoms[1].location[1] < m.atoms[0].location[1], "y is up");
  assert.equal(m.captions, undefined);
});

test("benzene, alternating", () => {
  const ps = Array.from({ length: 6 }, (_, k) => [200 + 20 * Math.cos((k * Math.PI) / 3), 200 + 20 * Math.sin((k * Math.PI) / 3)]);
  const nodes = ps.map((p, k) => `<n id="${10 + k}" p="${p[0]} ${p[1]}"/>`).join("");
  const bonds = ps.map((_, k) => `<b id="${20 + k}" B="${10 + k}" E="${10 + ((k + 1) % 6)}"${k % 2 ? "" : ' Order="2" DoublePosition="Right"'}/>`).join("");
  const m = readCDXML(doc(`<fragment id="1">${nodes}${bonds}</fragment>`, 'BondLength="30"'));
  assert.equal(m.atoms.length, 6);
  assert.deepEqual(m.bonds.map((b) => b.type), [2, 1, 2, 1, 2, 1]);
  assert.equal(m.bonds[0].position, "right");
  close(Math.hypot(...[0, 1].map((k) => m.atoms[0].location[k] - m.atoms[1].location[k])), 1); // the median bond, not the document's 30
});

test("charged atoms, isotope, radical", () => {
  const m = readCDXML(doc(`<fragment id="1">
    <n id="2" p="0 0" Element="7" Charge="1"/><n id="3" p="14.4 0" Element="8" Charge="-1"/>
    <n id="4" p="28.8 0" Isotope="13" Radical="Doublet"/><b B="2" E="3"/><b B="3" E="4"/></fragment>`));
  assert.equal(m.atoms[0].label, "N");
  assert.equal(m.atoms[0].charge, 1);
  assert.equal(m.atoms[1].charge, -1);
  assert.equal(m.atoms[2].isotope, 13);
  assert.equal(m.atoms[2].radical, 1);
});

test("wedge and hash, End variants turned round", () => {
  const m = readCDXML(doc(`<fragment id="1">
    <n id="2" p="0 0"/><n id="3" p="14.4 0"/><n id="4" p="0 14.4"/><n id="5" p="-14.4 0"/><n id="6" p="0 -14.4"/>
    <b B="2" E="3" Display="WedgeBegin"/><b B="2" E="4" Display="WedgedHashBegin"/>
    <b B="5" E="2" Display="WedgeEnd"/><b B="6" E="2" Display="WedgedHashEnd"/></fragment>`));
  assert.deepEqual(m.bonds.map((b) => [b.stereo, ...b.atoms]), [[1, 0, 1], [6, 0, 2], [1, 0, 3], [6, 0, 4]]);
});

test("a nickname: OMe, through its oxygen", () => {
  const m = readCDXML(doc(`<fragment id="1"><n id="2" p="0 0"/>
    <n id="3" p="14.4 0" NodeType="Nickname">
      <fragment id="10"><n id="11" p="14.4 0" Element="8"/><n id="12" p="28.8 0"/><n id="13" p="0 0" NodeType="ExternalConnectionPoint"/>
        <b B="13" E="11"/><b B="11" E="12"/></fragment>
      <t p="11 4"><s>OMe</s></t></n>
    <n id="4" p="0 20" NodeType="Fragment"><t><s>CO2Et</s></t></n>
    <b B="2" E="3"/><b B="2" E="4"/></fragment>`));
  assert.equal(m.atoms.length, 3, "the nickname's own atoms are not added");
  assert.deepEqual([m.atoms[1].label, m.atoms[1].text], ["O", "OMe"]);
  assert.deepEqual([m.atoms[2].label, m.atoms[2].text], ["C", "CO2Et"]);
  assert.equal(m.bonds.length, 2);
  assert.equal(attachElement("NHBoc"), "N");
  assert.equal(attachElement("Ph"), "C");
  assert.equal(attachElement("TBSO"), "Si");
  assert.equal(attachElement("Cl"), "Cl");
});

test("generic nickname and multi-centre attachment", () => {
  const ring = Array.from({ length: 5 }, (_, k) => `<n id="${10 + k}" p="${100 + 14 * Math.cos(k * 1.2566)} ${100 + 14 * Math.sin(k * 1.2566)}"/>`).join("");
  const m = readCDXML(doc(`<fragment id="1">${ring}${[0, 1, 2, 3, 4].map((k) => `<b B="${10 + k}" E="${10 + ((k + 1) % 5)}"/>`).join("")}
    <n id="20" p="100 100" NodeType="MultiAttachment" Attachments="10 11 12 13 14"/><n id="21" p="100 70" Element="26"/>
    <n id="22" p="130 70" NodeType="GenericNickname" GenericNickname="R1"/><b B="20" E="21"/><b B="21" E="22"/></fragment>`));
  const c = m.atoms[5];
  assert.deepEqual(c.centre, { atoms: [0, 1, 2, 3, 4] });
  assert.deepEqual([m.atoms[7].label, m.atoms[7].text], ["R", "R1"]);
});

test("a reaction: arrow, plus and conditions", () => {
  const m = readCDXML(doc(`
    <fragment id="1"><n id="2" p="0 0"/><n id="3" p="14.4 0"/><b B="2" E="3"/></fragment>
    <t id="4" p="30 4"><s font="3" size="12" face="0">+</s></t>
    <fragment id="5"><n id="6" p="50 0" Element="8"/></fragment>
    <graphic id="7" SupersededBy="8" BoundingBox="140 0 80 0" GraphicType="Line" ArrowType="FullHead"/>
    <arrow id="8" ArrowheadHead="Full" ArrowheadType="Solid" Head3D="140 0 0" Tail3D="80 0 0"/>
    <t id="9" p="95 -5" Justification="Center"><s>Pd(OAc)</s><s face="32">2</s></t>
    <arrow id="10" ArrowheadHead="HalfLeft" ArrowheadTail="HalfLeft" ArrowShaftSpacing="4" Head3D="200 0 0" Tail3D="160 0 0"/>
    <arrow id="11" ArrowheadHead="Full" ArrowheadTail="Full" Head3D="260 0 0" Tail3D="220 0 0"/>
    <arrow id="12" ArrowheadHead="Full" ArrowheadType="Hollow" ArrowShaftSpacing="400" Head3D="320 0 0" Tail3D="280 0 0"/>
    <arrow id="13" ArrowheadHead="Full" AngularSize="90" Center3D="400 0 0" MajorAxisEnd3D="420 0 0" Head3D="400 20 0" Tail3D="420 0 0"/>
    <graphic id="14" BoundingBox="500 0 450 0" GraphicType="Line" ArrowType="Equilibrium"/>`));
  assert.equal(m.atoms.length, 3);
  assert.deepEqual(m.arrows.map((a) => a.kind), ["reaction", "equilibrium", "resonance", "retro", "curved", "equilibrium"]);
  close(m.arrows[0].to[0], 140 / 14.4);
  close(m.arrows[0].from[0], 80 / 14.4);
  close(m.arrows[5].to[0], 500 / 14.4);
  assert.deepEqual(m.captions.map((c) => c.text), ["+", "Pd(OAc)2"]);
  assert.equal(m.captions[1].align, "centre");
  assert.equal(m.captions[0].size, 12);
});

test("brackets with n", () => {
  const m = readCDXML(doc(`<fragment id="1"><n id="2" p="0 0"/><n id="3" p="14.4 0"/><n id="4" p="28.8 0"/><n id="5" p="43.2 0"/>
    <b B="2" E="3"/><b B="3" E="4"/><b B="4" E="5"/></fragment>
    <graphic id="6" BoundingBox="7 -10 36 10" GraphicType="Bracket" BracketType="SquarePair"/>
    <t id="7" p="38 14"><s>n</s></t>
    <graphic id="8" BoundingBox="100 -10 103 10" GraphicType="Bracket" BracketType="Round"/>
    <graphic id="9" BoundingBox="130 -10 133 10" GraphicType="Bracket" BracketType="Round"/>
    <bracketedgroup id="10" BracketUsage="MultipleGroup" RepeatCount="3" BracketedObjectIDs="20"/>`));
  assert.equal(m.shapes.length, 2);
  assert.deepEqual(m.shapes[0].polymer, { usage: "sru", label: "n" });
  assert.equal(m.shapes[0].kind, "brackets");
  assert.equal(m.shapes[1].kind, "parens");
  close(m.shapes[1].from[0], 100 / 14.4);
  close(m.shapes[1].to[0], 133 / 14.4);
  assert.equal(m.captions, undefined, "the n is the bracket's label, not a caption");
  const g = readCDXML(doc(`<fragment id="1"><n id="2" p="0 0"/><n id="3" p="14.4 0"/><b B="2" E="3"/></fragment>
    <bracketedgroup id="10" BracketUsage="SRU" SRULabel="m" BracketedObjectIDs="2 3"/>
    <graphic id="6" BoundingBox="-5 -10 20 10" GraphicType="Bracket" BracketType="SquarePair"/>`));
  assert.deepEqual(g.shapes[0].polymer, { usage: "sru", label: "m" });
});

test("bad and hostile input throws a short message", () => {
  for (const bad of ["", "not xml at all", "<CDXML><page>", "<CDXML></page>", "<a/><b/>", "\u0000\u0001\u0002",
    `<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;">]><CDXML><t><s>&b;</s></t>`]) {
    assert.throws(() => readCDXML(bad), (e) => e instanceof Error && e.message.length < 80, JSON.stringify(bad));
  }
  assert.throws(() => readCDXML("<svg/>"), /not a ChemDraw drawing/);
  assert.throws(() => readCDXML("<CDXML>" + "<group>".repeat(100000) + "</group>".repeat(100000) + "</CDXML>"), /too big/);
  assert.throws(() => readCDXML(" ".repeat(21 * 1024 * 1024)), /too big/);
  // Entities are not expanded: a "billion laughs" file reads as plain text.
  const m = readCDXML(`<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><CDXML><t p="0 0"><s>&b;&lt;</s></t></CDXML>`);
  assert.equal(m.captions[0].text, "&b;<");
  // Numbers that are not: atoms without a place are left out, with their bonds.
  const n = readCDXML(doc(`<fragment><n id="1" p="NaN 0"/><n id="2" p="1e400 0"/><n id="3" p="0 0"/><n id="4" p="0"/><b B="1" E="3"/><b B="3" E="3"/></fragment>`));
  assert.equal(n.atoms.length, 1);
  assert.equal(n.bonds.length, 0);
  // Long runs of one character stay linear.
  const t0 = Date.now();
  assert.throws(() => readCDXML("<CDXML " + "a=".repeat(2_000_000)));
  assert.throws(() => readCDXML("<" + "<".repeat(2_000_000)));
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(parseXML("<CDXML a='1' a='2'/>").attrs.a, "1");
});

test("SKC and CDXML samples in the repository read", () => {
  const files = [];
  const look = (dir, depth = 0) => {
    if (depth > 6) return;
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (n === "node_modules" || n.startsWith(".") || n === "dist") continue;
      const p = join(dir, n);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) look(p, depth + 1);
      else if ([".cdxml", ".skc"].includes(extname(n).toLowerCase())) files.push(p);
    }
  };
  look(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  for (const f of files) {
    const bytes = readFileSync(f), ext = extname(f).toLowerCase();
    const m = ext === ".skc" ? readCDXML(skcToCdxml(new Uint8Array(bytes))) : readCDXML(bytes.toString("utf8"));
    assert.ok(Array.isArray(m.atoms), f);
  }
});
