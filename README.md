# VectorMol 2

A lean editor for structures and reaction equations, embedded in a lab journal. It is offered **next to** the old VectorMol, as a handler of its own called `VectorMol2`, in the folder `VecMol2/`. The old VectorMol stays as it is, and each user chooses the editor they want in the settings. VectorMol 2 uses the same interface as the old VectorMol, so the lab journal's transfer code needs no change; the new handler only has to be registered (see below). It needs no chemistry engine and no network. The only exception is the optional PubChem search.

## Installing

The finished build is in this repository: **`dist/VecMol2/`**, a folder of plain HTML, CSS, JavaScript and font files (about 580 KB), and the same folder packed as **`VecMol2.zip`** (about 315 KB; it unpacks to `VecMol2/`). Copy it into the lab journal's web folder, next to the old `VecMol/`, and register the handler (below). Nothing is installed on the server: no Node.js, no PHP extension, no database change. The web server serves the files as it serves any others.

### Updating on the server

Each release comes as `VecMol2-<version>.tar.gz` (for Linux servers) and `VecMol2-<version>.zip`, with its SHA-256 on the release page. There is nothing to run and no updater: the folder `VecMol2/` is swapped for the new one. The editor's Info page (**?**) and `VecMol2/VERSION.txt` show the version. On a Linux server, in the lab journal's web folder (the one that holds `VecMol/` and `VecMol2/`):

```sh
sha256sum VecMol2-1.0.0.tar.gz              # the same as on the release page?
mkdir VecMol2.new
tar -xzf VecMol2-1.0.0.tar.gz -C VecMol2.new --no-same-owner
mv VecMol2 VecMol2.old && mv VecMol2.new/VecMol2 VecMol2
rm -rf VecMol2.old VecMol2.new
```

The files are readable by all and writable by their owner only (644, folders 755), so the web server can read them and nobody else can change them. Users get the new version the next time they open the editor; a page left open keeps the old one until it is reloaded. Going back works the same way with the older package.

## Building

Only needed to change the editor. After a change, run `npm run build`, pack `dist/VecMol2/` again as `VecMol2.zip`, and commit both with the source, so the repository always holds a build that matches it. A release (`npm run release -- x.y.z`) does all of that, sets the version, tags it and puts the packages into GitLab: see `docs/release.md`.

The help's worked example (phenylacetic acid ethyl ester) shows each step before and after, as pictures in `public/help/`. When the editor's look changes, make them again: build, start the test server (`npm run labjournal`), run `node test/helpshots.mjs` (it drives the editor in headless Microsoft Edge and needs the internet for its PubChem step), then build again.

Needs Node.js 22 or later. The repository holds everything it builds from; it depends on nothing but Vite and TypeScript.

```
npm install          # Vite and TypeScript; .npmrc blocks install scripts
npm run dev          # develop at http://localhost:1430
npm run build        # type-check, then build dist/VecMol2/
npm run preview      # serve the build at http://localhost:1431
```

The editor has an Info and help page (the **?** button, or the ? key) with a short guide and the credits.

## Trying it without a lab journal

`npm run labjournal`, or a double-click on `Testserver starten.cmd` on Windows, starts a small web server that only this computer can reach, using Node.js alone. Then go to http://localhost:8000/test/labjournal.html (the `.cmd` opens it). Closing the window stops the server. That page plays the lab journal, as `editWin.php` does in open enventory:
- it loads the editor from `dist/VecMol2/` in an iframe
- it hands it a molfile with `setMolRxnfile()`
- **OK** takes the drawing back with `getMolRxnfile()`, or shows why it was refused
- it can add a template as the lab journal sends one

The test page and its server (`test/`) are for trying things out only; they do not go on the server.

## Registering it in the lab journal

The Sciformation ELN and open enventory both let you register editors. The steps below are for open enventory, from its code; the Sciformation ELN, which grew out of open enventory, registers editors in its own way, which Felix Rudolphi knows.

Four small changes, all in `lib_applet.php` and `lib_language*.php`. The transfer functions in `lib/rxnfile.js` (`putMolfile`, `putRxnfile`, `getMolfile`, `getRxnfile`, `isAppletReady`) need nothing: their `default:` branches already call `setMolRxnfile`, `getMolRxnfile` and `isReady`, which VectorMol 2 has.

