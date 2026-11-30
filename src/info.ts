// Info and help: a short guide, the transfer to the lab journal, and the credits and licences. Built from DOM nodes
// (no markup strings), opened by the ? button or the ? key, closed by Escape or the close button.
import own from "../package.json" with { type: "json" };

type Child = Node | string | false | undefined;
function h(tag: string, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

export function infoDialog(de: boolean, showHelpOnStartup: () => boolean, setShowHelpOnStartup: (show: boolean) => void): HTMLDialogElement {
  const T = (en: string, g: string) => (de ? g : en);
  const row = (keys: string, what: string) => h("tr", {}, h("th", { scope: "row" }, keys), h("td", {}, what));
  // One step of the worked example: what to do, and the drawing before and after (help/NN-name-before|after.webp, made by
  // test/helpshots.mjs).
  const step = (n: number, name: string, en: string, g: string) => {
    const pic = (when: "before" | "after") => h("img", { src: `help/${String(n).padStart(2, "0")}-${name}-${when}.webp`, alt: when === "before" ? T(`Step ${n}, before`, `Schritt ${n}, vorher`) : T(`Step ${n}, after`, `Schritt ${n}, nachher`), loading: "lazy" });
    return h("figure", { class: "step" }, h("figcaption", {}, h("strong", {}, `${n}. `), T(en, g)), h("div", { class: "pair" }, pic("before"), h("span", { "aria-hidden": "true" }, "→"), pic("after")));
  };
  const d = document.createElement("dialog");
  d.className = "info";
  d.setAttribute("aria-labelledby", "info-title");
  const close = h("button", { type: "button", class: "close", "aria-label": T("Close", "Schließen") }, "×");
  close.addEventListener("click", () => d.close());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // a click on the backdrop
  d.append(
    h("header", {}, h("h1", { id: "info-title" }, "VectorMol 2"), h("span", { class: "version" }, T(`version ${own.version}`, `Version ${own.version}`)), close),
    h("div", { class: "body" },
      h("p", {}, T("A lean editor for structures and reaction equations in the lab journal. It runs in the browser, needs no installation and works offline; only the web search uses the internet. Hold the pointer over a button to see its name.",
        "Ein schlanker Editor für Strukturen und Reaktionsgleichungen im Laborjournal. Er läuft im Browser, braucht keine Installation und arbeitet offline; nur die Websuche nutzt das Internet. Den Zeiger auf einen Knopf halten zeigt seinen Namen.")),

      h("h2", {}, T("Drawing", "Zeichnen")),
      h("ul", {},
        h("li", {}, T("Bonds (single, double, triple, wedge, hashed wedge, wavy, any): all on one button; hold it or right-click it to choose, or click it again once it is on. Click empty space or an atom to add a bond; drag to draw it where you want (15° steps). Click a bond to change it: a single bond becomes double, a double bond moves its second line. Drawing over a bond raises its order.",
          "Bindungen (Einfach, Doppel, Dreifach, Keil, Strichkeil, Wellenbindung, beliebige Bindung): alle auf einem Knopf; lang drücken, rechts anklicken oder, wenn er schon aktiv ist, noch einmal anklicken zum Wählen. Freie Fläche oder Atom anklicken fügt eine Bindung an; Ziehen zeichnet sie in die gewünschte Richtung (15°-Schritte). Klick auf eine Bindung ändert sie: Einfach- wird Doppelbindung, bei der Doppelbindung wandert die zweite Linie. Über eine Bindung zeichnen erhöht ihre Ordnung.")),
        h("li", {}, T("Chain: click adds three bonds in a zigzag; drag to draw a chain as long as you like.",
          "Kette: Klick fügt drei Bindungen im Zickzack an; Ziehen zeichnet eine beliebig lange Kette.")),
        h("li", {}, T("Rings (one button: benzene, 3 to 8; hold it, or click it again once it is on, for the others): click empty space, an atom (the ring shares it) or a bond (the ring is fused onto it); drag from an atom to choose the direction.",
          "Ringe (ein Knopf: Benzol, 3 bis 8; lang drücken oder, wenn er schon aktiv ist, noch einmal anklicken für die anderen): freie Fläche, ein Atom (der Ring teilt es) oder eine Bindung (der Ring wird ankondensiert) anklicken; von einem Atom aus ziehen bestimmt die Richtung.")),
        h("li", {}, T("Templates: choose one in the Templates panel, then click empty space, an atom or a bond, as with rings.",
          "Vorlagen: im Vorlagen-Fenster wählen, dann wie bei Ringen freie Fläche, Atom oder Bindung anklicken.")),
        h("li", {}, T("π complexes (η, in the bonds button's menu: hold it, or click it again once it is on): drag from the metal into a ring (η5 Cp, η6 arene: drawn aromatic, with its circle; for η4 on a diene select its four atoms first: one bond to each double bond), onto the middle atom of an allyl group (η3: drawn with single bonds and an arc, whatever bonds it had) or onto a double bond (η2); the bond goes to the middle. A click on a ligand already bonded to the metal turns that bond into an η bond. Or select the ligand's atoms and click the metal. Dragged from a ring into empty space, the tool puts a new metal there and asks for its label (Fe, Cr…).",
          "π-Komplexe (η, im Menü des Bindungsknopfs: lang drücken oder, wenn er schon aktiv ist, noch einmal anklicken): vom Metall in einen Ring (η5-Cp, η6-Aren: aromatisch mit Kreis gezeichnet; für η4 an einem Dien vorher seine vier Atome markieren: je ein Strich zu jeder Doppelbindung), auf das mittlere Atom einer Allylgruppe (η3: mit Einfachbindungen und Bogen gezeichnet, egal wie sie vorher aussah) oder auf eine Doppelbindung (η2) ziehen; die Bindung geht zur Mitte. Ein Klick auf einen Liganden, der schon an das Metall gebunden ist, macht daraus eine η-Bindung. Oder die Atome des Liganden auswählen und das Metall anklicken. Vom Ring ins Leere gezogen, setzt das Werkzeug dort ein neues Metall und fragt nach seiner Beschriftung (Fe, Cr …).")),
        h("li", {}, T("Repeat units (brackets button): drag a box round the unit, or click a structure to bracket all of it, then type n (a polymer) or a number (an oligomer, or the 3 of a hydrate's water) and press Return. Click the brackets again with the tool to change the label; empty removes them.",
          "Wiederholungseinheiten (Klammer-Knopf): einen Rahmen um die Einheit ziehen oder eine Struktur anklicken, um sie ganz einzuklammern, dann n (Polymer) oder eine Zahl (Oligomer, oder die 3 beim Kristallwasser) eingeben und Return drücken. Erneuter Klick mit dem Werkzeug auf die Klammern ändert die Beschriftung; leer entfernt sie.")),
        h("li", {}, T("Groups (group button or Ctrl+G), as in VectorMol: select the atoms, then group them. With at most one bond leaving them they get a name (a superatom, such as Linker or Boc); with exactly two, brackets for a repeat unit. Ungroup: Ctrl+Shift+G or Ctrl+U over the group, or the button's menu.",
          "Gruppen (Gruppen-Knopf oder Strg+G), wie in VectorMol: die Atome auswählen, dann gruppieren. Führt höchstens eine Bindung heraus, bekommen sie einen Namen (Superatom, etwa Linker oder Boc); bei genau zwei Klammern für eine Wiederholungseinheit. Auflösen: Strg+Umschalt+G oder Strg+U über der Gruppe, oder im Menü des Knopfs.")),
      ),

      h("h2", {}, T("Atoms and labels", "Atome und Beschriftungen")),
      h("ul", {},
        h("li", {}, T("The field “Atom/group” (empty means carbon): type an element, abbreviation (OMe, CO2Et, Ph, Boc, TBS, P(tBu)3) or query label (R, R1, X, A, Q, M), or hold it (or click it again once the cursor is in it) for a list of the common atoms and groups. It is active as soon as it can be read, the bond tool off: click atoms to make them that, or empty space for a new one.",
          "Das Feld „Atom/Rest“ (leer heißt Kohlenstoff): ein Element, Kürzel (OMe, CO2Et, Ph, Boc, TBS, P(tBu)3) oder Abfragesymbol (R, R1, X, A, Q, M) eintippen, oder lang drücken (oder noch einmal anklicken, wenn der Cursor schon darin steht) für eine Liste der häufigen Atome und Reste. Es ist aktiv, sobald es lesbar ist, das Bindungswerkzeug aus: Atome anklicken macht sie dazu, freie Fläche setzt ein neues.")),
        h("li", {}, T("Then a bond button: the bond tool again, each new bond ending on the field's atom (single bond and F, four clicks on B: BF4−). Escape empties the field.",
          "Danach ein Bindungsknopf: wieder das Bindungswerkzeug, jede neue Bindung endet auf dem Atom im Feld (Einfachbindung und F, vier Klicks auf B: BF4−). Escape leert das Feld.")),
        h("li", {}, T("After drawing a bond, its new end is marked: just type its label and press Return. Any case works (ome is OMe). Escape removes the mark.",
          "Nach dem Zeichnen einer Bindung ist ihr neues Ende markiert: einfach die Beschriftung tippen und Return drücken. Groß- und Kleinschreibung ist egal (ome wird OMe). Escape hebt die Markierung auf.")),
        h("li", {}, T("With Bond or Select, double-click an atom to edit its label. Typing over an atom opens the same field. Return applies it; Escape cancels. Over a bond, typing opens the nearer atom’s field.",
          "Mit Bindungs- oder Auswahlwerkzeug ein Atom doppelt anklicken, um seine Beschriftung zu bearbeiten. Tippen darüber öffnet dasselbe Feld. Return übernimmt, Escape verwirft. Über einer Bindung öffnet Tippen das Feld des näheren Atoms.")),
        h("li", {}, T("Abbreviations are drawn out as atoms at once (Ph becomes a benzene ring). Query labels stay labels, for searches. A label the editor cannot read is refused (write P(tBu)3, not PtBu3, which reads as platinum).",
          "Kürzel werden sofort als Atome ausgeschrieben (Ph wird ein Benzolring). Abfragesymbole bleiben Beschriftungen, für Suchen. Eine nicht lesbare Beschriftung wird abgelehnt (P(tBu)3 schreiben, nicht PtBu3, das als Platin gelesen wird).")),
        h("li", {}, T("Charges and radicals: the ⊕ button (hold or right-click it, or click it again once it is on, for ⊖ and the radical dot), then click atoms; each click adds one more. Or + and −, . (radical) and : (carbene) over an atom. A bond beyond an atom's usual valence moves its charge on: N with four bonds is N+, with five N2+; B with four B−.",
          "Ladungen und Radikale: der Knopf ⊕ (lang drücken, rechts anklicken oder, wenn er schon aktiv ist, noch einmal anklicken für ⊖ und den Radikalpunkt), dann Atome anklicken; jeder Klick eine Ladung mehr. Oder + und −, . (Radikal) und : (Carben) über einem Atom. Jede Bindung über die übliche Wertigkeit hinaus verschiebt die Ladung weiter: N mit vier Bindungen ist N+, mit fünf N2+; B mit vier B−.")),
        h("li", {}, T("Isotopes, charges and radicals can also be typed with the element, in the field or the label box: 13C, 2H, 18O, N+, Fe3+, C. (radical), 13C. (both).",
          "Isotope, Ladungen und Radikale lassen sich auch mit dem Element eintippen, im Feld oder im Beschriftungsfeld: 13C, 2H, 18O, N+, Fe3+, C. (Radikal), 13C. (beides).")),
      ),

      h("h2", {}, T("Reactions", "Reaktionen")),
      h("ul", {},
        h("li", {}, T("Reaction arrow: drag to draw it (15° steps), or click for a standard one; the tool then marks the reacting atoms (the arrow button again draws another arrow). Plus sign: click where it goes; then Single Bond is back.",
          "Reaktionspfeil: ziehen zeichnet ihn (15°-Schritte), Klick setzt einen Standardpfeil; danach markiert das Werkzeug die reagierenden Atome (der Pfeil-Knopf zeichnet einen weiteren Pfeil). Pluszeichen: an die gewünschte Stelle klicken; danach ist wieder die Einfachbindung aktiv.")),
        h("li", {}, T("Structures before the arrow are reactants, after it products, over or under it reagents. The lab journal receives an RXN file.",
          "Strukturen vor dem Pfeil sind Edukte, danach Produkte, darüber oder darunter Reagenzien. Das Laborjournal erhält eine RXN-Datei.")),
        h("li", {}, T("Product from the reactants: with the arrow tool, once the arrow is drawn, click the two atoms that join (blue), then the leaving group on each (red: an atom bonded to a blue one, which goes with everything beyond it, such as Cl, B(OH)2 or the acid's OH). The product appears cleaned up after the arrow. An atom that gives up a hydrogen (ethanol's O) needs no red mark; when neither needs one, press Return. Click a mark again to remove it. Escape exits reaction mode and returns to Single Bond.",
          "Produkt aus den Edukten: mit dem Pfeilwerkzeug, sobald der Pfeil steht, die zwei Atome anklicken, die sich verbinden (blau), dann die Abgangsgruppe an jedem (rot: ein an ein blaues gebundenes Atom, das mit allem dahinter abgeht, etwa Cl, B(OH)2 oder das OH der Säure). Das Produkt erscheint aufgeräumt hinter dem Pfeil. Ein Atom, das ein H abgibt (das O des Ethanols), braucht keine rote Markierung; braucht keines eine, Return drücken. Erneuter Klick entfernt eine Markierung. Escape beendet den Reaktionsmodus und kehrt zur Einfachbindung zurück.")),
        h("li", {}, T("A dashed line follows the pointer from the first blue atom and connects the two marked atoms. When the product is drawn, the reacting groups face one another, regardless of reagent order. Addition: mark a joining atom (blue), then its adjacent double or triple bond instead of a leaving group. Mark the other joining atom, then its leaving group (or press Return for hydrogen). The multiple bond loses one order; the other reagent’s leaving group moves to the far end. Alkyne additions start with both new groups on the same side; alkene additions on opposite sides.",
          "Eine gestrichelte Linie folgt dem Zeiger ab dem ersten blauen Atom und verbindet die beiden markierten Atome. Beim Zeichnen des Produkts werden die reagierenden Gruppen einander zugewandt, unabhängig von der Reihenfolge der Reagenzien. Addition: ein Verknüpfungsatom (blau) markieren, dann statt einer Abgangsgruppe seine benachbarte Doppel- oder Dreifachbindung. Das andere Verknüpfungsatom markieren, dann seine Abgangsgruppe (oder Return für Wasserstoff). Die Bindungsordnung sinkt um eins; die Abgangsgruppe des anderen Reagenzes geht ans entfernte Ende. Bei Alkinen starten beide neuen Gruppen auf derselben Seite, bei Alkenen auf gegenüberliegenden Seiten.")),
        h("li", {}, T("The drawn arrow stays highlighted while bond-forming mode is active. Completing the reaction switches to Select. Removed leaving groups combine as a byproduct on the product side (a hydrogen given up joins the other leaving group, all drawn out: water as H–O–H, HCl as H–Cl), selected with its plus sign: Return keeps and deselects them; Delete removes both. Groups transferred in an addition are already in the main product and are not duplicated.",
          "Der gezeichnete Pfeil bleibt im Bindungsbildungsmodus markiert. Nach Abschluss wechselt das Werkzeug zu Auswählen. Abgespaltene Abgangsgruppen bilden ein Nebenprodukt auf der Produktseite (ein abgegebenes H geht an die andere Abgangsgruppe, alles ausgeschrieben: Wasser als H–O–H, HCl als H–Cl) und sind samt Pluszeichen markiert: Return behält sie und hebt die Auswahl auf; Entf entfernt beides. Bei einer Addition übertragene Gruppen sind bereits im Hauptprodukt und werden nicht dupliziert.")),
        h("li", {}, T("Arrow ends: grab the start or the end (the small circles) to lengthen and turn the arrow, in 15° steps (Shift: freely); drag the middle to move it.",
          "Pfeilenden: Anfang oder Ende (die kleinen Kreise) greifen, um den Pfeil zu verlängern und auszurichten, in 15°-Schritten (Umschalt: frei); die Mitte ziehen verschiebt ihn.")),
      ),

      h("h2", {}, T("Selecting, moving, turning, deleting", "Auswählen, verschieben, drehen, löschen")),
      h("ul", {},
        h("li", {}, T("Select tool: a click selects one atom, bond, arrow or plus sign; Ctrl+click the whole molecule; Shift+click adds to the selection or takes out what is selected. Or drag a frame round things (with Shift, it adds). Ctrl+A selects everything.",
          "Auswahlwerkzeug: Klick wählt ein Atom, eine Bindung, einen Pfeil oder ein Pluszeichen; Strg+Klick das ganze Molekül; Umschalt+Klick fügt hinzu oder nimmt Ausgewähltes heraus. Oder einen Rahmen um Dinge ziehen (mit Umschalt fügt er hinzu). Strg+A wählt alles.")),
        h("li", {}, T("Box or lasso: hold or right-click the Select button, or click it again once it is on, and choose.",
          "Rechteck oder Lasso: den Auswahlknopf lang drücken, rechts anklicken oder, wenn er schon aktiv ist, noch einmal anklicken und wählen.")),
        h("li", {}, T("Drag the selection to move it; a single atom moves alone and its bonds stretch. Delete removes the selection.",
          "Die Auswahl ziehen verschiebt sie; ein einzelnes Atom bewegt sich allein, seine Bindungen dehnen sich. Entf löscht die Auswahl.")),
        h("li", {}, T("The round arrow above a selection: drag it to turn the selection (Shift: 15° steps). With Ctrl, the drag turns it in space (3D): sideways about the upright axis, up and down about the level one, for a ring seen from the side in a π complex. The molfile keeps the depth; an aromatic ring's circle and an η bond follow the ring as it is seen. The templates of metal complexes (ferrocene, Cp*, arene and tetrahedral complexes, Rh2(OAc)4, cod, nbd) are built in 3D, so they keep their shape when turned. Double-click it to flip the selection left to right. In a reaction, the row then spaces itself out again (across only), so a turned structure does not run into its neighbours.",
          "Der runde Pfeil über einer Auswahl: ziehen dreht die Auswahl (Umschalt: 15°-Schritte). Mit Strg dreht das Ziehen sie im Raum (3D): seitwärts um die senkrechte Achse, auf und ab um die waagerechte, etwa für einen Ring von der Seite in einem π-Komplex. Das Molfile behält die Tiefe; der Kreis eines aromatischen Rings und eine η-Bindung folgen dem Ring, wie er gesehen wird. Die Vorlagen der Metallkomplexe (Ferrocen, Cp*-, Aren- und tetraedrische Komplexe, Rh2(OAc)4, cod, nbd) sind räumlich (3D) gebaut und behalten beim Drehen ihre Form. Doppelklick spiegelt die Auswahl von links nach rechts. In einer Reaktion verteilt sich die Reihe danach wieder gleichmäßig (nur waagerecht), so dass eine gedrehte Struktur nicht in ihre Nachbarn ragt.")),
        h("li", {}, T("One bond of a molecule selected: drag the round arrow to turn the whole molecule so the bond lies on a 15° grid (the first move snaps it onto the grid). Double-click it to flip the bond's smaller side over the bond; for a ring bond, the whole molecule flips over it. Wedges and hashes swap with every flip, so stereocentres keep their configuration.",
          "Eine Bindung eines Moleküls ausgewählt: den runden Pfeil ziehen dreht das ganze Molekül so, dass die Bindung auf einem 15°-Raster liegt (die erste Bewegung rastet sie ein). Doppelklick klappt die kleinere Seite über die Bindung; bei einer Ringbindung klappt das ganze Molekül darüber. Keile und Schraffuren tauschen bei jedem Umklappen, so behalten Stereozentren ihre Konfiguration.")),
        h("li", {}, T("A selection ends with the next action (drawing, another tool). A structure added by paste or web search is selected and can be moved at once.",
          "Eine Auswahl endet mit der nächsten Aktion (Zeichnen, anderes Werkzeug). Eine eingefügte Struktur (Einfügen, Websuche) ist ausgewählt und lässt sich sofort verschieben.")),
        h("li", {}, T("Erase tool: click an atom, bond, arrow or plus sign to remove it; drag a frame to remove everything in it (what goes is marked red). Undo and redo: the curved arrows, or Ctrl+Z and Ctrl+Y.",
          "Radierer: Atom, Bindung, Pfeil oder Pluszeichen anklicken entfernt es; einen Rahmen ziehen entfernt alles darin (was geht, ist rot markiert). Rückgängig und Wiederholen: die gebogenen Pfeile oder Strg+Z und Strg+Y.")),
      ),

      h("h2", {}, T("Example: phenylacetic acid ethyl ester, step by step", "Beispiel: Phenylessigsäureethylester, Schritt für Schritt")),
      step(1, "ring", "Benzene tool: click the canvas.", "Benzol-Werkzeug: auf die Zeichenfläche klicken."),
      step(2, "bond", "Single bond tool: click a ring atom. A bond to a new carbon appears.", "Einfachbindungs-Werkzeug: ein Ringatom anklicken. Eine Bindung zu einem neuen Kohlenstoff entsteht."),
      step(3, "label", "Type CH2COOH straight away (the first letter opens the label box) and press Return: the group is drawn out.", "Gleich CH2COOH tippen (der erste Buchstabe öffnet das Beschriftungsfeld) und Return drücken: die Gruppe wird ausgezeichnet."),
      step(4, "web", "Web search: type ethanol, press Return, click the structure. It is added beside the drawing.", "Websuche: Ethanol eingeben, Return drücken, die Struktur anklicken. Sie wird neben der Zeichnung eingefügt."),
      step(5, "arrow", "Plus sign and reaction arrow: click where each goes.", "Pluszeichen und Reaktionspfeil: jeweils an die gewünschte Stelle klicken."),
      step(6, "product", "With the arrow tool still on, click the acid's C and ethanol's O (blue), then the acid's OH (red). The ester appears after the arrow, with water as byproduct (Return keeps it). Ethanol is turned so its OH faces the acid's OH; the ester keeps the acid's shape (the larger reactant), with the ethyl where the OH was.", "Mit dem Pfeilwerkzeug das C der Säure und das O des Ethanols anklicken (blau), dann das OH der Säure (rot). Der Ester erscheint hinter dem Pfeil, mit Wasser als Nebenprodukt (Return behält es). Das Ethanol wird so gedreht, dass sein OH zum OH der Säure zeigt; der Ester behält die Form der Säure (des größeren Edukts), das Ethyl sitzt, wo das OH war."),
      step(7, "turn", "Select tool: Ctrl+click the product to select it whole, then drag the round arrow sideways to turn it.", "Auswahlwerkzeug: Strg+Klick wählt das ganze Produkt, dann den runden Pfeil seitwärts ziehen, um es zu drehen."),
      step(8, "grid", "Click one bond (ring to CH2) and drag the round arrow: the molecule turns with that bond on the 15° grid, here upright.", "Eine Bindung anklicken (Ring zu CH2) und den runden Pfeil ziehen: das Molekül dreht sich mit dieser Bindung auf dem 15°-Raster, hier senkrecht."),
      step(9, "flip", "Double-click the round arrow: the bond's smaller side (the ester chain) flips over the bond.", "Doppelklick auf den runden Pfeil: die kleinere Seite der Bindung (die Esterkette) klappt über die Bindung."),
      step(10, "clean", "Ethanol pushed out of the row: the Clean up button puts the reaction back in order. The first structure (the acid) keeps its place; everything else is centred on the arrow's line with even gaps. The product keeps the turn and flip you gave it: the bonds made in the reaction keep their direction (on the 30° grid).", "Ethanol aus der Reihe geschoben: der Aufräumen-Knopf bringt die Reaktion wieder in Ordnung. Die erste Struktur (die Säure) behält ihre Stelle; alles andere wird auf der Linie des Pfeils zentriert, mit gleichen Abständen. Das Produkt behält die Drehung und Spiegelung, die es bekommen hat: die in der Reaktion geknüpften Bindungen behalten ihre Richtung (auf dem 30°-Raster)."),

      h("h2", {}, T("View", "Ansicht")),
      h("ul", {},
        h("li", {}, T("Mouse wheel: zoom at the pointer. Drag with the right or middle mouse button: move the view. The frame button fits the drawing to the window.",
          "Mausrad: zoomen am Zeiger. Mit rechter oder mittlerer Maustaste ziehen: Ansicht verschieben. Der Rahmen-Knopf passt die Zeichnung ins Fenster ein.")),
        h("li", {}, T("Clean up (sparkle button) makes bond lengths and angles regular. Each structure stays centred where it was and is turned as chemists draw it: flat and wide, ring bonds upright, bonds on the 30° grid. So a structure you turned by hand is turned back, unless it came from a reaction (below). A structure turned in 3D is left as it is, so clean it up before turning it in 3D. The button's menu (hold it, or right-click) also cleans up in 3D (the selected structures, or all): bonds and angles as in space (a cyclohexane a chair, an arene flat, a π complex's metal on its ring's axis), double bonds and stereocentres as drawn; then Ctrl and the round arrow turn it.",
          "Aufräumen (Funkeln-Knopf) macht Bindungslängen und -winkel regelmäßig. Jede Struktur bleibt an ihrer Stelle zentriert und wird gedreht, wie Chemiker zeichnen: flach und breit, Ringbindungen senkrecht, Bindungen auf dem 30°-Raster. Eine von Hand gedrehte Struktur wird also zurückgedreht, außer sie stammt aus einer Reaktion (unten). Eine in 3D gedrehte Struktur bleibt, wie sie ist; also erst aufräumen, dann in 3D drehen. Das Menü des Knopfs (gedrückt halten oder Rechtsklick) räumt auch räumlich (3D) auf (die ausgewählten Strukturen oder alle): Bindungen und Winkel wie im Raum (ein Cyclohexan als Sessel, ein Aren flach, das Metall eines π-Komplexes auf der Achse seines Rings), Doppelbindungen und Stereozentren wie gezeichnet; danach drehen Strg und der runde Pfeil es.")),
        h("li", {}, T("Clean up of a reaction (one level arrow pointing right): the first structure on the left is fixed: it keeps its place across the page (only centred on the arrow's line); the others, the plus signs and the arrow follow it in one row on the arrow's line, with even gaps. The bonds a drawn product was made with (its new bond, and each reactant's bond to its leaving group) keep their direction, snapped to the 30° grid: the reactants keep facing each other, and a product you turned or flipped stays so.",
          "Aufräumen einer Reaktion (ein waagerechter Pfeil nach rechts): die erste Struktur links ist festgelegt: sie behält ihre Stelle quer über die Seite (nur auf die Linie des Pfeils zentriert); die anderen, die Pluszeichen und der Pfeil folgen ihr in einer Reihe auf der Linie des Pfeils, mit gleichen Abständen. Die Bindungen, mit denen ein gezeichnetes Produkt entstand (seine neue Bindung und die Bindung jedes Edukts zur Abgangsgruppe), behalten ihre Richtung, eingerastet aufs 30°-Raster: die Edukte zeigen weiter zueinander, und ein gedrehtes oder gespiegeltes Produkt bleibt so.")),
        h("li", {}, T("Page Up and Page Down zoom; the arrow keys move the selection (Alt: in small steps), or the view when nothing is selected.",
          "Bild auf und Bild ab zoomen; die Pfeiltasten verschieben die Auswahl (Alt: in kleinen Schritten) oder, ohne Auswahl, die Ansicht.")),
      ),

      h("h2", {}, T("Templates, web search, files", "Vorlagen, Websuche, Dateien")),
      h("ul", {},
        h("li", {}, T("Templates (after the rings): aromatics, heterocycles, amino acids, organometallics (Cp and arene complexes, T-shaped Pd, allyl, NHC and tetrahedral Ni complexes), ligands, and the lab journal's own templates. The panel has a search field.",
          "Vorlagen (nach den Ringen): Aromaten, Heterocyclen, Aminosäuren, Metallorganik (Cp- und Aren-Komplexe, T-förmige Pd-, Allyl-, NHC- und tetraedrische Ni-Komplexe), Liganden und die eigenen Vorlagen des Laborjournals. Das Fenster hat ein Suchfeld.")),
        h("li", {}, T("Web search (the field with the globe): a name, trade name, CAS number or InChIKey, then Return. Only then is the text sent to PubChem (NCBI, USA). A click adds the structure beside the drawing.",
          "Websuche (das Feld mit dem Globus): Name, Handelsname, CAS-Nummer oder InChIKey, dann Return. Erst dann wird der Text an PubChem (NCBI, USA) gesendet. Ein Klick fügt die Struktur neben der Zeichnung ein.")),
        h("li", {}, T("Files: drop a MOL, RXN, SDF, CDXML or BIOVIA Draw (SKC) file on the drawing. Ctrl+V pastes MOL, RXN, CDXML or SMILES text (from ChemDraw too); Ctrl+C copies MOL or RXN text. To Octet Draw: Ctrl+C here, paste there. From Octet Draw: Edit › Copy As › MOL text (a reaction: CDXML), then Ctrl+V here. The download button exports a MOL or RXN file.",
          "Dateien: MOL-, RXN-, SDF-, CDXML- oder BIOVIA-Draw-Dateien (SKC) auf die Zeichnung ziehen. Strg+V fügt MOL-, RXN-, CDXML- oder SMILES-Text ein (auch aus ChemDraw); Strg+C kopiert MOL- oder RXN-Text. Zu Octet Draw: hier Strg+C, dort einfügen. Aus Octet Draw: Bearbeiten › Kopieren als › MOL-Text (eine Reaktion: CDXML), dann hier Strg+V. Der Download-Knopf exportiert eine MOL- oder RXN-Datei.")),
        h("li", {}, T("Editing a template of the lab journal: the attachment-point tool marks the atom where the template joins.",
          "Vorlage des Laborjournals bearbeiten: das Anknüpfungspunkt-Werkzeug markiert das Atom, an dem die Vorlage ansetzt.")),
      ),

      h("h2", {}, T("Settings", "Einstellungen")),
      h("p", {}, T("The gear next to ?: coloured atoms (O red, N blue, S ochre, halogens green, metals violet; the atom field too), and help on startup. Settings are kept in this browser.",
        "Das Zahnrad neben ?: Atome farbig (O rot, N blau, S ocker, Halogene grün, Metalle violett; auch das Atomfeld) und Hilfe beim Start. Die Einstellungen bleiben in diesem Browser erhalten.")),

      h("h2", {}, T("Keyboard (pointer over an atom or bond)", "Tastatur (Zeiger über Atom oder Bindung)")),
      h("table", {},
        row("C N O S P F H I + Return", T("element in the label field", "Element im Beschriftungsfeld")),
        row("Cl · Br + Return", T("chlorine · bromine in the label field", "Chlor · Brom im Beschriftungsfeld")),
        row("Cs · Pd · Ph + Return", T("type the full label, then apply", "vollständige Beschriftung tippen, dann übernehmen")),
        row(T("Return", "Return"), T("type the atom's label", "Beschriftung des Atoms eingeben")),
        row("+ · −", T("charge", "Ladung")),
        row(". · :", T("radical · carbene (again: off)", "Radikal · Carben (erneut: aus)")),
        row("1 2 3 · w h", T("over a bond: bond order · wedge, hash", "über einer Bindung: Bindungsordnung · Keil, Strichkeil")),
        row("3 … 8", T("ring of that size on the atom (4 to 8 on a bond: fused)", "Ring dieser Größe am Atom (4 bis 8 an einer Bindung: ankondensiert)")),
        row(T("Delete", "Entf"), T("delete the selection, or what is under the pointer (a double bond loses one line)", "Auswahl löschen oder was unter dem Zeiger liegt (Doppelbindung verliert eine Linie)")),
        row(T("Ctrl+A", "Strg+A"), T("select everything", "alles auswählen")),
        row(T("Ctrl+Z · Ctrl+Y", "Strg+Z · Strg+Y"), T("undo · redo", "rückgängig · wiederholen")),
        row(T("Ctrl+C · Ctrl+X · Ctrl+V", "Strg+C · Strg+X · Strg+V"), T("copy MOL or RXN · cut · paste MOL, RXN, CDXML or SMILES", "MOL oder RXN kopieren · ausschneiden · MOL, RXN, CDXML oder SMILES einfügen")),
        row(T("Ctrl+G · Ctrl+Shift+G", "Strg+G · Strg+Umschalt+G"), T("group the selection · ungroup", "Auswahl gruppieren · Gruppierung aufheben")),
        row(T("arrow keys · Page Up/Down", "Pfeiltasten · Bild auf/ab"), T("move the selection · zoom", "Auswahl verschieben · zoomen")),
        row("Esc", T("back to the start: Single Bond; ends reaction marks, a template, the selection and the atom field", "zurück zum Anfang: Einfachbindung; beendet Reaktionsmarkierungen, Vorlage, Auswahl und Atomfeld")),
        row("?", T("this page", "diese Seite")),
      ),

      h("h2", {}, T("Transfer to the lab journal", "Übergabe an das Laborjournal")),
      h("p", {}, T("The lab journal opens the editor with its structure and takes the drawing back as a MOL or RXN file when you confirm (OK). The lab journal makes the SMILES and formula itself. π complexes (Cp, arene, allyl) go as bonds from the metal to each ligand atom, as open enventory stores them, and come back drawn with one bond to the middle. When the lab journal takes the drawing (its OK button), the editor checks it: a label it cannot read, or more than one reaction arrow, is refused with a message, and nothing is handed over. Objects MOL/RXN cannot hold (text other than a plus sign, boxes, curved and other non-reaction arrows) are listed in a question: OK removes them and hands the rest over, Cancel hands nothing over. While you draw, extra reaction arrows are marked red and such objects with an orange outline.",
        "Das Laborjournal öffnet den Editor mit seiner Struktur und übernimmt die Zeichnung beim Bestätigen (OK) als MOL- oder RXN-Datei. SMILES und Summenformel erzeugt das Laborjournal selbst. π-Komplexe (Cp, Aren, Allyl) gehen als Bindungen vom Metall zu jedem Ligandatom, wie open enventory sie speichert, und kommen mit einer Bindung zur Mitte gezeichnet zurück. Wenn das Laborjournal die Zeichnung übernimmt (sein OK-Knopf), prüft der Editor sie: eine nicht lesbare Beschriftung oder mehr als ein Reaktionspfeil wird mit einer Meldung abgelehnt, und es wird nichts übergeben. Objekte, die MOL/RXN nicht aufnehmen kann (Text außer Pluszeichen, Rahmen, gebogene und andere Nicht-Reaktionspfeile), werden in einer Rückfrage aufgelistet: OK entfernt sie und übergibt den Rest, Abbrechen übergibt nichts. Schon beim Zeichnen sind überzählige Reaktionspfeile rot und solche Objekte orange umrandet markiert.")),

      h("h2", {}, T("Credits", "Mitwirkende und Quellen")),
      h("ul", { class: "credits" },
        h("li", {}, h("strong", {}, "VectorMol 2"), T(": Goossen group, Ruhr-Universität Bochum, 2026, written with Claude (Anthropic): its own engine (drawing, editing, labels, layout), MOL/RXN, reactions, residues and the BIOVIA Draw (SKC) import.",
          ": AK Goossen, Ruhr-Universität Bochum, 2026, geschrieben mit Claude (Anthropic): eigene Engine (Darstellung, Bearbeitung, Beschriftungen, Layout), MOL/RXN, Reaktionen, Reste und der BIOVIA-Draw-Import (SKC).")),
        h("li", {}, h("strong", {}, "VectorMol"), T(" (the original) by Felix Rudolphi, Sciformation Consulting GmbH, 2012–2025, and ", " (das Original) von Felix Rudolphi, Sciformation Consulting GmbH, 2012–2025, und "),
          h("strong", {}, "open enventory"), T(" by Felix Rudolphi and Lukas Goossen. VectorMol 2 keeps VectorMol's interface to the lab journal.", " von Felix Rudolphi und Lukas Goossen. VectorMol 2 übernimmt die Schnittstelle von VectorMol zum Laborjournal."),
          " ", link("https://sciformation.com/vectormol.html", "sciformation.com")),
        h("li", {}, h("strong", {}, T("Web search", "Websuche")), T(": PubChem, National Center for Biotechnology Information (NCBI), U.S. National Library of Medicine. ", ": PubChem, National Center for Biotechnology Information (NCBI), U.S. National Library of Medicine. "), link("https://pubchem.ncbi.nlm.nih.gov", "pubchem.ncbi.nlm.nih.gov")),
      ),
      h("p", { class: "licence" }, T("VectorMol 2 is free software under the Apache License 2.0. ChemDraw is a trademark of Revvity Signals; BIOVIA Draw of Dassault Systèmes. VectorMol 2 is not affiliated with them.",
        "VectorMol 2 ist freie Software unter der Apache-Lizenz 2.0. ChemDraw ist eine Marke von Revvity Signals, BIOVIA Draw von Dassault Systèmes. VectorMol 2 steht mit ihnen in keiner Verbindung.")),
    ),
  );
  const dontShow = Object.assign(document.createElement("input"), { type: "checkbox" });
  dontShow.addEventListener("change", () => setShowHelpOnStartup(!dontShow.checked));
  const startupRow = h("label", { class: "setrow" }, dontShow, T("Don't show again on startup", "Beim Start nicht mehr anzeigen"));
  d.querySelector(".body")!.append(startupRow);
  // Settings can change while this dialog is closed; refresh the checkbox every time it opens.
  new MutationObserver(() => { if (d.open) dontShow.checked = !showHelpOnStartup(); }).observe(d, { attributes: true, attributeFilter: ["open"] });
  document.body.appendChild(d);
  return d;
}
