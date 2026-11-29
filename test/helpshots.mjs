// Pictures for the help's worked example (phenylacetic acid ethyl ester), before and after each step, made by driving
// the built editor in headless Edge over the DevTools protocol. Run it again when the editor's look changes:
//   1. npm run build, and start the test server (npm run labjournal)
//   2. node test/helpshots.mjs        (needs Microsoft Edge, and the internet for the PubChem step)
// It writes public/help/*.webp; npm run build then copies them into dist/VecMol2/help/.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const URL_ = "http://localhost:8000/dist/VecMol2/index.html?lang=en&mode=rxn";
const OUT = join(import.meta.dirname, "..", "public", "help"), PORT = 9339, L = (14.4 * 4) / 3; // px per bond at 100%
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), "vecmol-shots-"));
const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
let tabs;
for (let i = 0; i < 60 && !tabs; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { await sleep(250); } }
const ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (expression) => {
  const m = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 300));
  return m.result?.result?.value;
};

// ---- Pointer and keys ----
let mods = 0;
const mouse = (type, [x, y], extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, modifiers: mods, ...extra });
async function click(p, ctrl = false) {
  mods = ctrl ? 2 : 0;
  await mouse("mouseMoved", p, { buttons: 0, button: "none" });
  await mouse("mousePressed", p);
  await mouse("mouseReleased", p);
  mods = 0;
  await sleep(150);
}
async function drag(from, to, steps = 12, until) {
  await mouse("mouseMoved", from, { buttons: 0, button: "none" });
  await mouse("mousePressed", from);
  for (let k = 1; k <= steps; k++) {
    const p = [from[0] + ((to[0] - from[0]) * k) / steps, from[1] + ((to[1] - from[1]) * k) / steps];
    await mouse("mouseMoved", p);
    await sleep(15);
    if (until && (await until())) { await mouse("mouseReleased", p); return; }
  }
  await mouse("mouseReleased", to);
  await sleep(150);
}
const key = async (k, text) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, ...(text ? { text } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k }); await sleep(100); };
const type = (text) => send("Input.insertText", { text });
const tool = (name) => run(`document.querySelector('button[aria-label="${name}"]').click()`);

// ---- The drawing, read back as the lab journal would (getMolRxnfile), on the screen ----
async function drawing() {
  const text = await run("getMolRxnfile()"), atoms = [], bonds = [];
  for (const block of text.startsWith("$RXN") ? text.split("$MOL\n").slice(1) : [text]) {
    const lines = block.split("\n"), na = +lines[3].slice(0, 3), nb = +lines[3].slice(3, 6), base = atoms.length;
    for (let k = 0; k < na; k++) { const s = lines[4 + k]; atoms.push({ el: s.slice(31, 34).trim(), x: +s.slice(0, 10) / 1.5, y: +s.slice(10, 20) / 1.5 }); }
    for (let k = 0; k < nb; k++) { const s = lines[4 + na + k]; bonds.push({ a: base + +s.slice(0, 3) - 1, b: base + +s.slice(3, 6) - 1, order: +s.slice(6, 9) }); }
  }
  const v = await run(`(() => { const s = document.getElementById("canvas"), b = s.viewBox.baseVal, r = s.getBoundingClientRect(); return [b.x, b.y, b.width, b.height, r.left, r.top, r.width, r.height]; })()`);
  const at = (a) => [v[4] + ((a.x * L - v[0]) * v[6]) / v[2], v[5] + ((-a.y * L - v[1]) * v[7]) / v[3]];
  const nbrs = (i) => bonds.filter((b) => b.a === i || b.b === i).map((b) => ({ j: b.a === i ? b.b : b.a, order: b.order }));
  return { atoms, bonds, at, nbrs, canvas: v.slice(4) };
}

