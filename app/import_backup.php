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
Settings > "Datensicherung einspielen" (root only): take over the database of an old installation.
1. upload the file (export of tools/migrate/oe-export.sh / oe-export.ps1, a mysqldump or a phpMyAdmin export)
2. overview: databases in the file, version, users with password, existing databases of the same name
3. import with live progress and repair (lib_import_backup.php); a database that is replaced is dumped first
   and offered for download
Large files: install-linux.sh import FILE (Linux) or the Start menu entry "open enventory Daten übernehmen" (Windows).
*/
require_once "lib_global_funcs.php";
require_once "lib_global_settings.php";
require_once "lib_import_backup.php";
require_once "lib_substructure_parallel.php"; // oePhpCli()
pageHeader();

if ($db_user!=ROOT) {
	displayFatalError("permission_denied");
}

function ib_t($de,$en) {
	global $lang;
	return ($lang=="de")?$de:$en;
}
function ib_h($s) {
	return htmlspecialchars((string)$s,ENT_QUOTES,"UTF-8");
}
function ib_client() { // command line client of the database server of this installation
	if (PHP_OS_FAMILY==="Windows") {
		$c=dirname(ini_get("extension_dir"),2)."/mariadb/bin/mariadb.exe"; // portable layout: <app>\php\ext, <app>\mariadb\bin
		return is_file($c)?$c:"mariadb.exe";
	}
	foreach (array("/usr/bin/mariadb","/usr/bin/mysql","/usr/local/bin/mariadb","/usr/local/bin/mysql") as $c) {
		if (is_executable($c)) { return $c; }
	}
	return "mariadb";
}
// address under which this open enventory answers from the server itself: the browser's port (portable Windows
// version) or port 80 (inside the Docker container, also behind a reverse proxy); the page must be open enventory's
function ib_web() {
	$ports=array_unique(array(intval($_SERVER["SERVER_PORT"]??80),80));
	foreach ($ports as $p) {
		$url="http://127.0.0.1:".$p.oeSelfPath();
		$body=@file_get_contents($url."index.php",false,stream_context_create(array("http" => array("timeout" => 5, "ignore_errors" => true))));
		if ($body!==false && stripos($body,"enventory")!==false) {
			return $url;
		}
	}
	return "http://127.0.0.1:".intval($_SERVER["SERVER_PORT"]??80).oeSelfPath();
}
function ib_conn() {
	global $db_pw;
	$port=intval(ini_get("mysqli.default_port"));
	return array(
		"host" => (PHP_OS_FAMILY==="Windows")?"127.0.0.1":db_server,
		"port" => (PHP_OS_FAMILY==="Windows" && $port)?$port:"",
		"user" => ROOT,
		"password" => $db_pw,
	);
}
$workDir=sys_get_temp_dir()."/oe-import";
if (!is_dir($workDir)) { @mkdir($workDir,0700,true); }

// download of the safety dump of a replaced database
if (!empty($_GET["download"]) && preg_match('/^oe-replaced-[A-Za-z0-9_]+-\d+\.sql\.gz$/',$_GET["download"]) && is_file($workDir."/".$_GET["download"])) {
	while (ob_get_level()) { ob_end_clean(); }
	header("Content-Type: application/gzip");
	header("Content-Disposition: attachment; filename=\"".$_GET["download"]."\"");
	readfile($workDir."/".$_GET["download"]);
	exit();
}

