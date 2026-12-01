# Offene Punkte

Stand 29.11.2026.

- **Windows-Setup:** alte Installation (XAMPP o. ä.) und Docker Desktop erkennen und anbieten, sie zu nutzen bzw.
  ihre Daten zu übernehmen.
- **macOS-Paket:** `.pkg`, gebaut auf GitHub (Workflow *macOS package*); noch auf keinem Mac getestet (Henric Janning testet).
- **Sciflection:** wie es im Branch `rub` weitergeht, ist mit Felix Rudolphi zu klären.
- **VectorMol 2 2.0.1:** Standard V3000 im Editor (Quelle in vecmol2 geändert, noch kein Release); bis dahin gibt
  VectorMol 2 2.0.0 V2000, außer der Nutzer stellt V3000 von Hand ein.

## Erledigt

### V3000 von VectorMol 2 wird als V2000 gespeichert, die Darstellung geht mit (29.11.2026)

open enventory bleibt V2000: Datenbank, Rechnen, Suche, Export, Sciflection. VectorMol 2 liefert standardmäßig V3000
(nur von Hand in seinen Einstellungen auf V2000 umzustellen); das Laborjournal speichert daraus V2000 und hängt die
Darstellung an (`molfileForStorage` in `lib_molfile_v3000.php`):
- π-Liganden, koordinative und Wasserstoffbrücken als `M  ZZE`-Zeilen (die Bilder nutzen sie),
- Abkürzungen (Ph, OMe …) als Superatom-Gruppen (`M  STY … SUP`, `SAL`, `SBL`, `SMT`), wie VectorMol 2 sie in V2000
  schreibt.

Beim Öffnen mit VectorMol 2 macht `toVectorMol2` (`lib/rxnfile.js`) daraus wieder V3000, mit den Abkürzungen als
SGROUP-Block. Jeder andere Editor und jedes ältere Laborjournal sieht reines V2000; Felix' Original hebt unbekannte
Zeilen wie `M  ZZE` auf. Speichert jemand mit einem alten Editor, bleibt nur die V2000-Darstellung: Cp und Allyl
zeigt VectorMol 2 trotzdem als η, ein η3-Enolat als σ-Form.

Geprüft (Ferrocen, Allyl/COD, Zeise, Ni(CO)4, Phosphin/Amin, Enolat, Ladungen, Abkürzungen, Reaktion): gespeichert
wird V2000 mit derselben Formel und demselben SMILES wie aus dem V3000; VectorMol 2 → Laborjournal → VectorMol 2
ergibt zeichengleich dieselbe Zeichnung; das alte VectorMol liest die gespeicherten Dateien vollständig.

### η3-Enolate (und Aza-/Thio-Allyle) (29.11.2026)

Ein η3-Ligand X–C–C mit O, N oder S an genau einem Ende wird aus V3000 in der σ-Form gelesen, wie VectorMol 2s
V2000: Metall nur am Kohlenstoff-Ende, Heteroatom doppelt ans mittlere Atom (Pd–CH2–C(=O)OMe). Vorher wurde er wie
Allyl behandelt (Pd an O, C und C) und ergab ein anderes SMILES als dasselbe Molekül aus V2000.
