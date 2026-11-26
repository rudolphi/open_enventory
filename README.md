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

1. Docker Engine mit Compose-Plugin installieren ([Anleitung für Ubuntu](https://docs.docker.com/engine/install/ubuntu/)).
2. Holen und einrichten:
   ```sh
   git clone https://gitlab.ruhr-uni-bochum.de/goossl6y/open-enventory.git /srv/open-enventory
   cd /srv/open-enventory
   echo "OE_ROOT_PASSWORD=$(openssl rand -base64 24)" > .env
   chmod 600 .env
   docker compose up -d --build
   ```
   Der Container lauscht weiterhin nur auf `127.0.0.1:8080` (einstellbar mit `OE_PORT=...` in `.env`). Den Port **nicht** direkt ins Netz freigeben: Anmeldungen würden unverschlüsselt übertragen.
3. Webserver mit HTTPS davor, z. B. nginx mit dem Zertifikat des Servers:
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
4. Im Browser `https://<server>/` öffnen, als `root` anmelden (Passwort aus `.env`), Benutzer und Laborjournale anlegen.

**Backup:** `tools/backup.sh` sichert alle Datenbanken (samt der Benutzerkonten) nach `backups/open-enventory-<Datum>.sql.gz`, z. B. nachts per crontab: `15 2 * * * cd /srv/open-enventory && tools/backup.sh`. Den Ordner `backups/` zusätzlich auf einen anderen Rechner sichern. Zurückspielen: `gunzip -c backups/<Datei> | docker compose exec -T open-enventory mariadb -u root`.

**Update:** `git pull` – Änderungen am Programm gelten sofort (der Programmordner ist in den Container eingehängt). Nur wenn sich `docker/` geändert hat: `docker compose up -d --build`.

**Bestehende Datenbank übernehmen:** Dump einspielen wie beim Zurückspielen, danach die gespeicherten Strukturbilder mit dem neuen Zeichner erzeugen (siehe unten) und unter *Einstellungen → Globale Einstellungen* VectorMol 2 als Zeichenprogramm wählen.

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
| `tools/backup.sh` | Datenbank-Backup (alle Datenbanken, datiert, komprimiert) |

Strukturbilder neu zeichnen (`tools/` ist in den Container eingehängt):

```
docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php storage
```

Ohne Docker: `OE_APP_DIR=/pfad/zu/open_enventory OE_DB_PASSWORD=... php tools/regenerate_reaction_images.php storage`.

## Lizenz

open enventory: GNU Affero General Public License v3 (siehe `open_enventory_2026-10-29/COPYING`). „open enventory“ ist eine eingetragene Marke von Felix Rudolphi und Lukas Gooßen. Lucide-Symbole: ISC. Schriften Instrument Sans und IBM Plex Mono: SIL Open Font License. VectorMol 2: Apache License 2.0.