$self="import_backup.php?".getSelfRef(array("~script~"));
echo "<title>".ib_h(s("import_backup"))."</title>".stylesheet.
"<style>
.ib-box { max-width: 880px; margin: 12px 16px; line-height: 1.5; }
.ib-box table { border-collapse: collapse; margin: 8px 0; }
.ib-box td, .ib-box th { padding: 4px 10px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }
.ib-box pre { white-space: pre-wrap; background: rgba(127,127,127,.08); padding: 10px; border-radius: 6px; max-height: 420px; overflow: auto; }
.ib-warn { color: #a40; }
.ib-ok { color: #070; }
</style></head><body><div class=\"ib-box\">".oeSetupBackLink()."<h2>".ib_h(s("import_backup"))."</h2>";
$setupWasOpen=($db_user==ROOT && getGVar("setup_open")); // an import replaces the database, and with it this note

$step=$_POST["step"]??"";

// ---------------------------------------------------------------- step 3: import
// the uploaded file travels as a token in the form (open enventory closes the PHP session early); only names
// of the form upload-<16 hex>.sql(.gz) in the work folder are accepted
$token=$_POST["token"]??"";
$tokenFile=(preg_match('/^upload-[0-9a-f]{16}\.sql(\.gz)?$/',$token) && is_file($workDir."/".$token))?$workDir."/".$token:"";
if ($step=="import" && $tokenFile!=="") {
	$file=$tokenFile;
	$selected=array_values(array_filter((array)($_POST["dbs"]??array()),"is_string"));
	$replace=!empty($_POST["replace"]);
	$target=trim($_POST["target"]??"");
	$conn=ib_conn();
	session_write_close(); // the repair logs in as root through its own session
	set_time_limit(0);
	ignore_user_abort(true);
	echo "<pre id=\"ib-log\">";
	$log=function($text) {
		echo ib_h($text)."\n";
		if (ob_get_level()) { @ob_flush(); }
		flush();
	};
	try {
		// safety copy of databases that are replaced
		$saved=array();
		if ($replace) {
			$dbObj=@mysqli_connect($conn["host"],$conn["user"],$conn["password"],"",intval($conn["port"])?:null);
			foreach ($selected as $name) {
				$tname=($name==="")?$target:$name;
				$res=$dbObj?mysqli_query($dbObj,"SHOW DATABASES LIKE '".mysqli_real_escape_string($dbObj,$tname)."'"):false;
				if ($res && mysqli_num_rows($res) && oeImportValidDbName($tname)) {
					$log(ib_t("Sicherung der bisherigen Datenbank ".$tname." ...","Backup of the current database ".$tname." ..."));
					$dumpName="oe-replaced-".$tname."-".time().".sql.gz";
					$cnf=oeImportClientCnf($conn);
					$dump=preg_replace('/(mariadb|mysql)(\.exe)?$/','$1-dump$2',ib_client());
					if (!is_file($dump) && PHP_OS_FAMILY!=="Windows") { $dump=is_executable("/usr/bin/mariadb-dump")?"/usr/bin/mariadb-dump":"mysqldump"; }
					$p=proc_open(array($dump,"--defaults-extra-file=".$cnf,"--single-transaction","--routines","--events","--databases",$tname),
						array(1 => array("pipe","w"),2 => array("file",$workDir."/dump-error.log","a")),$pipes);
					$gz=gzopen($workDir."/".$dumpName,"wb6");
					while (is_resource($p) && !feof($pipes[1])) { gzwrite($gz,fread($pipes[1],1<<20)); }
					gzclose($gz);
					if (is_resource($p)) { fclose($pipes[1]); $code=proc_close($p); } else { $code=1; }
					@unlink($cnf);
					if ($code!=0) {
						throw new Exception(ib_t("Die Sicherung von ".$tname." ist fehlgeschlagen, deshalb wird nichts ersetzt.","The backup of ".$tname." failed, so nothing is replaced."));
					}
					$saved[$tname]=$dumpName;
				}
			}
		}
		$report=oeImportRun($file,array(
			"conn" => $conn,
			"client" => ib_client(),
			"web" => ib_web(),
			"databases" => $selected,
			"target" => $target,
			"replace" => $replace,
			"regenerate" => dirname(__DIR__)."/tools/regenerate_reaction_images.php",
			"app_dir" => __DIR__,
			"php" => oePhpCli(),
		),$log);
		echo "</pre><h3 class=\"ib-ok\">".ib_t("Fertig","Done")."</h3><pre>".ib_h(oeImportReportText($report))."</pre>";
		foreach ($saved as $tname => $dumpName) {
			echo "<p>".ib_t("Die bisherige Datenbank ".$tname." ist gesichert: ","The previous database ".$tname." is saved: ").
				"<a href=\"".ib_h($self."&download=".urlencode($dumpName))."\">".ib_h($dumpName)."</a></p>";
		}
		if ($setupWasOpen && switchDB($db_name,$db)) {
			setGVar("setup_open",1);
			echo oeSetupBackLink().(in_array($db_name,$selected) || $target===$db_name?
				"<p>".ib_t("Die Benutzer der alten Installation sind übernommen. Zurück zur Einrichtung, dort mit einem dieser Konten abschließen.",
				"The users of the old installation are taken over. Back to the setup, finish it there with one of these accounts.")."</p>":"");
		}
		else echo "<p>".ib_t("Melden Sie sich jetzt neu an (oben rechts abmelden), um mit der übernommenen Datenbank zu arbeiten.",
			"Log in again (log out at the top right) to work with the imported database.")."</p>";
		@unlink($file);
	} catch (Exception $e) {
		$msg=$e->getMessage();
		if (strpos($msg,"EXISTS:")===0) {
			$msg=ib_t("Die Datenbank ".substr($msg,7)." gibt es hier schon. Zurück und \"ersetzen\" wählen.","The database ".substr($msg,7)." exists here. Go back and choose \"replace\".");
		}
		echo "</pre><h3 class=\"ib-warn\">".ib_t("Nicht eingespielt","Not imported")."</h3><p>".ib_h($msg)."</p><p><a href=\"".ib_h($self)."\">".ib_t("Zurück","Back")."</a></p>";
	}
	echo "</div></body></html>";
	completeDoc();
	exit();
}

// ---------------------------------------------------------------- step 2: overview after the upload
if ($step=="upload") {
	$up=$_FILES["backup"]??null;
	if (!$up || $up["error"]!==UPLOAD_ERR_OK) {
		$err=$up["error"]??UPLOAD_ERR_NO_FILE;
		echo "<p class=\"ib-warn\">".(in_array($err,array(UPLOAD_ERR_INI_SIZE,UPLOAD_ERR_FORM_SIZE))
			?ib_t("Die Datei ist zu groß zum Hochladen (höchstens ".ini_get("upload_max_filesize")."). Große Dateien: auf dem Server <code>sudo sh install-linux.sh import DATEI</code>, unter Windows das Startmenü \"open enventory Daten übernehmen\".",
				"The file is too large to upload (at most ".ini_get("upload_max_filesize")."). Large files: on the server <code>sudo sh install-linux.sh import FILE</code>, on Windows the Start menu entry \"open enventory Daten übernehmen\".")
			:ib_t("Keine Datei hochgeladen.","No file uploaded."))."</p><p><a href=\"".ib_h($self)."\">".ib_t("Zurück","Back")."</a></p>";
	}
	else {
		// uploads older than a day (abandoned imports) are removed
		foreach (glob($workDir."/upload-*") as $old) { if (filemtime($old)<time()-86400) { @unlink($old); } }
		$token="upload-".bin2hex(random_bytes(8)).".sql".(preg_match('/\.gz$/i',$up["name"])?".gz":"");
		$stored=$workDir."/".$token;
		move_uploaded_file($up["tmp_name"],$stored);
		try {
			$info=oeImportAnalyse($stored);
			$existing=array();
			if ($res=mysqli_query($db,"SHOW DATABASES")) {
				while ($row=mysqli_fetch_row($res)) { $existing[]=$row[0]; }
			}
			$oe=array_filter($info["databases"],function ($d) { return $d["oe"]; });
			if (!count($oe)) {
				echo "<p class=\"ib-warn\">".ib_t("In der Datei ist keine open-enventory-Datenbank.","There is no open enventory database in the file.")."</p><p><a href=\"".ib_h($self)."\">".ib_t("Zurück","Back")."</a></p>";
			}
			else {
				echo "<p>".ib_h($up["name"])." · ".($info["format"]=="oe-export"?ib_t("Export eines alten open enventory","export of an old open enventory").($info["created"]?" (".ib_h($info["created"]).")":""):ib_t("Datenbank-Dump","database dump"))."</p>".
					"<form method=\"post\" action=\"".ib_h($self)."\"><input type=\"hidden\" name=\"step\" value=\"import\"><input type=\"hidden\" name=\"token\" value=\"".ib_h($token)."\">".
					"<table><tr><th></th><th>".ib_t("Datenbank","Database")."</th><th>Version</th><th>".ib_t("Tabellen","Tables")."</th><th></th></tr>";
				$anyExisting=false;
				foreach ($oe as $name => $d) {
					$exists=($name!=="" && in_array($name,$existing));
					$anyExisting=$anyExisting||$exists;
					echo "<tr><td><input type=\"checkbox\" name=\"dbs[]\" value=\"".ib_h($name)."\" checked></td><td>".
						($name===""?ib_t("ohne Namen, hier als: ","without name, here as: ")."<input name=\"target\" value=\"storage\" size=\"16\">":ib_h($name))."</td><td>".
						ib_h($d["version"]?:"?")."</td><td>".intval($d["tables"])."</td><td>".($exists?"<span class=\"ib-warn\">".ib_t("gibt es hier schon","exists here")."</span>":"")."</td></tr>";
				}
				echo "</table>";
				$users=array_map(function ($u) { return $u["user"]; },$info["users"]);
				echo "<p>".(count($users)
					?ib_t("Passwörter enthalten für: ","Passwords included for: ").ib_h(implode(", ",$users)).ib_t(" (diese Benutzer behalten ihr Passwort).",(" (these users keep their password)."))
					:ib_t("Die Datei enthält keine Passwörter: Benutzer bekommen neue Passwörter, die am Ende angezeigt werden.","The file contains no passwords: users get new ones, shown at the end."))."</p>";
				if ($anyExisting) {
					echo "<p><label><input type=\"checkbox\" name=\"replace\" value=\"1\"> ".ib_t("Vorhandene Datenbanken gleichen Namens ersetzen (sie werden vorher gesichert und zum Herunterladen angeboten)",
						"Replace existing databases of the same name (they are backed up first and offered for download)")."</label></p>";
				}
				echo "<p>".ib_t("Danach wird jede Datenbank an die aktuelle Version angepasst, die Benutzer werden mit ihren Rechten angelegt, SMILES und Fingerprints neu berechnet und die Strukturbilder neu gezeichnet. Das alte System bleibt unverändert.",
					"Then each database is adapted to the current version, the users are created with their permissions, SMILES and fingerprints are recalculated and the structure images redrawn. The old system stays unchanged.")."</p>".
					"<p><input type=\"submit\" value=\"".ib_t("Einspielen","Import")."\"> <a href=\"".ib_h($self)."\">".ib_t("Abbrechen","Cancel")."</a></p></form>";
			}
		} catch (Exception $e) {
			echo "<p class=\"ib-warn\">".ib_h($e->getMessage())."</p>";
		}
	}
	echo "</div></body></html>";
	completeDoc();
	exit();
}

// ---------------------------------------------------------------- step 1: upload
echo "<p>".ib_t("Übernimmt die Datenbank einer alten open-enventory-Installation (z. B. XAMPP mit PHP 7) in diese. Das alte System wird nur gelesen.",
	"Takes over the database of an old open enventory installation (e.g. XAMPP with PHP 7). The old system is only read.")."</p>
<ol>
<li>".ib_t("Auf dem alten System exportieren: Linux <code>sh oe-export.sh</code>, Windows/XAMPP <code>oe-export.cmd</code> (beide im Programmordner unter <code>tools/migrate</code>). Die Datei enthält die Datenbanken und die Passwörter der Benutzer. Ein mysqldump oder ein phpMyAdmin-Export geht auch; ohne die Systemdatenbank <code>mysql</code> bekommen die Benutzer dann neue Passwörter.",
	"Export on the old system: Linux <code>sh oe-export.sh</code>, Windows/XAMPP <code>oe-export.cmd</code> (both in the program folder under <code>tools/migrate</code>). The file holds the databases and the users' passwords. A mysqldump or phpMyAdmin export works as well; without the system database <code>mysql</code> the users get new passwords.")."</li>
<li>".ib_t("Hier hochladen (höchstens ".ini_get("upload_max_filesize")."; größere Dateien: auf dem Server <code>install-linux.sh import DATEI</code> bzw. Startmenü \"open enventory Daten übernehmen\").",
	"Upload it here (at most ".ini_get("upload_max_filesize")."; larger files: on the server <code>install-linux.sh import FILE</code> or the Start menu entry \"open enventory Daten übernehmen\").")."</li>
</ol>
<form method=\"post\" enctype=\"multipart/form-data\" action=\"".ib_h($self)."\"><input type=\"hidden\" name=\"step\" value=\"upload\">
<p><input type=\"file\" name=\"backup\" accept=\".sql,.gz,.sql.gz\"> <input type=\"submit\" value=\"".ib_t("Hochladen und prüfen","Upload and check")."\"></p></form>
<p>".ib_t("Tabellen mit Gebinden (CSV, tab-getrennt): ","Tables of containers (CSV, tab-separated): ")."<a href=\"import.php?".ib_h(getSelfRef(array("~script~")))."\">".s("import_tab_sep")."</a></p>
</div></body></html>";
completeDoc();
?>
