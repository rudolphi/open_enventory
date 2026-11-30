<?php
/*
Copyright 2006-2026 Felix Rudolphi and Lukas Goossen
open enventory is distributed under the terms of the GNU Affero General Public License, see COPYING for details. You can also find the license under http://www.gnu.org/licenses/agpl.txt

open enventory is a registered trademark of Felix Rudolphi and Lukas Goossen. Usage of the name "open enventory" or the logo requires prior written permission of the trademark holders.

This file is part of open enventory.

open enventory is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

open enventory is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with open enventory.  If not, see <http://www.gnu.org/licenses/>.
*/

/*
First use: the administrator (root) chooses the password; it is not generated and not stored anywhere.
The container (docker/entrypoint.sh) or the Windows start (oe.ps1) prepare, as long as root has no password:
  <setup dir>/secret  password of the single-use database account oe_setup (may only change accounts)
  <setup dir>/code    optional: a setup code that must be entered as well (not created at the moment: whoever
                      opens the page first chooses the password, as with WordPress or Nextcloud)
This page sets root's password with that account, then deletes the account and the files.
Setup dir: OE_SETUP_DIR or /run/oe-setup.
*/
$setupDir=getenv("OE_SETUP_DIR")?:"/run/oe-setup";
$secretFile=$setupDir."/secret";
$codeFile=$setupDir."/code";
$failFile=$setupDir."/failures";

$de=(stripos($_SERVER["HTTP_ACCEPT_LANGUAGE"]??"","de")===0);
function su_t($de_text,$en_text) { global $de; return $de?$de_text:$en_text; }
function su_h($s) { return htmlspecialchars((string)$s,ENT_QUOTES,"UTF-8"); }

if (!is_file($secretFile)) { // nothing to set up (done, or an older installation): to the login
	header("Location: index.php");
	exit();
}

$message="";
$done=false;
$failures=is_file($failFile)?intval(file_get_contents($failFile)):0;
$needCode=is_file($codeFile);

if ($_SERVER["REQUEST_METHOD"]=="POST") {
	$pw=(string)($_POST["password"]??"");
	$pw2=(string)($_POST["password2"]??"");
	if ($failures>=10) {
		$message=su_t("Zu viele falsche Einrichtungscodes. Bitte den Container neu starten (docker compose restart), dann gibt es einen neuen Code.",
			"Too many wrong setup codes. Please restart the container (docker compose restart) to get a new code.");
	}
	elseif ($needCode && !hash_equals(trim(file_get_contents($codeFile)),strtoupper(trim((string)($_POST["code"]??""))))) {
		file_put_contents($failFile,(string)($failures+1));
		$failures++;
		$message=su_t("Der Einrichtungscode stimmt nicht.","The setup code is not correct.");
	}
	elseif (strlen($pw)<8) {
		$message=su_t("Das Passwort muss mindestens 8 Zeichen haben.","The password needs at least 8 characters.");
	}
	elseif ($pw!==$pw2) {
		$message=su_t("Die beiden Passwörter stimmen nicht überein.","The two passwords do not match.");
	}
	else {
		mysqli_report(MYSQLI_REPORT_OFF);
		$host=getenv("OE_SETUP_DB_HOST")?:"localhost";
		$port=intval(getenv("OE_SETUP_DB_PORT")?:ini_get("mysqli.default_port"));
		$db=@mysqli_connect($host,"oe_setup",trim(file_get_contents($secretFile)),"",$port?:null);
		if (!$db) {
			$message=su_t("Keine Verbindung zur Datenbank: ","No connection to the database: ").mysqli_connect_error();
		}
		else {
			$quoted="'".mysqli_real_escape_string($db,$pw)."'";
			// root keeps its login without password for maintenance: Linux/Docker the socket inside the container,
			// the portable Windows version the Windows identity of its user (gssapi, OE_SETUP_GSSAPI from oe.ps1)
			$gss=(string)getenv("OE_SETUP_GSSAPI");
			if (PHP_OS_FAMILY==="Windows") {
				$sql="ALTER USER root@localhost IDENTIFIED VIA mysql_native_password USING PASSWORD(".$quoted.")".
					(preg_match('/^SID:S-[0-9-]+$/',$gss)?" OR gssapi AS '".$gss."'":"");
			}
			else {
				$sql="ALTER USER root@localhost IDENTIFIED VIA mysql_native_password USING PASSWORD(".$quoted.") OR unix_socket";
			}
			if (!mysqli_query($db,$sql)) {
				$message=su_t("Das Passwort ließ sich nicht setzen: ","The password could not be set: ").mysqli_error($db);
			}
			else {
				foreach (array("127.0.0.1","::1") as $h) { // Windows: root also from the loopback addresses
					@mysqli_query($db,"ALTER USER IF EXISTS root@'".$h."' IDENTIFIED BY ".$quoted);
				}
				@mysqli_query($db,"DROP USER oe_setup@localhost");
				mysqli_close($db);
				foreach (array($secretFile,$codeFile,$failFile) as $f) { @unlink($f); }
				@rmdir($setupDir);
				$done=true;
			}
		}
	}
}

