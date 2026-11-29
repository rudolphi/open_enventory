# Releases

VectorMol 2 ist ein Ordner mit Webdateien (`VecMol2/`) im Webordner des Laborjournals, auf Linux-Servern, an die
du selbst nicht herankommst. Es gibt deshalb **keinen Updater**: Eine Release legt das Paket in GitLab ab, und der
Betreiber des Servers tauscht den Ordner einmal aus. Danach haben alle Benutzer die neue Version beim nächsten
Öffnen des Editors.

Eine Release in GitLab (*Deploy → Releases*, Dateien in *Deploy → Package registry*, Paket `vecmol2`):

| Datei | für |
|---|---|
| `VecMol2-<v>.tar.gz` | Linux-Server (Rechte 644 / 755, Besitzer root) |
| `VecMol2-<v>.zip` | dasselbe als ZIP (Windows, oder wo `unzip` da ist) |

Feste Adressen der neuesten Release (mit GitLab-Anmeldung, das Projekt ist privat):
`https://gitlab.ruhr-uni-bochum.de/goossl6y/vectormol2.0/-/releases/permalink/latest/downloads/VecMol2.tar.gz`
(und `…/VecMol2.zip`).

Dazu kommen im Repository `dist/VecMol2/` und `VecMol2.zip` neu, im Commit „Release x.y.z“ mit dem Tag `vx.y.z`.
Die Versionsnummer steht auf der Info-Seite des Editors und in `VecMol2/VERSION.txt`.

## Einmal einrichten

1. **Upload-Token**: im GitLab-Projekt `vectormol2.0` unter *Settings → Access tokens → Add new token*:
   Name `VecMol2 release upload`, Rolle **Developer**, Scope nur **api**, Ablaufdatum so spät, wie GitLab es zulässt.
   Damit lädt das Skript hoch und legt die Release an. Ein Lese-Token wird nicht gebraucht.
2. Den Token in `%USERPROFILE%\.vecmol2\release.json` ablegen (nie ins Projekt), nur für dich lesbar:

   ```json
   { "token": "glpat-…" }
   ```

   ```
   icacls "%USERPROFILE%\.vecmol2\release.json" /inheritance:r /grant:r "%USERNAME%:F"
   ```

   Läuft der Token ab, legst du einen neuen an und trägst ihn hier ein.

## Eine Release machen

Voraussetzung: alles committet und gepusht, auf `main`. Dazu Node.js 22 oder neuer und Git for Windows (dessen
GNU-tar baut die `.tar.gz`).

```
npm run release -- 1.0.0 --dry-run     (Probe: testet und baut nach dist\release\1.0.0, ändert nichts)
npm run release -- 1.0.0
```

Das Skript (`scripts/release.mjs`):

1. prüft: `main`, sauber, gleich `origin/main`, Version neuer als die jetzige, Tag frei;
2. setzt die Version in `package.json` und `package-lock.json`;
3. führt die Tests aus (`npm test`), prüft die Typen, baut nach `dist\release\<v>\VecMol2`, schreibt
   `VERSION.txt` und packt `.tar.gz` und `.zip`;
4. kopiert den Build nach `dist/VecMol2/` und `VecMol2.zip`, committet „Release 1.0.0“, setzt den Tag `v1.0.0`,
   pusht beides;
5. lädt beide Pakete in die Package Registry und legt die Release an. Die Notizen sind die Commit-Zeilen seit der
   letzten Release, oder `--notes datei.md`. Die SHA-256 beider Pakete stehen auf der Release-Seite.

Bricht der Upload ab (Netz, Token): `npm run release -- 1.0.0 --publish-only` lädt das schon Gebaute hoch.

Schlägt ein Test oder der Build fehl, schreibt das Skript die Versionsdateien zurück. Beim Dry run tut es das auch
(aus einer Sicherung, nie mit `git checkout`, das nicht committete Änderungen verwerfen würde).

Versionsnummern: `x.y.z`, jede Release größer als die vorige: `1.0.1` für Korrekturen, `1.1.0` für Neues.

## Danach

Das Paket von der Release-Seite laden und dem Betreiber des Laborjournal-Servers schicken, zusammen mit der SHA-256
von der Release-Seite. Er braucht keinen Zugang zu GitLab. Wie er den Ordner austauscht, steht in der README unter
„Updating on the server“.
