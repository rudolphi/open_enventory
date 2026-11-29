# Offene Punkte

## η3-Enolate (und Aza-/Thio-Allyle) bei der Übergabe mit VectorMol 2

Stand 29.11.2026. Selten (nur Übergangsmetall-Enolate); Allyl und Cp, die häufigen Fälle, laufen bereits.

**Was VectorMol 2 macht:** Ein η3-Ligand mit O, N oder S an einem Ende (Enolat O–C–C, Aza-Allyl N–C–C,
Thioenolat S–C–C) wird mit dem η-Werkzeug über das mittlere Atom gezeichnet (Bogen über die drei Atome, eine
Bindung vom Metall zur Mitte).
- **V2000** (Standard): VectorMol 2 schreibt formal die σ-Form, das Metall nur am Kohlenstoff-Ende, das
  Heteroatom doppelt ans mittlere Atom: Pd–CH2–C(=O)OMe. Kommt das Molfile zurück, zeichnet VectorMol 2 die
  σ-Form; das η3 ist verloren, denn die Datei kann es nicht unterscheiden.
- **V3000:** VectorMol 2 schreibt η3 als eine Bindung zum Stern-Atom mit `ENDPTS=(3 …) ATTACH=ALL`, wie Allyl.

**Was im Laborjournal noch fehlt** (`lib_molfile_v3000.php`, π-Liganden aus V3000 in die V2000-Form):
- Ein ENDPTS-Ligand aus drei Atomen mit O, N oder S an einem Ende wird bisher wie Allyl behandelt: eine
  Einfachbindung vom Metall zu jedem der drei Atome (Pd–C, Pd–C, Pd–O). Er sollte wie in VectorMol 2s V2000
  gespeichert werden: Metall nur am Kohlenstoff-Ende, Heteroatom doppelt ans mittlere Atom, damit Formel,
  SMILES, Fingerprints und die Suche das C-gebundene Enolat sehen.
- Die gezeichnete Form (η3) muss dabei als `M  ZZE` (display_bonds) mitgehen, damit Bilder und die Rückgabe an
  VectorMol 2 (`toVectorMol2` in `lib/rxnfile.js`, V2000 mit ZZE → V3000 mit Mehrzentrenbindung) wieder η3
  zeigen.
- Prüfen: Hin- und Rückgabe (VectorMol 2 → Laborjournal → VectorMol 2) eines Pd-Esterenolats ergibt wieder das
  η3-Enolat; dasselbe Molekül aus V2000 (σ-Form) und V3000 (η3) wird bei der Suche gleich gefunden.