header("Cache-Control: no-store"); // the page after setting the password carries it for the login
echo "<!DOCTYPE html><html lang=\"".($de?"de":"en")."\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">
<title>open enventory - ".su_h(su_t("Einrichtung","Setup"))."</title>
<style>
:root { --ink:#0f172a; --muted:#475569; --line:#cbd5e1; --accent:#1e3a8a; --bg:#f8fafc; --card:#fff; --warn:#b42318; }
@media (prefers-color-scheme: dark) { :root { --ink:#e2e8f0; --muted:#94a3b8; --line:#334155; --accent:#93c5fd; --bg:#0b1220; --card:#111a2e; --warn:#fca5a5; } }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif; }
main { max-width:460px; margin:8vh auto; padding:0 16px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:22px 24px; }
h1 { font-size:20px; margin:0 0 6px; } p { color:var(--muted); margin:6px 0 14px; }
label { display:block; font-weight:600; margin:12px 0 4px; }
input { width:100%; box-sizing:border-box; padding:9px 10px; border:1px solid var(--line); border-radius:8px; background:transparent; color:var(--ink); font-size:15px; }
button, .button { margin-top:18px; padding:10px 16px; border:0; border-radius:8px; background:var(--accent); color:var(--card); font-weight:600; font-size:15px; cursor:pointer; text-decoration:none; display:inline-block; }
.msg { color:var(--warn); font-weight:600; }
code { font-size:13px; }
</style></head><body><main><div class=\"card\">";

if ($done) {
	// "Next" logs in as root right away (database storage): nobody has to know or type the name root
	echo "<h1>".su_t("Passwort festgelegt","Password set")."</h1>
<p>".su_t("Der Verwalter von open enventory heißt <b>root</b>; dieser Name ist fest. Mit <b>Weiter</b> werden Sie als root angemeldet. open enventory legt dabei die Datenbank an und zeigt dann die nächsten Schritte: Ihr eigenes Benutzerkonto anlegen oder die Daten einer alten Installation übernehmen.",
	"The administrator of open enventory is called <b>root</b>; this name is fixed. <b>Next</b> logs you in as root. open enventory then creates the database and shows the next steps: create your own user account, or take over the data of an old installation.")."</p>
<p>".su_t("Das root-Passwort ist nirgends gespeichert. Bitte gut aufbewahren: ohne root lassen sich keine Benutzer anlegen. Später meldet man sich als root mit dem Benutzernamen <b>root</b> und diesem Passwort an.",
	"The root password is not stored anywhere. Please keep it safe: without root no users can be created. Later, root logs in with the user name <b>root</b> and this password.")."</p>
<form method=\"post\" action=\"index.php\">
<input type=\"hidden\" name=\"desired_action\" value=\"login\">
<input type=\"hidden\" name=\"loginTarget\" value=\"inventory\">
<input type=\"hidden\" name=\"db_name\" value=\"storage\">
<input type=\"hidden\" name=\"user\" value=\"root\">
<input type=\"hidden\" name=\"password\" value=\"".su_h($pw)."\">
<button type=\"submit\" autofocus>".su_t("Weiter","Next")."</button></form>";
}
else {
	echo "<h1>".su_t("open enventory einrichten","Set up open enventory")."</h1>
<p>".su_t("open enventory hat einen Verwalter mit dem festen Namen <b>root</b>: er legt Benutzer an, übernimmt Daten und ändert Einstellungen. Legen Sie hier sein Passwort fest; es wird nirgends gespeichert. Gleich danach legen Sie Ihr eigenes Benutzerkonto für die tägliche Arbeit an.",
	"open enventory has an administrator with the fixed name <b>root</b>: it creates users, takes over data and changes settings. Choose its password here; it is not stored anywhere. Right after that you create your own user account for everyday work.")."</p>".
($message!==""?"<p class=\"msg\">".su_h($message)."</p>":"").
"<form method=\"post\" action=\"setup.php\" autocomplete=\"off\">".
($needCode?"<label for=\"code\">".su_t("Einrichtungscode","Setup code")."</label><input id=\"code\" name=\"code\" required autocomplete=\"off\" spellcheck=\"false\">
<p><small>".su_t("Steht am Ende der Installation; sonst auf dem Server: <code>docker compose logs open-enventory</code>","Shown at the end of the installation; otherwise on the server: <code>docker compose logs open-enventory</code>")."</small></p>":"").
"<label for=\"password\">".su_t("Passwort für root","Password for root")."</label><input id=\"password\" name=\"password\" type=\"password\" minlength=\"8\" required autocomplete=\"new-password\">
<label for=\"password2\">".su_t("Passwort wiederholen","Repeat the password")."</label><input id=\"password2\" name=\"password2\" type=\"password\" minlength=\"8\" required autocomplete=\"new-password\">
<button type=\"submit\">".su_t("Passwort festlegen","Set password")."</button></form>";
}
echo "</div></main></body></html>";
