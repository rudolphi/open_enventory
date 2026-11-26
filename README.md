# open enventory – modernisiert

open enventory (Chemikalieninventar und elektronisches Laborjournal, © Felix Rudolphi und Lukas Gooßen, AGPL v3) in der Version 2026-10-29, mit neuer Oberfläche und als Docker-Container lauffähig.

Der erste Commit nach dem GitLab-README enthält das **unveränderte Original** von [sourceforge.net/projects/enventory](https://sourceforge.net/projects/enventory/). Alle Änderungen danach lassen sich als Diff dagegen lesen.

## Starten (Docker)

Voraussetzung: Docker Desktop (Windows/Mac) oder Docker (Linux).

1. Im Ordner eine Datei `.env` anlegen mit einem Root-Passwort für die Datenbank:
   ```
   OE_ROOT_PASSWORD=ein-sicheres-passwort
   ```
2. Starten:
   ```
   docker compose up -d --build
   ```
3. Im Browser **http://localhost:8080** öffnen, Datenbank `storage`, Benutzer `root`, Passwort aus `.env`. Beim ersten Anmelden legt open enventory die Datenbank an.

Container, Apache, PHP 8.5 und MariaDB laufen zusammen in einem Container (open enventorys Benutzer sind MySQL-Konten `user@localhost`). Die Datenbank liegt im Docker-Volume `oe-db` und bleibt beim Neustart erhalten. Die Seite ist nur vom eigenen Rechner aus erreichbar.

## Was geändert ist

- **Skins:** VectorMol (Standard), RUB, Flatly, Dark, System und Classic (das Original-Aussehen). Auswahl oben rechts in der Kopfzeile oder über `?skin=<name>` an jeder Adresse. Gespeichert pro Browser.
- **Oberfläche:** schlanke Kopfzeile für Inventar und Laborjournal, Liniensymbole (Lucide, ISC) statt der alten Bilder, kompaktere Formulare und Listen, Editor-Werkzeugleiste nur bei Fokus, Rückfrage beim Blättern mit ungespeicherten Änderungen.
- **Strukturen:** VectorMol 2 als Standard-Editor; Strukturbilder als SVG mit den Atomfarben von VectorMol 2 (Einstellung „Atome farbig“ wird übernommen), auch im Dark-Skin.
- Die Logik von open enventory ist unverändert; im Skin **Classic** sieht alles aus wie im Original.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `open_enventory_2026-10-29/` | die Anwendung |
| `open_enventory_2026-10-29/lib/theme/` | Skins (`themes.php`), Stylesheets, Liniensymbole, Schriften |
| `open_enventory_2026-10-29/VecMol2/` | VectorMol 2 (Build) |
| `docker/`, `compose.yaml` | Container |
| `tools/icons/` | erzeugt die Liniensymbole aus Lucide (`npm install`, `node build-icons.mjs`); eigene Symbole in `custom/` |
| `tools/regenerate_reaction_images.php` | zeichnet gespeicherte Struktur- und Reaktionsbilder neu (z. B. nach einem Import) |

Strukturbilder neu zeichnen:

```
docker compose cp tools/regenerate_reaction_images.php open-enventory:/var/www/tools/
docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php storage
```

## Lizenz

open enventory: GNU Affero General Public License v3 (siehe `open_enventory_2026-10-29/COPYING`). „open enventory“ ist eine eingetragene Marke von Felix Rudolphi und Lukas Gooßen. Lucide-Symbole: ISC. Schriften Instrument Sans und IBM Plex Mono: SIL Open Font License. VectorMol 2: Apache License 2.0.
