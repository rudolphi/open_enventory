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

Apache, PHP 8.5 und MariaDB laufen zusammen in einem Container (Ubuntu; open enventorys Benutzer sind MySQL-Konten `user@localhost`). Die Datenbank liegt im Docker-Volume `oe-db` und bleibt beim Neustart erhalten. Die Seite ist nur vom eigenen Rechner aus erreichbar.

## Installation auf einem Linux-Server

Derselbe Container wie auf dem Arbeitsplatzrechner; davor ein Webserver mit HTTPS.

1. Installieren mit `install.sh`. Das Skript prüft Docker und git und bietet an, fehlende Teile zu installieren. Es holt das Programm nach `/srv/open-enventory`, legt `.env` mit einem zufälligen Root-Passwort an (nur lesbar für root, wird nie überschrieben), baut und startet den Container und zeigt am Ende Adresse und Passwort:
   ```sh
   git clone https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git /srv/open-enventory
   sudo sh /srv/open-enventory/install.sh --backup-cron
   ```
   Optionen: `--port 127.0.0.1:8080` (Standard: nur der Server selbst), `--dir`, `--backup-cron` (Backup jede Nacht um 02:15), `--yes` (keine Rückfragen). Erneut aufrufen schadet nicht, es repariert höchstens. Solange das Projekt nicht öffentlich ist, fragt `git clone` nach dem GitLab-Konto.

   Den Port **nicht** direkt ins Netz freigeben: Anmeldungen würden unverschlüsselt übertragen.
2. Webserver mit HTTPS davor, z. B. nginx mit dem Zertifikat des Servers:
   ```nginx
   server {
       listen 443 ssl;
       server_name oe.example.ruhr-uni-bochum.de;
       ssl_certificate     /etc/ssl/certs/oe.pem;
       ssl_certificate_key /etc/ssl/private/oe.key;
       client_max_body_size 64m;              # Spektren, Molfiles, Sicherheitsdatenblätter
       location / {
           proxy_pass http://127.0.0.1:8080;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-Proto https;
           proxy_read_timeout 300s;
       }
   }
   ```
3. Im Browser `https://<server>/` öffnen, als `root` anmelden (Passwort steht am Ende der Installation und in `.env`), Benutzer und Laborjournale anlegen.

**Backup:** `sudo sh install.sh backup` (oder `tools/backup.sh`) sichert alle Datenbanken samt der Benutzerkonten nach `backups/open-enventory-<Datum>.sql.gz`; nachts automatisch mit `--backup-cron`. Den Ordner `backups/` zusätzlich auf einen anderen Rechner sichern. Zurückspielen: `gunzip -c backups/<Datei> | docker compose exec -T open-enventory mariadb -u root`.

**Update:** `sudo sh install.sh update` – macht erst ein Backup, holt die neue Version (`git pull`) und startet den Container neu. **Läuft es?** `sudo sh install.sh status`.

**Bestehende Datenbank übernehmen:** Dump einspielen wie beim Zurückspielen, danach die gespeicherten Strukturbilder mit dem neuen Zeichner erzeugen (siehe unten) und unter *Einstellungen → Globale Einstellungen* VectorMol 2 als Zeichenprogramm wählen.

## Windows (ohne Docker, für den eigenen Rechner)

`open-enventory-setup-<Version>.exe` installiert open enventory für den angemeldeten Benutzer, **ohne Administratorrechte**: Apache, PHP 8.5 und MariaDB 11.8 liegen im Programmordner (`%LOCALAPPDATA%\Programs\open-enventory`), es werden keine Dienste eingerichtet. Startmenü:

- **open enventory starten** – startet Datenbank und Webserver und öffnet den Browser. Beim ersten Start wird die Datenbank eingerichtet und das Root-Passwort angezeigt (und in die Zwischenablage kopiert).
- **beenden**, **Status**, **Zugangsdaten** (Root-Passwort erneut anzeigen), **Datensicherung** (nach `Dokumente\open enventory Datensicherung`, gleiches Format wie `tools/backup.sh`).