// ---- Pictures: what is drawn (structures, arrows, marks, the rotation handle), the label box and the search panel
// when open, with a margin; no status text, so one picture serves both languages. The pointer is moved out of the way.
let canvasBox;
async function shot(name) {
  const [x, y, w, h] = canvasBox;
  await mouse("mouseMoved", [x + w - 4, y + h - 4], { buttons: 0, button: "none" });
  await sleep(250);
  const box = await run(`(() => {
    const rs = [...document.querySelectorAll("#canvas > g")].map((g) => g.getBoundingClientRect()).filter((r) => r.width || r.height);
    for (const s of [".webpanel", ".labelbox"]) { const e = document.querySelector(s); if (e && !e.hidden && getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width) rs.push(e.getBoundingClientRect()); }
    return rs.length ? [Math.min(...rs.map((r) => r.left)), Math.min(...rs.map((r) => r.top)), Math.max(...rs.map((r) => r.right)), Math.max(...rs.map((r) => r.bottom))] : null;
  })()`);
  const m = 24, [x0, y0, x1, y1] = box ?? [x + w * 0.3, y + h * 0.3, x + w * 0.5, y + h * 0.6];
  const clip = { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), width: Math.max(160, x1 - x0 + 2 * m), height: Math.max(110, y1 - y0 + 2 * m), scale: 1 };
  const r = await send("Page.captureScreenshot", { format: "webp", quality: 82, clip });
  writeFileSync(join(OUT, `${name}.webp`), Buffer.from(r.result.data, "base64"));
  console.log("  ", name);
}