1. **`lib_applet.php`, lines 27–28:** add it to the editors a user can choose:

   ```php
   $available_applets=array("VectorMol","VectorMol2","ketcher","ketcher2","ChemDoodle","MarvinJS");
   $available_rxn_applets=array("VectorMol","VectorMol2","ketcher","ketcher2","ChemDoodle");
   ```

2. **`lib_applet.php`, `getAppletHTML1()`:** before `default: case "VectorMol":`, add its own case. Without it, `default:` loads the old VectorMol.

   ```php
   case "VectorMol2":
       $retval.="<iframe src=\"VecMol2/index.html?mode=".($paramHash["mode"]??"")."&lang=".$lang."&embedded=true&v3000=true\" onLoad=\"loadTemplates(this);\" id=";
   break;
   ```

3. **`lib_applet.php`, `getAppletHTML2()`:** before `case "VectorMol": default:`, add its credit line:

   ```php
   case "VectorMol2":
       $appletVal="></iframe>".$copyPasteText."<td style=\"background-color:white;color:black\"><span class=\"very_small\">VectorMol 2, Apache License 2.0</span></td></tr></table>";
   break;
   ```

4. **`lib_language.php`** (and the other language files): add its name for the settings list:

   ```php
   "VectorMol2" => "VectorMol 2",
   ```

Optional, once it has been tested: template editing (`lib_settings.php`, `"force" => "VectorMol"`, because only VectorMol can handle ATT lines) can use `"VectorMol2"`, which reads and writes `M  ATT` too.

To switch the web search off for everyone, add `&web=off` to the iframe address in step 2.

## How the lab journal talks to the editor

The editor runs in an iframe. The lab journal calls functions on the iframe's `contentWindow`. The editor never sends anything by itself: the lab journal pulls the structure when the user confirms (OK).

### Page address

```
VecMol2/index.html?mode=mol|rxn|tmpl&lang=de|en&embedded=true[&v3000=true][&format=v3000|v2000][&web=off][&readonly=true]
```

| Parameter | Effect |
|---|---|
| `mode=mol` | Structures only: no reaction arrow and no plus sign |
| `mode=rxn` (default) | Structures and reaction equations |
| `mode=tmpl` | Also shows the tool that sets the template's attachment point (`M  ATT`) |
| `lang` | Interface language: `de` for German; anything else, or none, is English (the default) |
| `embedded=true` | Toolbar for the lab journal: Export MOL/RXN, but no New or Open |
| `v3000=true` | Allows V3000: `getMolRxnfile()` then returns V3000 (η and coordinative bonds as drawn) unless the user chose V2000 in the settings. open enventory sets it (step 2 above). **Without it the editor hands on V2000 only**, whatever was chosen, and greys the V3000 choice out: a lab journal that reads V2000 only (the Sciformation ELN) leaves it off. |
| `format=v3000` or `v2000` | Fixes the format `getMolRxnfile()` returns (`v3000` also allows V3000); the editor's settings then show it but do not let it be changed. |
| `web=off` | No structure search on the web |
| `readonly=true` | A structure viewer, as VectorMol's: no toolbar, no edits; a drag moves the view, the wheel zooms. `setReadOnly()` switches it at any time. |

### Functions on `window`

| Function | Direction | Contents |
|---|---|---|
| `isReady` (boolean) | Lab journal reads | `true` as soon as the page has loaded. There is no engine to wait for. |
| `setMolRxnfile(text)` | Lab journal to editor | Shows the structure. `text` is a molfile (V2000 or V3000), an RXN file or an SD file. An empty string clears the editor. Synchronous. |
| `getMolRxnfile()` | Editor to lab journal | Returns the drawing as text, synchronously: an RXN file when it has a reaction arrow, otherwise a molfile, in V2000, or in V3000 where the lab journal allows it (`v3000=true`: then V3000 unless the user chose V2000; `format` fixes either). A drawing V3000 cannot hold yet (polymer brackets) is returned as V2000. An empty drawing returns an empty molfile. **It throws an error** if the drawing has a label the editor cannot read. The lab journal then writes nothing, and the editor's status bar names the label. |
| `addTemplate(base64)` | Lab journal to editor | Adds one of the lab journal's templates: a molfile, compressed with zlib (PHP `gzcompress`), in base64. The template's `M  ATT` line gives its attachment atom, shortcut and name. |
| `labjournalSearch(code)` | Set by the lab journal, called by the editor | Optional. The lab journal's structure search: see below. |

