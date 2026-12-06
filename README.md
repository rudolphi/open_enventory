# open enventory – modernisiert

open enventory (Chemikalieninventar und elektronisches Laborjournal, © Felix Rudolphi und Lukas Gooßen, AGPL v3) in der Version 2026-11-27, mit neuer Oberfläche und als Docker-Container lauffähig.

Dieser Branch (`rub`) baut auf Felix Rudolphis Repository [rudolphi/open_enventory](https://github.com/rudolphi/open_enventory) auf: dessen Stand, ergänzt um die Korrekturen der SourceForge-Version 2026-10-29, die auf GitHub noch fehlten; darauf die Änderungen der Arbeitsgruppe Gooßen (Ruhr-Universität Bochum) als einzelne Commits. Die Anwendung liegt in `app/`; daneben Docker (`docker/`, `compose.yaml`), der Linux-Installer, die Werkzeuge (`tools/`) und der Quelltext von VectorMol 2 (`vectormol2/`), die nicht ausgeliefert werden.

## Installation

Von einfach nach aufwendig:

| Einsatz | Weg |
|---|---|
| Eigener Windows-Rechner | [Eine Datei herunterladen und starten](#windows-eine-datei-starten): `open-enventory-setup-<Version>.exe`, ohne Administratorrechte. |
| Eigener Mac | [Ein Paket herunterladen und installieren](#macos-ein-paket-herunterladen-und-installieren): `open-enventory-<Version>.pkg`; richtet Docker Desktop mit ein. |
| Linux-Server für eine Arbeitsgruppe | [`install-linux.sh` starten](#linux-server-install-linuxsh), Auswahl **1 – mit Docker**. Für den Zugriff im Netz einen Webserver mit HTTPS vorschalten. |
| Linux-Server neben anderen Webseiten (Ubuntu 24.04+, Debian 12+) | [`install-linux.sh` starten](#linux-server-install-linuxsh), Auswahl **2 – direkt auf dem Server** (Apache, PHP, MariaDB aus den Paketquellen). |
| Entwicklung, eigener Rechner mit Docker | [Docker Compose von Hand](#docker-compose-von-hand). |
| Bestehende open-enventory-Installation | Die neue Version daneben installieren und die [Daten übernehmen](#alte-installation-übernehmen-z-b-xampp-oder-linux-mit-php-7). |

## Windows: eine Datei starten

1. Die Setup-Datei herunterladen: unter [Releases](https://github.com/rudolphi/open_enventory/releases) beim neuesten Eintrag die Datei **`open-enventory-setup-<Version>.exe`** anklicken (unter *Assets*). Zurzeit: [open-enventory-setup-2026.12.06.2.exe](https://github.com/rudolphi/open_enventory/releases/download/rub-2026.12.06.2/open-enventory-setup-2026.12.06.2.exe), eine Testversion aus diesem Branch. Nicht *Code → Download ZIP*: das ist der Quelltext, kein Setup.
2. Die heruntergeladene Datei (im Ordner *Downloads*) doppelklicken. Windows SmartScreen warnt, weil das Setup nicht signiert ist: *Weitere Informationen → Trotzdem ausführen*.
3. Dem Setup folgen (*Weiter*, *Installieren*). Am Ende ist *open enventory jetzt starten* angehakt: *Fertigstellen* klicken. Der Browser öffnet sich und führt durch die Einrichtung: das Passwort für den Verwalter festlegen (er heißt fest `root`), *Weiter*, im Kasten *Einrichtung* das eigene Benutzerkonto anlegen (oder die Datensicherung einer alten Installation einspielen; deren Benutzer kommen mit) und *Einrichtung abschließen*.

Das Setup installiert open enventory für den angemeldeten Benutzer, **ohne Administratorrechte**: Apache, PHP 8.5 und MariaDB 11.8 liegen im Programmordner (`%LOCALAPPDATA%\Programs\open-enventory`), es werden keine Dienste eingerichtet. Es prüft selbst, was da ist: eine schon installierte Version (dann wird es ein Update, die Daten bleiben), freie Ports (Web ab 8080, Datenbank ab 3307) und die Microsoft-VC++-Laufzeit (fehlt sie, installiert das Setup sie, und Windows fragt einmal nach Administratorrechten). Startmenü:

- **open enventory starten** – startet Datenbank und Webserver und öffnet den Browser. Beim ersten Start legt man im Browser das Administrator-Passwort (`root`) fest, zweimal eingeben; es wird nirgends gespeichert. Die erste Anmeldung öffnet das Datenmanagement.
- **beenden**, **Status**, **Passwort zurücksetzen** (neues Administrator-Passwort im Browser festlegen; geht nur für den Windows-Benutzer, der installiert hat), **Datensicherung** (nach `Dokumente\open enventory Datensicherung`, gleiches Format wie `tools/backup.sh`).

Daten (Datenbank, Einstellungen, Logs) liegen in `%LOCALAPPDATA%\open-enventory` und bleiben beim Deinstallieren erhalten, wenn man es nicht anders wählt. Erreichbar ist open enventory nur vom eigenen Rechner. Vorschaubilder für PDF- und TIFF-Anhänge (Ghostscript, ImageMagick) fehlen unter Windows.

**Bauen:** `powershell -ExecutionPolicy Bypass -File tools\windows\build.ps1` (braucht [Inno Setup 6](https://jrsoftware.org/isdl.php)). Die Komponenten werden heruntergeladen und gegen die SHA256-Werte in `build.ps1` geprüft; Ergebnis in `dist\`.

## macOS: ein Paket herunterladen und installieren

1. Unter [Releases](https://github.com/rudolphi/open_enventory/releases) beim neuesten Eintrag die Datei **`open-enventory-<Version>.pkg`** herunterladen (unter *Assets*). Zurzeit: [open-enventory-2026.12.06.2.pkg](https://github.com/rudolphi/open_enventory/releases/download/rub-2026.12.06.2/open-enventory-2026.12.06.2.pkg), eine Testversion aus diesem Branch.
2. Die Datei im Ordner *Downloads* mit der rechten Maustaste anklicken und *Öffnen* wählen (nötig, weil das Paket nicht von Apple signiert ist). Ab macOS 15 stattdessen: doppelklicken, die Warnung schließen, dann *Systemeinstellungen → Datenschutz & Sicherheit → Dennoch öffnen*.
3. Dem Installationsprogramm folgen; es legt das Programm *open enventory* in *Programme* ab und fragt dafür nach Ihrem Passwort. Danach öffnet sich ein Terminal-Fenster mit der Einrichtung.
4. Fehlt Docker Desktop, fragt die Einrichtung, ob sie es für diesen Mac (Apple Silicon oder Intel) von docker.com laden und installieren soll, etwa 600 MB; macOS fragt dabei noch einmal nach Ihrem Passwort. Mit der Installation akzeptiert man die [Lizenz von Docker Desktop](https://www.docker.com/legal/docker-subscription-service-agreement/) (kostenlos für Bildung, Forschung und kleine Firmen).
5. Am Ende öffnet sich der Browser und führt durch die Einrichtung, wie unter Windows: Passwort für `root`, eigenes Benutzerkonto, *Einrichtung abschließen*.

open enventory läuft dann in einem Container von Docker Desktop, erreichbar nur von diesem Mac (`http://localhost:8080`, ist der Port belegt, der nächste freie). Das Programm liegt in `~/open-enventory`, die Datenbank im Docker-Volume `open-enventory_oe-db`. **Später starten:** Programm *open enventory* (in *Programme* oder über Spotlight); es startet bei Bedarf auch Docker Desktop. **Beenden:** in Docker Desktop den Container *open-enventory* stoppen. **Update:** das neue Paket genauso installieren; die Einrichtung läuft dann noch einmal, die Daten bleiben.

**Bauen:** auf einem Mac `sh tools/mac/build-pkg.sh <Version>` (Ergebnis in `dist/`). Auf GitHub baut der Workflow *macOS package* (`.github/workflows/mac-pkg.yml`) das Paket selbst: für jedes veröffentlichte Release mit einem Tag `rub-<Version>` und hängt es dort an; bei einem Push auf `rub`, der `tools/mac/` ändert, als Testdatei unter *Actions → Lauf → Artifacts*.

## Linux-Server: `install-linux.sh`

Ein Installer für beide Wege. Eine Zeile im Terminal genügt, für eine neue Installation ebenso wie für ein Update, eine Reparatur oder eine abgebrochene Installation:

```sh
wget -qO- https://raw.githubusercontent.com/rudolphi/open_enventory/rub/install-linux.sh | sudo sh
```

Der Installer holt das Programm selbst nach `/opt/open-enventory` (ein anderer Ordner: `… | sudo sh -s -- --dir ORDNER`). Liegt dort schon ein Programmordner ohne laufende Installation – eine ältere Fassung oder ein abgebrochener Versuch –, bringt er ihn auf den neuen Stand; eine laufende Installation lässt er, wie sie ist, bis man im Menü *Aktualisieren* wählt (mit Sicherung vorher). Wer das Repository selbst klont, startet `sudo sh /opt/open-enventory/install-linux.sh`.

Er zeigt, was er auf dem Server vorfindet (Docker, Apache, MariaDB, nginx, MySQL), und fragt, wie installiert werden soll; Enter übernimmt den Vorschlag:

1. **Mit Docker** (einfach): open enventory in einem eigenen Container, sonst wird auf dem Server nichts verändert. Vorschlag, wenn Docker schon läuft oder wenn nginx bzw. MySQL auf dem Server sind.
2. **Direkt auf dem Server** (mehr Handarbeit): Apache, PHP und MariaDB aus den Paketquellen, neben anderen Webseiten. Vorschlag, wenn kein Docker da ist; Docker wird dann nicht installiert.

Danach führt der gewählte Weg durch seine eigenen Fragen. Ein Passwort wird nicht erzeugt. Am Ende öffnet der Installer die Adresse im Browser (auf einem Rechner mit Desktop; sonst zeigt er sie an). Dort: (1) das Passwort für den Verwalter festlegen – er heißt fest `root` –, zweimal eingeben; wer die Seite zuerst öffnet, legt es fest. (2) *Weiter*: man ist ohne weiteres Tippen als root angemeldet, die Datenbank wird angelegt. (3) Im **Datenmanagement** das eigene Benutzerkonto für die tägliche Arbeit anlegen (Name, Benutzername, Passwort, Kürzel fürs Laborjournal) – auch wer open enventory allein nutzt; root bleibt für die Verwaltung. Kommen die Daten aus einer alten Installation, stattdessen zuerst importieren: deren Benutzer kommen mit. Die Ausgabe bleibt kurz, alle Details stehen in `install.log` (nur auf dem Server lesbar, nicht über den Webserver); bei einem Fehler zeigt der Installer die letzten Zeilen und den Weg zum Log.

Findet der Installer schon eine Installation – hier oder in einem anderen Ordner, mit Docker oder direkt –, sagt er, was er gefunden hat, bleibt bei deren Weg und fragt, was geschehen soll. Eine Installation, die mittendrin abgebrochen ist (Fehler, belegter Port, Strg+C), setzt er dort fort, wo sie stehen geblieben ist, mit den Antworten von vorher. So lässt sich eine neue Version neben einer alten testen: *zusätzlich hier installieren* wählen, der belegte Port wird erkannt und ein freier angeboten; mit *Daten übernehmen* (7) die Daten der alten holen; ist alles gut, mit *entfernen* (8) die alte entfernen und ihren Port übernehmen.

| Befehl | |
|---|---|
| `sudo sh install-linux.sh` | fragt, was geschehen soll: aktualisieren (Enter), reparieren, Port ändern (Docker), Zugriff bzw. Einstellungen ändern, Status, zusätzlich hier neu installieren (wenn die gefundene in einem anderen Ordner liegt) oder abbrechen |
| `sudo sh install-linux.sh repair` | mit der vorhandenen Version neu einrichten und starten (Daten und Einstellungen bleiben) |
| `sudo sh install-linux.sh port [PORT]` | Docker: auf einem anderen Port lauschen |
| `sudo sh install-linux.sh takeover [ORDNER]` | Docker: die Daten der Installation in einem anderen Ordner hierher übernehmen (dort direkt aus dem Container gesichert, hier vorher gesichert, dann eingespielt); die andere bleibt unverändert. Im Menü: 7 |
| `sudo sh install-linux.sh remove [ORDNER]` | Docker: die Installation in einem anderen Ordner entfernen (nach Rückfrage; vorher gesichert nach `backups/`; ihre Datenbank auf Wunsch behalten, ihr Ordner bleibt liegen) und danach ihren Port hier übernehmen. Im Menü: 8 |
| `sudo sh install-linux.sh uninstall` | zeigt alle Installationen auf dem Rechner (mit Docker und direkt) nummeriert; man wählt eine oder mehrere (z. B. `1 2`); für jede fragt er nach, sichert ihre Datenbanken nach `/var/backups/open-enventory/`, entfernt Container und Image und löscht ihre Datenbank und ihren Programmordner nur auf Nachfrage. Im Menü: 9 |
| `sudo sh install-linux.sh update` | Sicherung, neue Version immer von GitHub holen (`rudolphi/open_enventory`, Branch `rub`), gleich woher der Ordner einmal geklont wurde; hat er eine andere Versionsgeschichte, wird er nach Rückfrage auf den Stand von GitHub gesetzt; dann neu einrichten |
| `sudo sh install-linux.sh status` | läuft open enventory? |
| `sudo sh install-linux.sh backup` | alle Datenbanken samt Benutzerkonten nach `backups/open-enventory-<Datum>.sql.gz` |
| `sudo sh install-linux.sh import DATEI` | Sicherung, dann eine alte Datenbank einspielen und reparieren (siehe unten) |

`--docker` oder `--direct` wählen den Weg ohne Rückfrage, `--yes` nimmt alle Vorschläge. Ist der Port (Docker, 8080) schon belegt, sagt der Installer vor dem Bauen, von wem, und bietet einen anderen Port an oder bricht ab. Den Ordner `backups/` zusätzlich auf einen anderen Rechner sichern.

### 1 – Mit Docker

Apache, PHP 8.5 und MariaDB laufen zusammen in einem Container (Ubuntu; open enventorys Benutzer sind MySQL-Konten `user@localhost`). Auf Ubuntu installiert der Installer Docker (`docker.io`, `docker-compose-v2`) aus den Paketquellen, wenn es fehlt; auf anderen Distributionen müssen Docker Engine und Compose v2 schon da sein. Bei jeder Installation und jedem Update baut er den Container neu, mit aktuellem Ubuntu-Basisimage. Die Datenbank liegt im Docker-Volume `oe-db`.

Er stellt eine Frage: *Wer soll open enventory benutzen?* `1` nur dieser Server (für einen Webserver mit HTTPS davor) oder `2` die Rechner im lokalen Netz; Adresse und Netz des Servers erkennt er selbst. Weitere Optionen: `--lan 192.168.1.20 192.168.1.0/24` (LAN direkt setzen, Adresse dann `http://192.168.1.20:8080`), `--port 127.0.0.1:8080` (nur lokal), `--backup-cron` (Sicherung jede Nacht um 02:15), `--dir` (Projektordner). HTTP überträgt Anmeldedaten unverschlüsselt; für HTTPS den Container lokal gebunden lassen und einen Webserver mit Zertifikat davorsetzen, z. B. nginx:

```nginx
server {
    listen 443 ssl;
    server_name oe.example.org;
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

Zurückspielen einer Sicherung: `gunzip -c backups/<Datei> | docker compose exec -T open-enventory mariadb -u root`.

### 2 – Direkt auf dem Server: Webserver und Datenbank

Für Ubuntu 24.04 oder neuer und Debian 12 oder neuer. Apache, PHP (8.2 oder neuer) und MariaDB kommen aus den Paketquellen der Distribution; ein vorhandener Apache mit anderen Seiten und ein vorhandenes MariaDB werden mitbenutzt. Der Projektordner muss für den Webserver lesbar sein, also z. B. `/opt/open-enventory` statt eines Home-Verzeichnisses. Der Webserver liefert nur die Anwendung aus: `tools/`, `docker/`, `vectormol2/`, `.git`, die Installer und die Logs sind gesperrt. Er fragt nacheinander:

1. **Pfad:** Vorschlag `/open-enventory`, also `http://<server>/open-enventory` neben den anderen Seiten des Servers. Mit `/` wird open enventory zur Hauptseite.
2. **Zugriff:** `1` nur dieser Server (für einen HTTPS-Proxy), `2` lokales Netz (wird erkannt) oder `3` alle (Server hinter einer Firewall).
3. **Vorschaubilder** für PDF- und TIFF-Anhänge (Ghostscript, Poppler, ImageMagick).
4. **Nächtliche Sicherung** um 02:15 nach `backups/`.

Nach einer Zusammenfassung installiert er die Pakete, übernimmt die PHP- und MariaDB-Einstellungen des Docker-Containers (`/etc/php/<Version>/*/conf.d/99-open-enventory.ini`, `/etc/mysql/mariadb.conf.d/99-open-enventory.cnf`) und schreibt die Apache-Konfiguration `open-enventory.conf`. Bis das Administrator-Passwort festgelegt ist, richtet `open-enventory-setup.service` die Einrichtungsseite bei jedem Start neu ein. Die Antworten liegen in `/etc/open-enventory/install.conf` (ohne Passwörter); `install` ändert die Einstellungen, `--yes` übernimmt die bisherigen. Zurückspielen einer Sicherung: `gunzip -c backups/<Datei> | sudo mariadb -u root`. Für HTTPS z. B. `sudo apt install certbot python3-certbot-apache && sudo certbot --apache`.

## Docker Compose von Hand

Für die Entwicklung oder einen eigenen Rechner mit Docker Desktop (Windows, macOS) oder Docker (Linux), ohne Installer. Im Projektordner:

```
docker compose up -d --build
```

Im Browser **http://localhost:8080** öffnen, das Administrator-Passwort festlegen und mit Datenbank `storage`, Benutzer `root` anmelden. Der Projektordner ist in den Container eingehängt: Änderungen und `git pull` wirken ohne neuen Build. Einstellungen (Port, LAN) stehen in `.env`, siehe `compose.yaml`. `docker compose down` entfernt den Container und behält die Datenbank; `docker compose down -v` löscht zusätzlich das Volume **mit der gesamten Datenbank**.

## Alte Installation übernehmen (z. B. XAMPP oder Linux mit PHP 7)

Die neue Installation läuft daneben, das alte System wird nur gelesen. Bis alles geprüft ist, kann man mit dem alten weiterarbeiten.

1. **Auf dem alten Server exportieren:** `sh tools/migrate/oe-export.sh` (Skript hinüberkopieren). Es erzeugt *eine* Datei `open-enventory-export-….sql.gz` mit allen open-enventory-Datenbanken und den Passwort-Hashes der Benutzer. Ein `mysqldump` (`-A` oder `--databases`) oder ein phpMyAdmin-Export geht auch; fehlt darin die Systemdatenbank `mysql`, bekommen die Benutzer neue Passwörter, die am Ende angezeigt werden.
2. **In der neuen Installation einspielen:** `sudo sh install-linux.sh import DATEI` (macht vorher eine Sicherung; fragt, wenn es eine Datenbank gleichen Namens schon gibt) oder im Browser als root unter *Einstellungen → Datenmanagement → Datensicherung einspielen* (bis etwa 1 GB). Nach der ersten Anmeldung führt open enventory selbst dorthin. `install-linux.sh import` fragt nach dem Administrator-Passwort und speichert es nicht.

Danach wird jede Datenbank automatisch repariert, mit open enventorys eigenen Funktionen: Anpassung an die aktuelle Version (`update.php`), Benutzer mit ihren Rechten und bisherigen Passwörtern, SMILES und Fingerprints für die Suche neu berechnet, Strukturbilder neu gezeichnet. Getestet von open enventory 2023-04-02 (PHP 7.4, MariaDB 10.3).

## Datenmanagement (root)

*Einstellungen → Datenmanagement*, nur für den Administrator (root):

- **Import:** Datensicherung einer alten Installation, Gebinde aus einer Tabelle.
- **Export:** eine Datenbank als Datei herunterladen, im selben Format wie der Export alter Installationen (mit den Passwörtern der Benutzer), z. B. um sie in die Windows-Version auf einem eigenen Rechner einzuspielen.
- **Beispieldaten:** eine eigene Datenbank `beispiel` (Benutzer und Passwort `beispiel`) mit Projekt, Laborjournal, Reaktionen, Molekülen und Gebinden; mit einem Klick angelegt und wieder entfernt, die eigenen Daten bleiben unberührt.
- **Entfernen:** links suchen (Projekt, Laborjournal, Person, …), in der Ergebnisliste der Papierkorb *Aus open enventory entfernen*; oder direkt ein Projekt oder einen Mitarbeiter wählen. Vorschau, Bestätigung durch Eintippen von LÖSCHEN, vorher eine Sicherung der Datenbank zum Herunterladen. Entfernt wird, was nur zu diesen Datensätzen gehört (Reaktionen mit Komponenten und Analytik, Laborjournale, Logins); das Inventar bleibt, Reaktionen behalten ihre Kopie der Substanzdaten.

## Änderungen in Version 2026-11-27

Das [Changelog](CHANGELOG.txt) enthält diese Version und die historischen Versionsnotizen des Originalprojekts ab Februar 2013.

- **Linux-Installation:** `install-linux.sh` (mit Docker) baut open enventory aus dem lokalen Projektordner. Die Laufzeitpakete kommen aus den Ubuntu-Paketquellen. Der frühere ZIP-Installer entfällt. Der Linux-Installer unterstützt weiterhin Updates, Statusabfragen, Backups und den Import alter Datenbanken.
- **Windows-Installation:** Ein portables Setup bündelt Apache, PHP und MariaDB für den eigenen Rechner.
- **Datenmanagement:** Datenbanken aus bestehenden Installationen importieren, Sicherungen exportieren, Beispieldaten anlegen und ausgewählte Einträge mit Vorschau und Sicherung löschen.
- **Skins:** VectorMol (Standard), RUB, Flatly, Dark, System und Classic (das Original-Aussehen). Auswahl oben rechts in der Kopfzeile oder über `?skin=<name>` an jeder Adresse. Gespeichert pro Browser.
- **Oberfläche:** schlanke Kopfzeile für Inventar und Laborjournal, eigene Liniensymbole statt der alten Bilder, kompaktere Formulare und Listen, Editor-Werkzeugleiste nur bei Fokus, Rückfrage beim Blättern mit ungespeicherten Änderungen.
- **Strukturen:** VectorMol 2 als Standard-Editor, SVG-Strukturbilder mit den Atomfarben von VectorMol 2 (auch im Dark-Skin) und wieder erreichbare Schaltflächen in der Strukturvorschau.
- **Substruktursuche:** Der Feinvergleich nach dem Fingerprint-Vorfilter läuft ab 1000 Kandidaten parallel auf allen Prozessorkernen (Arbeitsprozesse `substructure_worker.php`, die sich kleine Pakete holen; bei Problemen automatisch wieder nacheinander). PHP mit JIT. Höchstzahl der Prozesse optional über `$g_settings["no_processors"]`.
- **Fehlerbehebungen:** Korrekturen im Bestellsystem, am Barcode-Terminal und bei der Tab-Navigation.

## Aufbau

| Pfad | Inhalt |
|---|---|
| `app/` | die Anwendung (in Felix' Repository liegt sie an der Wurzel); im Container `/var/www/html`, unter Windows `htdocs` |
| `app/lib/theme/` | Skins (`themes.php`), Stylesheets, Liniensymbole |
| `app/VecMol2/` | VectorMol 2 (Build) |
| `vectormol2/` | VectorMol 2 (Quelltext; Releases im Projekt der Arbeitsgruppe) |
| `install-linux.sh` | der Linux-Installer für beide Wege (mit Docker oder direkt): Installation, Update, Reparatur, Port, Status, Backup, Import, Daten übernehmen, Entfernen |
| `docker/`, `compose.yaml` | Container |
| `tools/` | neben der Anwendung, wie im Container (`/var/www/tools`) und unter Windows: |
| `tools/backup.sh` | Datenbank-Backup (alle Datenbanken, datiert, komprimiert) |
| `tools/migrate/` | `oe-export.sh` (Export alter Installationen), `oe-import.php` (Import mit Reparatur), `open-enventory-beispiel.sql.gz` (Beispieldatenbank) |
| `tools/regenerate_reaction_images.php` | zeichnet gespeicherte Struktur- und Reaktionsbilder neu (z. B. nach einem Import) |
| `tools/icons/` | erzeugt die Liniensymbole aus den eigenen Zeichnungen in `glyphs.mjs` (`node build-icons.mjs`, ohne npm); ganz gezeichnete Symbole in `custom/` |
| `tools/mac/` | Mac-Paket: `build-pkg.sh` (baut auf einem Mac `dist/open-enventory-<Version>.pkg`), `start.sh` (das Programm *open enventory*), `open enventory installieren.command` (Einrichtung: Docker Desktop, Container, Browser), `postinstall` |
| `tools/windows/` | Windows-Installer: `build.ps1` (Komponenten, Prüfsummen), `open-enventory.iss` (Inno Setup), `runtime/oe.ps1` (Start, Stopp, Backup, Konfiguration) |

Strukturbilder neu zeichnen (`tools/` ist in den Container eingehängt):

```
docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php storage
```

Ohne Docker (findet `app/` von selbst): `OE_DB_PASSWORD=... php tools/regenerate_reaction_images.php storage`.

## Lizenz

open enventory: GNU Affero General Public License v3 (siehe `COPYING`). „open enventory“ ist eine eingetragene Marke von Felix Rudolphi und Lukas Gooßen. VectorMol 2: Apache License 2.0.

Der Windows-Installer enthält außerdem unverändert: Apache HTTP Server (Apache License 2.0, Build von Apache Lounge), PHP (PHP License 3.01), MariaDB (GPL v2, Quelltext unter [mariadb.org](https://mariadb.org/download/)), PEAR-Basisklassen (BSD), das CA-Zertifikatsbündel von curl/Mozilla (MPL 2.0). Die Lizenztexte liegen im Programmordner unter `licenses\`.
