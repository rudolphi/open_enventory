# open enventory – modernisiert

open enventory (Chemikalieninventar und elektronisches Laborjournal, © Felix Rudolphi und Lukas Gooßen, AGPL v3) in der Version 2026-11-27, mit neuer Oberfläche und als Docker-Container lauffähig.

Dieser Branch (`rub`) baut auf Felix Rudolphis Repository [rudolphi/open_enventory](https://github.com/rudolphi/open_enventory) auf: dessen Stand, ergänzt um die Korrekturen der SourceForge-Version 2026-10-29, die auf GitHub noch fehlten; darauf die Änderungen der Arbeitsgruppe Gooßen (Ruhr-Universität Bochum) als einzelne Commits. Die Anwendung liegt wie bei Felix an der Wurzel; Docker, Installer, Werkzeuge und der Quelltext von VectorMol 2 (`vectormol2/`) liegen daneben und werden nicht ausgeliefert.

## Welche Installation passt?

| Einsatz | Installation |
|---|---|
| Linux-Server für eine Arbeitsgruppe | [Linux-Installer mit Docker](#installation-auf-einem-linux-server). Für den Zugriff im Netz einen Webserver mit HTTPS vorschalten. |
| Linux-Server ohne Docker (Ubuntu 24.04+, Debian 12+), z. B. neben anderen Webseiten | [Installation direkt auf dem Server](#installation-direkt-auf-einem-linux-server-ohne-docker). |
| Eigener Rechner mit Docker (Linux, macOS oder Windows) | [Lokal mit Docker Compose starten](#lokal-mit-docker-compose-starten). |
| Eigener Windows-Rechner ohne Docker | [Windows-Setup](#windows-ohne-docker-für-den-eigenen-rechner). |
| Bestehende open-enventory-Installation | Die aktuelle Version separat installieren und anschließend die [Daten übernehmen](#alte-installation-übernehmen-z-b-xampp-oder-linux-mit-php-7). |

Die Docker-Installation verwendet die open-enventory-Dateien aus deinem lokalen Projektordner. Der frühere Linux-Installer `install_open_enventory.sh` wurde entfernt. Er lud ein älteres ZIP-Archiv von Sciformation, und der SourceForge-Link oben dokumentiert die Herkunft des ursprünglichen Codes.

## Lokal mit Docker Compose starten

Voraussetzung: Docker Desktop (Windows/Mac) oder Docker (Linux).

1. Starten:
   ```
   docker compose up -d --build
   ```
2. Im Browser **http://localhost:8080** öffnen. Beim ersten Aufruf legt man das Passwort für den Administrator (`root`) fest, zweimal eingeben. Es wird nirgends gespeichert.
3. Mit Datenbank `storage`, Benutzer `root` und diesem Passwort anmelden. Die erste Anmeldung legt die Datenbank an und öffnet das **Datenmanagement**: Daten einer alten Installation übernehmen, Beispieldaten anlegen oder neu beginnen.

Apache, PHP 8.5 und MariaDB laufen zusammen in einem Container (Ubuntu; open enventorys Benutzer sind MySQL-Konten `user@localhost`). Die Datenbank liegt im Docker-Volume `oe-db` und bleibt beim Neustart erhalten. Die Seite ist nur vom eigenen Rechner aus erreichbar.

`docker compose down` entfernt den Container und behält die Datenbank. `docker compose down -v` löscht zusätzlich das Volume **mit der gesamten Datenbank**. Der Git-Checkout, die `.env` und etwaige Backup-Dateien bleiben auf dem Rechner.

## Installation auf einem Linux-Server

Derselbe Container wie auf dem Arbeitsplatzrechner. Der Installer fragt im Terminal nach lokalem Zugriff oder Zugriff aus dem LAN.

1. Das Repository klonen und `install-docker-linux.sh` aus dem Checkout starten. Auf Ubuntu kann das Skript die fehlenden Docker-Pakete (`docker.io` und `docker-compose-v2`) über die bereits konfigurierten APT-Quellen installieren. Auf anderen Linux-Distributionen müssen Docker Engine und Compose v2 bereits vorhanden sein. Ein Passwort wird nicht erzeugt: Nach dem Start zeigt das Skript die Adresse, beim ersten Aufruf im Browser legt man das Administrator-Passwort selbst fest.
   ```sh
   git clone -b rub https://github.com/rudolphi/open_enventory.git open-enventory
   cd open-enventory
   sudo sh install-docker-linux.sh --backup-cron
   ```
   Bei einem vorhandenen Checkout genügt der letzte Befehl aus dessen Verzeichnis. Der Installer baut open enventory aus dem Checkout (die Anwendung liegt an seiner Wurzel). Bei separat abgelegter Skriptdatei gibst du den vollständigen Projektordner mit `--dir` an.

   Bei jeder Installation und jedem Update prüft Docker auf ein aktuelles Ubuntu-Basisimage und baut den Container ohne Build-Cache. Apache, PHP und MariaDB werden dabei aus den Ubuntu-Paketquellen im Image installiert.

   Der Installer stellt eine einzige Frage: *Wer soll open enventory benutzen?* `1` nur dieser Server (für den Zugriff über einen Webserver mit HTTPS, siehe Schritt 2) oder `2` die Rechner im lokalen Netz; Adresse und Netz des Servers erkennt er selbst, Enter übernimmt den Vorschlag. Docker wird bei Bedarf ohne Rückfrage installiert und gestartet. Die Ausgabe bleibt kurz, alle Details stehen in `install.log`; bei einem Fehler zeigt der Installer die letzten Zeilen und den Weg zum Log. Die LAN-Einstellung lässt sich auch direkt setzen:

   ```sh
   sudo sh install-docker-linux.sh --lan 192.168.1.20 192.168.1.0/24
   ```

   Apache erlaubt den Zugriff vom angegebenen Subnetz. Die Adresse lautet in diesem Beispiel `http://192.168.1.20:8080`. HTTP überträgt Anmeldedaten unverschlüsselt. Für HTTPS den folgenden Schritt verwenden.

   Optionen sind `--port 127.0.0.1:8080` (nur lokal, setzt den LAN-Modus zurück), `--dir` (Projektverzeichnis), `--backup-cron` (Backup jede Nacht um 02:15) und `--yes` (keine Rückfragen).
2. Für HTTPS den Container lokal gebunden lassen und einen Webserver mit Zertifikat davorsetzen, z. B. nginx:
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
3. Im Browser `https://<server>/` öffnen und gleich nach der Installation das Administrator-Passwort (`root`) festlegen, zweimal eingeben. Es wird nirgends gespeichert; wer die Seite zuerst öffnet, legt es fest. Danach als `root` anmelden: Die erste Anmeldung öffnet das **Datenmanagement** (alte Installation übernehmen, Beispieldaten, neu beginnen).

**Backup:** `sudo sh install-docker-linux.sh backup` (oder `tools/backup.sh`) sichert alle Datenbanken samt der Benutzerkonten nach `backups/open-enventory-<Datum>.sql.gz`; nachts automatisch mit `--backup-cron`. Den Ordner `backups/` zusätzlich auf einen anderen Rechner sichern. Zurückspielen: `gunzip -c backups/<Datei> | docker compose exec -T open-enventory mariadb -u root`.

**Update:** `sudo sh install-docker-linux.sh update` erstellt zuerst ein Backup, holt `main` vom GitLab-Repository und baut den Container neu. Ruft man den Installer ohne Befehl auf, wo open enventory schon läuft, fragt er, was geschehen soll; Enter wählt das Update. **Status:** `sudo sh install-docker-linux.sh status`.

## Installation direkt auf einem Linux-Server (ohne Docker)

Für Ubuntu 24.04 oder neuer und Debian 12 oder neuer. Apache, PHP (8.2 oder neuer) und MariaDB kommen aus den Paketquellen der Distribution. Ein vorhandener Apache mit anderen Seiten und ein vorhandenes MariaDB werden mitbenutzt. Läuft nginx oder MySQL auf dem Server, verweist der Installer auf die Docker-Variante.

```sh
sudo git clone -b rub https://github.com/rudolphi/open_enventory.git /opt/open-enventory
sudo sh /opt/open-enventory/install-native-linux.sh
```

Der Projektordner muss für den Webserver lesbar sein, also z. B. `/opt/open-enventory` statt eines Home-Verzeichnisses. Der Installer fragt nacheinander, Enter übernimmt jeweils den Vorschlag:

1. **Pfad:** Vorschlag `/open-enventory`, also `http://<server>/open-enventory` neben den anderen Seiten des Servers. Mit `/` wird open enventory zur Hauptseite.
2. **Zugriff:** `1` nur dieser Server (für einen HTTPS-Proxy), `2` lokales Netz (wird erkannt) oder `3` alle (Server hinter einer Firewall).
3. **Vorschaubilder** für PDF- und TIFF-Anhänge (Ghostscript, Poppler, ImageMagick).
4. **Nächtliche Sicherung** um 02:15 nach `backups/`.

Nach einer Zusammenfassung installiert er die Pakete und übernimmt die PHP- und MariaDB-Einstellungen des Docker-Containers (`/etc/php/<Version>/*/conf.d/99-open-enventory.ini`, `/etc/mysql/mariadb.conf.d/99-open-enventory.cnf`). Außerdem schreibt er die Apache-Konfiguration `open-enventory.conf`. Danach öffnet man die angezeigte Adresse und legt das Administrator-Passwort fest, wie bei Docker. Bis dahin richtet `open-enventory-setup.service` die Einrichtungsseite bei jedem Start neu ein. Die Antworten liegen in `/etc/open-enventory/install.conf` (ohne Passwörter). Ein erneuter Aufruf des Installers fragt, was geschehen soll: aktualisieren (Enter), Einstellungen ändern, Status oder abbrechen; `install` ändert die Einstellungen direkt, `--yes` übernimmt die bisherigen. Die Ausgabe bleibt kurz, Details stehen in `install.log`, bei einem Fehler zeigt der Installer den Weg dorthin.

Weitere Befehle: `sudo sh install-native-linux.sh update` (Sicherung, `git pull`, Einstellungen neu anwenden), `status`, `backup` und `import DATEI` (siehe unten). Zurückspielen einer Sicherung: `gunzip -c backups/<Datei> | sudo mariadb -u root`. Für HTTPS z. B. `sudo apt install certbot python3-certbot-apache && sudo certbot --apache`.

## Alte Installation übernehmen (z. B. XAMPP oder Linux mit PHP 7)

Die neue Installation läuft daneben, das alte System wird nur gelesen. Bis alles geprüft ist, kann man mit dem alten weiterarbeiten.

1. **Auf dem alten Server exportieren:** `sh tools/migrate/oe-export.sh` (Skript hinüberkopieren). Es erzeugt *eine* Datei `open-enventory-export-….sql.gz` mit allen open-enventory-Datenbanken und den Passwort-Hashes der Benutzer. Ein `mysqldump` (`-A` oder `--databases`) oder ein phpMyAdmin-Export geht auch; fehlt darin die Systemdatenbank `mysql`, bekommen die Benutzer neue Passwörter, die am Ende angezeigt werden.
2. **In der neuen Installation einspielen:** `sudo sh install-docker-linux.sh import DATEI` bzw. `install-native-linux.sh import DATEI` (macht vorher eine Sicherung; fragt, wenn es eine Datenbank gleichen Namens schon gibt) oder im Browser als root unter *Einstellungen → Datenmanagement → Datensicherung einspielen* (bis etwa 1 GB). Nach der ersten Anmeldung führt open enventory selbst dorthin. `install-docker-linux.sh import` fragt nach dem Administrator-Passwort und speichert es nicht.

Danach wird jede Datenbank automatisch repariert, mit open enventorys eigenen Funktionen: Anpassung an die aktuelle Version (`update.php`), Benutzer mit ihren Rechten und bisherigen Passwörtern, SMILES und Fingerprints für die Suche neu berechnet, Strukturbilder neu gezeichnet. Getestet von open enventory 2023-04-02 (PHP 7.4, MariaDB 10.3).

## Datenmanagement (root)

*Einstellungen → Datenmanagement*, nur für den Administrator (root):

- **Import:** Datensicherung einer alten Installation, Gebinde aus einer Tabelle.
- **Export:** eine Datenbank als Datei herunterladen, im selben Format wie der Export alter Installationen (mit den Passwörtern der Benutzer), z. B. um sie in die Windows-Version auf einem eigenen Rechner einzuspielen.
- **Beispieldaten:** eine eigene Datenbank `beispiel` (Benutzer und Passwort `beispiel`) mit Projekt, Laborjournal, Reaktionen, Molekülen und Gebinden; mit einem Klick angelegt und wieder entfernt, die eigenen Daten bleiben unberührt.
- **Entfernen:** links suchen (Projekt, Laborjournal, Person, …), in der Ergebnisliste der Papierkorb *Aus open enventory entfernen*; oder direkt ein Projekt oder einen Mitarbeiter wählen. Vorschau, Bestätigung durch Eintippen von LÖSCHEN, vorher eine Sicherung der Datenbank zum Herunterladen. Entfernt wird, was nur zu diesen Datensätzen gehört (Reaktionen mit Komponenten und Analytik, Laborjournale, Logins); das Inventar bleibt, Reaktionen behalten ihre Kopie der Substanzdaten.

## Windows (ohne Docker, für den eigenen Rechner)

`open-enventory-setup-<Version>.exe` installiert open enventory für den angemeldeten Benutzer, **ohne Administratorrechte**: Apache, PHP 8.5 und MariaDB 11.8 liegen im Programmordner (`%LOCALAPPDATA%\Programs\open-enventory`), es werden keine Dienste eingerichtet. Startmenü:

- **open enventory starten** – startet Datenbank und Webserver und öffnet den Browser. Beim ersten Start legt man im Browser das Administrator-Passwort (`root`) fest, zweimal eingeben; es wird nirgends gespeichert. Die erste Anmeldung öffnet das Datenmanagement.
- **beenden**, **Status**, **Passwort zurücksetzen** (neues Administrator-Passwort im Browser festlegen; geht nur für den Windows-Benutzer, der installiert hat), **Datensicherung** (nach `Dokumente\open enventory Datensicherung`, gleiches Format wie `tools/backup.sh`).

Daten (Datenbank, Einstellungen, Logs) liegen in `%LOCALAPPDATA%\open-enventory` und bleiben beim Deinstallieren erhalten, wenn man es nicht anders wählt; ein Update installiert man einfach über die alte Version. Die Ports werden automatisch gewählt (Web ab 8080, Datenbank ab 3307), erreichbar ist alles nur vom eigenen Rechner. Nur wenn die Microsoft-VC++-Laufzeit (14.50 oder neuer) fehlt, installiert das Setup sie und Windows fragt einmal nach Administratorrechten. Vorschaubilder für PDF- und TIFF-Anhänge (Ghostscript, ImageMagick) fehlen unter Windows.

**Bauen:** `powershell -ExecutionPolicy Bypass -File tools\windows\build.ps1` (braucht [Inno Setup 6](https://jrsoftware.org/isdl.php)). Die Komponenten werden heruntergeladen und gegen die SHA256-Werte in `build.ps1` geprüft; Ergebnis in `dist\`. Das Setup ist nicht signiert, Windows SmartScreen warnt deshalb beim ersten Start („Weitere Informationen → Trotzdem ausführen“).

## Änderungen in Version 2026-11-27

Das [Changelog](CHANGELOG.txt) enthält diese Version und die historischen Versionsnotizen des Originalprojekts ab Februar 2013.

- **Linux-Installation:** `install-docker-linux.sh` baut open enventory aus dem lokalen Projektordner. Die Laufzeitpakete kommen aus den Ubuntu-Paketquellen. Der frühere ZIP-Installer entfällt. Der Linux-Installer unterstützt weiterhin Updates, Statusabfragen, Backups und den Import alter Datenbanken.
- **Windows-Installation:** Ein portables Setup bündelt Apache, PHP und MariaDB für den eigenen Rechner.
- **Datenmanagement:** Datenbanken aus bestehenden Installationen importieren, Sicherungen exportieren, Beispieldaten anlegen und ausgewählte Einträge mit Vorschau und Sicherung löschen.
- **Skins:** VectorMol (Standard), RUB, Flatly, Dark, System und Classic (das Original-Aussehen). Auswahl oben rechts in der Kopfzeile oder über `?skin=<name>` an jeder Adresse. Gespeichert pro Browser.
- **Oberfläche:** schlanke Kopfzeile für Inventar und Laborjournal, Liniensymbole (Lucide, ISC) statt der alten Bilder, kompaktere Formulare und Listen, Editor-Werkzeugleiste nur bei Fokus, Rückfrage beim Blättern mit ungespeicherten Änderungen.
- **Strukturen:** VectorMol 2 als Standard-Editor, SVG-Strukturbilder mit den Atomfarben von VectorMol 2 (auch im Dark-Skin) und wieder erreichbare Schaltflächen in der Strukturvorschau.
- **Substruktursuche:** Der Feinvergleich nach dem Fingerprint-Vorfilter läuft ab 1000 Kandidaten parallel auf allen Prozessorkernen (Arbeitsprozesse `substructure_worker.php`, die sich kleine Pakete holen; bei Problemen automatisch wieder nacheinander). PHP mit JIT. Höchstzahl der Prozesse optional über `$g_settings["no_processors"]`.
- **Fehlerbehebungen:** Korrekturen im Bestellsystem, am Barcode-Terminal und bei der Tab-Navigation.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `/` (Wurzel) | die Anwendung, wie in Felix' Repository |
| `lib/theme/` | Skins (`themes.php`), Stylesheets, Liniensymbole |
| `VecMol2/` | VectorMol 2 (Build) |
| `vectormol2/` | VectorMol 2 (Quelltext; Releases im Projekt der Arbeitsgruppe) |
| `docker/`, `compose.yaml` | Container |
| `tools/icons/` | erzeugt die Liniensymbole aus Lucide (`npm install`, `node build-icons.mjs`); eigene Symbole in `custom/` |
| `tools/regenerate_reaction_images.php` | zeichnet gespeicherte Struktur- und Reaktionsbilder neu (z. B. nach einem Import) |
| `tools/migrate/` | `oe-export.sh` (Export alter Installationen), `oe-import.php` (Import mit Reparatur), `open-enventory-beispiel.sql.gz` (Beispieldatenbank) |
| `install-docker-linux.sh` | Installation, Update, Status und Backup auf einem Linux-Server |
| `tools/windows/` | Windows-Installer: `build.ps1` (Komponenten, Prüfsummen), `open-enventory.iss` (Inno Setup), `runtime/oe.ps1` (Start, Stopp, Backup, Konfiguration) |
| `tools/backup.sh` | Datenbank-Backup (alle Datenbanken, datiert, komprimiert) |

Strukturbilder neu zeichnen (`tools/` ist in den Container eingehängt):

```
docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php storage
```

Ohne Docker: `OE_APP_DIR=/pfad/zu/open_enventory OE_DB_PASSWORD=... php tools/regenerate_reaction_images.php storage`.

## Lizenz

open enventory: GNU Affero General Public License v3 (siehe `COPYING`). „open enventory“ ist eine eingetragene Marke von Felix Rudolphi und Lukas Gooßen. Lucide-Symbole: ISC. VectorMol 2: Apache License 2.0.

Der Windows-Installer enthält außerdem unverändert: Apache HTTP Server (Apache License 2.0, Build von Apache Lounge), PHP (PHP License 3.01), MariaDB (GPL v2, Quelltext unter [mariadb.org](https://mariadb.org/download/)), PEAR-Basisklassen (BSD), das CA-Zertifikatsbündel von curl/Mozilla (MPL 2.0). Die Lizenztexte liegen im Programmordner unter `licenses\`.