### Functions for tools built on the editor

VectorMol lets a page work with the editor from outside: highlight atoms, colour parts, turn the drawing, and listen for changes (Sciformation's naming tool and its VectorMol demo do this). VectorMol 2 offers the same functions under the same names. Its object model (`st.getCurrentReaction()`, `Selection`, `attachTemplate`) is VectorMol's own and is not copied; `getAtoms()` and `findAtoms()` read the drawing instead, and `setMolRxnfile()` changes it.

Atoms and bonds are numbered as the molfile `getMolRxnfile()` returns lists them, **from 0**, as VectorMol numbers them. `part` is the `$MOL` block of an RXN file (reactants, then products, then reagents); for a molfile leave it out or give 0. Highlights, colours and numbers are **for display only**: they go into no molfile, take no undo step and fire no change event.

| Function | Effect |
|---|---|
| `highlightAtom(atoms, part, on = true, colour)` | A pale disc behind each atom (a number or a list). `on = false` takes it off. The colour is any CSS colour; unset is orange. |
| `highlightBond(bonds, part, on = true, colour)` | A pale band behind each bond. |
| `unhighlightAtoms(part)`, `unhighlightBonds(part)`, `unhighlightAll(part)` | Takes the highlights off (all parts when `part` is left out). |
| `setColor(colour, atoms, part)` | The atoms (all, when none are given) and the bonds between them drawn in one colour, as VectorMol's `Reaction.setColor`. No colour gives them their own back. |
| `setAtomColors(colours, part)` | Each atom's colour, from a list by atom number or an object `{3: "red"}`; an empty entry gives the atom its own back. |
| `setDisplayAtomNumbers(on)`, `getDisplayAtomNumbers()` | Shows each atom's number (from 1) beside it. |
| `zoomIn()`, `zoomOut()`, `zoomFit(max)` | The view; `zoomFit` fits the drawing to the window, at no more than `max` (1.5 by default). |
| `rotate3D(x, y)` | Turns the whole drawing in space about its middle, by `x` radians up and down and `y` across, for animations, as VectorMol's `Selection.rotate3D` on everything. |
| `getSVG(title, description)` | The drawing as an SVG document (text). `saveSVG(name)` downloads it, `saveFile(name)` downloads the MOL or RXN file. |
| `setReadOnly(on)`, `getReadOnly()` | The viewer mode of `readonly=true`. |
| `getMode()` | `mol`, `rxn` or `tmpl`. |
| `clearReaction()` | Empties the drawing. |
| `getSelectionAsMolfile()`, `getNonselectionAsMolfile()` | The selected atoms, or the others, as a molfile. |
| `getAtoms(part)` | Each atom: `{ index, label, text, charge, isotope, radical, x, y, z }` (`text` is a label such as OMe or R1). |
| `findAtoms(label, part)` | The numbers of the atoms with this element or label (`findAtoms("R1")`). |

**Changes.** After every change to the drawing, the editor fires a `change` event on its own window, as VectorMol does, and also posts `{ vecmol: "changed" }` to the parent. A page listens with `frame.contentWindow.addEventListener("change", e => …)` or jQuery's `$(frame.contentWindow).on("change", …)`; `e.detail.vecmol` is `true` for the editor's own event (a change event of an input field also reaches the window). A tool can then read the drawing with `getMolRxnfile()`, highlight what it found, and so on:

```js
const vm = document.getElementById("editor").contentWindow;
vm.addEventListener("change", (e) => {
  if (!e.detail?.vecmol) return;
  vm.unhighlightAll();
  vm.highlightAtom(vm.findAtoms("N"));   // every nitrogen, pale orange
});
```

### Structure search in the lab journal (`labjournalSearch`)

When the user types a lab journal code into the editor's search field and presses Return, the editor asks the lab journal for that entry's product instead of PubChem.

- **Codes:** three letters, then a number, with an optional hyphen or space: `GOZ-123`, `GOZ 123`, `goz123`. The editor passes the code in capitals (`GOZ123` stays without a hyphen).
- **The function:** the lab journal sets it on the editor's window as it loads the editor (next to `addTemplate`):

  ```js
  JME.contentWindow.labjournalSearch = async (code) => {
    const r = await fetch("lookupStructure.php?code=" + encodeURIComponent(code), { credentials: "same-origin" });
    if (!r.ok) throw new Error("Lookup failed (" + r.status + ")");
    return await r.text(); // the product's molfile, or "" when the entry has none
  };
  ```

  The name `lookupStructure.php` is only an example. The request goes to the lab journal's own server with the user's session, so its rights apply.
- **The answer:** one structure, the product of that entry, as a molfile (V2000 or V3000). It may return the text directly or a promise of it.
  - An empty string means not found. The editor says so in its search panel.
  - A thrown error (or rejected promise) means the lookup failed. The editor shows the error's message, so it should be one the user can read.
- **In the editor:** the molfile is read like any opened file (size limit, unreadable labels marked), its hydrogens are hidden, it is scaled to the preset bond length, and it is placed selected beside the drawing.
- **Without the function** (the editor on its own, or a lab journal that does not set it), codes go to PubChem like any other text.
- The search field is not shown with `web=off`.
- `test/labjournal.html` sets a stand-in: a window that shows the code and the molfile it would send back, with buttons for an answer, an empty answer and an error.

### What a molfile from the editor contains

- **Format:** MDL V2000; V3000 only where the lab journal allows it (`v3000=true`, as open enventory: then V3000 unless the user chooses V2000 in the settings; `format` fixes either); bond length 1.5 Å, program line `  VectorMol2`. What follows describes V2000. In V3000 a π ligand is one bond from the metal to a star atom in its middle that lists the ligand's atoms (`ENDPTS=(…) ATTACH=ALL`), a donor's bond is coordinative (type 9), residues are superatom S-groups; open enventory stores it as V2000, the drawing (π ligands, coordinative bonds) kept in `M  ZZE` lines, and hands VectorMol 2 V3000 again from them; every other editor and every older lab journal sees plain V2000.
- **Atoms:** atom-map numbers are kept. Charges, isotopes and radicals are written as `M  CHG`, `M  ISO` and `M  RAD` lines. A structure turned in 3D (Ctrl and the rotation handle) keeps its depth as the z coordinate; otherwise z is 0.
- **Bonds:** wedges (1), hashes (6), wavy bonds (4) and any bonds (8). Rings are written as drawn (see metal complexes below for π ligands).
- **Metal complexes**, so that open enventory works out the right formula (it takes each atom's hydrogens as its valence less all its bond orders, a bond to a metal included, and counts a type 8 bond as 0):
  - a π ligand (drawn with the η tool, a bond to a ring's middle), as V2000 lab journals hold it (ISIS, VectorMol 1): Cp, arenes, C7H7 and allyl with a single bond from the metal to each of their atoms and their own bonds single (Cp C5H5, allyl C3H5, no radical needed); an η2 olefin or alkyne and a diene (bonds to the middle of its double bonds) with no bond to the metal, its double bonds kept (read back as a separate molecule). The earlier form (piForm `any`: type 8 to each atom, the ring aromatic, an open chain alternating with a radical on the end of an odd one) stays available for the lab journal's setting;
  - a donor that is saturated without the metal (PPh3, amines, pyridine, a C=O or ether O, a halide's bond to a second metal): type 8; two σ bonds to the atoms of a double bond (a metallacyclopropene) stay single and are read back as drawn;
  - terminal CO as C−≡O+, a carbene next to N, O or S (NHC) with its free pair (MDL singlet), each with a type 8 bond;
  - σ bonds (M–Cl, M–CH3, M–Ph, an acetate's O–M) and metal–metal bonds stay single.

  Reading does the reverse, so a complex comes back as it was drawn. Checked against open enventory's own hydrogen rule on the organometallic templates: ferrocene C10H10Fe, [(allyl)PdCl]2 C6H10Cl2Pd2, PEPPSI-IPr C32H40Cl3N3Pd, Ni(CO)4 C4NiO4.
- **Residues** (OMe, CO2Et, Ph, Boc…) and named groups (Ctrl+G, such as Linker) are drawn out as atoms. Each one is listed as a superatom S-group (`M  STY … SUP`, `SAL`, `SBL`, `SMT`), so a reader can show it as its label again.
- **Repeat units:** brackets labelled n (or another letter) are a polymer S-group (`M  STY … SRU`, with `SAL`, `SBL`, `SMT`, `SCN` and the brackets as `SDI`). Brackets with a number are a multiple group (`MUL`): the unit is drawn out that many times, joined head to tail, with `SPA` naming the unit as drawn, so the formula and weight the lab journal works out are right (a hydrate's water: the copies stand apart). Reading does the reverse.
- **Generic query labels:**
  - R, R1 to R99: written as `R#` with an `M  RGP` line
  - A, Q, X: written as the atom symbol
  - any other generic (M, G, ALK, ARY…): written as a carbon with the label as its alias (`A` line), as ChemDraw writes it
  
  The lab journal decides what it accepts.
- **Templates:** `M  ATT  1 aaa shortcuts   name`, as open enventory writes it (`lib_molfile.php`).
- **Reactions:** an RXN file holds the reactants, then the products, then any reagents (the third count). open enventory adds reagents to the reactants.
- **Labels the editor cannot read** never leave it. They are refused when typed, marked red when they come from a file, and `getMolRxnfile()` throws while any remain.
- **SMILES:** the editor writes none. The lab journal makes its own canonical SMILES from the molfile.

### The sequence in open enventory (`editWin.php`, `lib/rxnfile.js`)

1. The lab journal opens the popup `editWin.php`, which loads this page (when VectorMol2 is the chosen handler) in the iframe `JME`. On the iframe's load event it calls `addTemplate()` once for each template.
2. `editWin.php` polls `isReady` every 300 ms, at most 40 times, then calls `setMolRxnfile()` with the molfile from the lab journal's hidden field (through `putMolfile`/`putRxnfile`).
3. The user edits. Nothing is handed over while they do.
4. OK (`okClicked()`) calls `getMolRxnfile()` (through `getMolfile`/`getRxnfile` and `fixMolfile`) and writes the result into the hidden field. The field's `onchange` sends it to the server, which reads it with `readMolfile()`. The popup then closes.
5. Closing the popup without OK cancels: nothing is handed back.

open enventory has an adapter like this for each editor it offers (VectorMol, Marvin JS, Ketcher, ChemDoodle), chosen by the `applet_code` and `applet_rxn_code` settings. VectorMol 2 uses the VectorMol adapter unchanged, under its own name.

## Files

| File | Contents |
|---|---|
| `index.html` | The page the lab journal loads |
| `src/main.ts` | Tools, mouse and keyboard, panels, the interface above |
| `src/mdl.ts` | Reads and writes MOL and RXN files |
| `src/chemistry.ts` | Residues drawn out as atoms, clean-up |
| `src/brackets.ts` | Repeat units: what brackets hold, how they are drawn, SRU and MUL in molfiles |
| `src/web.ts` | PubChem search (only the typed text is sent, and only on Return) |
| `src/info.ts` | The Info and help page, with the credits |
| `src/style.ts` | Drawing sizes (ACS Document 1996) and label measuring |
| `src/v3000.ts` | Reads V3000 molfiles |
| `src/vecmol.css`, `src/theme.css` | The editor's look, its colours (light and dark), and the drawing sizes (ACS Document 1996) |
| `src/templates.json` | The templates: aromatics, heterocycles, amino acids, organometallics, ligands (made by `scripts/templates.mjs`) |
| `src/core/` | The engine: the drawing model (`model.ts`), editing (`edit.ts`), drawing (`draw.ts`), labels (`labels.ts`), rings (`rings.ts`), valence (`chem.ts`), 2D layout for Clean Up (`layout.ts`) |
| `src/import/` | ChemDraw's CDXML (`cdxml.ts`, `xml.ts`) and BIOVIA Draw's SKC (`skc.ts`). Binary ChemDraw files (CDX) are not read: save them as CDXML, or copy and paste |

## Where the code comes from

VectorMol 2 is written for the Goossen group and runs on its own engine (`src/core/`): nothing in it comes from another
editor or chemistry toolkit. It keeps VectorMol's interface to the lab journal.

## Licence

Apache License 2.0 (`LICENSE`). The credits are in `NOTICE` and on the editor's Info page.