Daten (Datenbank, Einstellungen, Logs) liegen in `%LOCALAPPDATA%\open-enventory` und bleiben beim Deinstallieren erhalten, wenn man es nicht anders wählt; ein Update installiert man einfach über die alte Version. Die Ports werden automatisch gewählt (Web ab 8080, Datenbank ab 3307), erreichbar ist alles nur vom eigenen Rechner. Nur wenn die Microsoft-VC++-Laufzeit (14.50 oder neuer) fehlt, installiert das Setup sie und Windows fragt einmal nach Administratorrechten. Vorschaubilder für PDF- und TIFF-Anhänge (Ghostscript, ImageMagick) fehlen unter Windows.

**Bauen:** `powershell -ExecutionPolicy Bypass -File tools\windows\build.ps1` (braucht [Inno Setup 6](https://jrsoftware.org/isdl.php)). Die Komponenten werden heruntergeladen und gegen die SHA256-Werte in `build.ps1` geprüft; Ergebnis in `dist\`. Das Setup ist nicht signiert, Windows SmartScreen warnt deshalb beim ersten Start („Weitere Informationen → Trotzdem ausführen“).

## Was geändert ist

- **Skins:** VectorMol (Standard), RUB, Flatly, Dark, System und Classic (das Original-Aussehen). Auswahl oben rechts in der Kopfzeile oder über `?skin=<name>` an jeder Adresse. Gespeichert pro Browser.
- **Oberfläche:** schlanke Kopfzeile für Inventar und Laborjournal, Liniensymbole (Lucide, ISC) statt der alten Bilder, kompaktere Formulare und Listen, Editor-Werkzeugleiste nur bei Fokus, Rückfrage beim Blättern mit ungespeicherten Änderungen.
- **Strukturen:** VectorMol 2 als Standard-Editor; Strukturbilder als SVG mit den Atomfarben von VectorMol 2 (Einstellung „Atome farbig“ wird übernommen), auch im Dark-Skin.
- **Substruktursuche:** Der Feinvergleich nach dem Fingerprint-Vorfilter läuft ab 1000 Kandidaten parallel auf allen Prozessorkernen (Arbeitsprozesse `substructure_worker.php`, die sich kleine Pakete holen; bei Problemen automatisch wieder nacheinander). PHP mit JIT. Höchstzahl der Prozesse optional über `$g_settings["no_processors"]`.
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
| `install.sh` | Installation, Update, Status und Backup auf einem Linux-Server |
| `tools/windows/` | Windows-Installer: `build.ps1` (Komponenten, Prüfsummen), `open-enventory.iss` (Inno Setup), `runtime/oe.ps1` (Start, Stopp, Backup, Konfiguration) |
| `tools/backup.sh` | Datenbank-Backup (alle Datenbanken, datiert, komprimiert) |

Strukturbilder neu zeichnen (`tools/` ist in den Container eingehängt):

```
docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php storage
```

Ohne Docker: `OE_APP_DIR=/pfad/zu/open_enventory OE_DB_PASSWORD=... php tools/regenerate_reaction_images.php storage`.

## Lizenz

open enventory: GNU Affero General Public License v3 (siehe `open_enventory_2026-10-29/COPYING`). „open enventory“ ist eine eingetragene Marke von Felix Rudolphi und Lukas Gooßen. Lucide-Symbole: ISC. Schriften Instrument Sans und IBM Plex Mono: SIL Open Font License. VectorMol 2: Apache License 2.0.

Der Windows-Installer enthält außerdem unverändert: Apache HTTP Server (Apache License 2.0, Build von Apache Lounge), PHP (PHP License 3.01), MariaDB (GPL v2, Quelltext unter [mariadb.org](https://mariadb.org/download/)), PEAR-Basisklassen (BSD), das CA-Zertifikatsbündel von curl/Mozilla (MPL 2.0). Die Lizenztexte liegen im Programmordner unter `licenses\`.