try {
  mkdirSync(OUT, { recursive: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 760, height: 470, deviceScaleFactor: 1.5, mobile: false });
  await send("Page.navigate", { url: URL_ });
  await sleep(2500);
  await run(`document.querySelectorAll("dialog[open]").forEach((x) => x.close())`); // the help, shown on startup in a new profile
  await sleep(200);
  let d = await drawing();
  canvasBox = d.canvas;
  const [cx, cy, cw, ch] = canvasBox, middle = [cx + cw * 0.35, cy + ch * 0.55];

  console.log("1 ring");
  await shot("01-ring-before");
  await tool("Benzene");
  await click(middle);
  await shot("01-ring-after");

  console.log("2 bond");
  await tool("Single bond");
  d = await drawing();
  const top = d.atoms.reduce((b, a, i) => (a.y > d.atoms[b].y ? i : b), 0);
  await shot("02-bond-before");
  await click(d.at(d.atoms[top]));
  await shot("02-bond-after");

  console.log("3 label");
  await key("C", "C");
  await sleep(200);
  await type("H2COOH");
  await shot("03-label-before");
  await key("Enter");
  await sleep(300);
  await shot("03-label-after");

  console.log("4 web search");
  await run(`document.querySelector(".webfield").focus()`);
  await type("ethanol");
  await key("Enter");
  for (let k = 0; k < 60 && !(await run(`!!document.querySelector(".webpanel .thumb")`)); k++) await sleep(250);
  await shot("04-web-before");
  await run(`document.querySelector(".webpanel .thumb").click()`);
  await sleep(400);
  d = await drawing();
  await click([cx + 6, cy + ch - 6]); // an empty click ends the selection
  await shot("04-web-after");

  console.log("5 arrow");
  d = await drawing();
  const acid = d.atoms.filter((a) => a.el !== "H"), ethO = d.atoms.findIndex((a, i) => a.el === "O" && d.nbrs(i).length === 1 && d.nbrs(d.nbrs(i)[0].j).every((n) => d.atoms[n.j].el !== "O" || n.j === i) && d.nbrs(d.nbrs(i)[0].j).length === 2);
  const ethanolAtoms = [ethO, d.nbrs(ethO)[0].j, ...d.nbrs(d.nbrs(ethO)[0].j).map((n) => n.j)].filter((v, k, s) => s.indexOf(v) === k);
  const right = Math.max(...ethanolAtoms.map((i) => d.atoms[i].x)), left = Math.min(...ethanolAtoms.map((i) => d.atoms[i].x));
  const acidRight = Math.max(...acid.filter((_, i) => !ethanolAtoms.includes(i)).map((a) => a.x)), yMid = d.atoms[ethO].y;
  await shot("05-arrow-before");
  await tool("Plus sign");
  await click(d.at({ x: (acidRight + left) / 2 + 0.2, y: yMid }));
  await tool("Reaction arrow");
  await click(d.at({ x: right + 1.5, y: yMid }));
  await shot("05-arrow-after");

  console.log("6 product");
  d = await drawing();
  const carbonyl = d.atoms.findIndex((a, i) => a.el === "C" && d.nbrs(i).some((n) => n.order === 2 && d.atoms[n.j].el === "O") && d.nbrs(i).some((n) => n.order === 1 && d.atoms[n.j].el === "O"));
  const oh = d.nbrs(carbonyl).find((n) => n.order === 1 && d.atoms[n.j].el === "O").j;
  const ethanolO = d.atoms.findIndex((a, i) => a.el === "O" && i !== oh && d.nbrs(i).length === 1 && d.nbrs(i)[0].order === 1);
  await click(d.at(d.atoms[carbonyl]));
  await click(d.at(d.atoms[ethanolO]));
  await shot("06-product-before");
  await click(d.at(d.atoms[oh]));
  await sleep(300);
  await shot("06-product-after");
  await key("Enter"); // keep the byproduct (water) and end its selection

  console.log("7 turn");
  await tool("Select");
  d = await drawing();
  // The product's ester carbon (C=O and C–O), after the arrow; the water further right is the byproduct.
  const prodC = d.atoms.findIndex((a, i) => i > ethanolO && a.el === "C" && d.nbrs(i).some((n) => n.order === 2 && d.atoms[n.j].el === "O") && d.nbrs(i).some((n) => n.order === 1 && d.atoms[n.j].el === "O"));
  await click(d.at(d.atoms[prodC]), true);
  const handle = async () => {
    const dd = await drawing(), sel = await run(`(() => { const c = document.querySelector("#canvas circle.rotdisc"); if (!c) return null; const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    return { dd, sel };
  };
  let h = await handle();
  await shot("07-turn-before");
  await drag(h.sel, [h.sel[0] + 70, h.sel[1] + 12], 14);
  await shot("07-turn-after");

  console.log("8 bond on the grid");
  d = await drawing();
  // The product's bond from the ring to CH2: a ring carbon (three ring-like neighbours) and the CH2 next to the ester C.
  const pIdx = d.atoms.map((_, i) => i).filter((i) => d.atoms[i].x > d.atoms[ethanolO].x + 1.5);
  const ch2 = pIdx.find((i) => d.atoms[i].el === "C" && d.nbrs(i).length === 2 && d.nbrs(i).some((n) => d.nbrs(n.j).some((m) => m.order === 2 && d.atoms[m.j].el === "O")));
  const ringC = d.nbrs(ch2).find((n) => !d.nbrs(n.j).some((m) => d.atoms[m.j].el === "O")).j;
  const [p1, p2] = [d.at(d.atoms[ch2]), d.at(d.atoms[ringC])];
  await click([cx + 6, cy + ch - 6]); // an empty click ends the selection of the whole molecule
  await click([(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2]);
  h = await handle();
  await shot("08-grid-before");
  await drag(h.sel, [h.sel[0] + 260, h.sel[1] + 40], 80, async () => (await run(`document.getElementById("note").textContent`)) === "90°");
  await sleep(250);
  await shot("08-grid-after");

  console.log("9 flip");
  h = await handle();
  await shot("09-flip-before");
  await click(h.sel);
  await sleep(120);
  await click(h.sel);
  await sleep(250);
  await shot("09-flip-after");

  console.log("10 clean up");
  await click([cx + 6, cy + ch - 6]); // an empty click ends the selection
  // Ethanol moved out of the row (Ctrl+click selects it whole, then drag it), so Clean up has something to put right.
  d = await drawing();
  const eo = d.at(d.atoms[ethanolO]);
  await click(eo, true);
  await drag(eo, [eo[0] + 25, eo[1] + 70], 12);
  await click([cx + 6, cy + ch - 6]);
  await shot("10-clean-before");
  await tool("Clean up structure");
  await sleep(400);
  await shot("10-clean-after");
} finally {
  ws.close();
  edge.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
