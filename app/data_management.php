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
Settings > Datenmanagement (root only): import, export, sample database, removing datasets.
Removing: the search on the left finds the datasets (project, lab journal, person, period, ...); the list's button
"Aus open enventory entfernen" (list.php, root only) opens the preview here with the hits of that search.
Before anything is deleted: preview, typing LÖSCHEN/DELETE, a safety copy of the database to download.
*/
require_once "lib_global_funcs.php";
require_once "lib_global_settings.php";
require_once "lib_server_cache.php";
require_once "lib_substructure_parallel.php"; // oePhpCli()
require_once "lib_data_management.php";
pageHeader();

if ($db_user!=ROOT) {
	displayFatalError("permission_denied");
}

$t=function ($de,$en) { global $lang; return ($lang=="de")?$de:$en; };
function dm_h($s) { return htmlspecialchars((string)$s,ENT_QUOTES,"UTF-8"); }
$self="data_management.php?".getSelfRef(array("~script~","desired_action","cached_query","table","ids"));
$workDir=oeDmWorkDir();
$action=$_REQUEST["desired_action"]??"";

// ---------------------------------------------------------------- downloads (export, safety copies)
if ($action=="export") {
	$dbName=$_REQUEST["export_db"]??$db_name;
	if (!in_array($dbName,oeDmDatabases($db))) {
		displayFatalError("permission_denied");
	}
	while (ob_get_level()) { ob_end_clean(); }
	session_write_close();
	set_time_limit(0);
	header("Content-Type: application/gzip");
	header("Content-Disposition: attachment; filename=\"open-enventory-export-".$dbName."-".date("Y-m-d_His").".sql.gz\"");
	$out=fopen("php://output","wb");
	try { oeDmExport($db,$dbName,$out); } catch (Exception $e) { error_log("open enventory export: ".$e->getMessage()); }
	fclose($out);
	exit();
}
if ($action=="download" && preg_match('/^oe-(before-delete|replaced)-[A-Za-z0-9_]+-[0-9_-]+\.sql\.gz$/',$_REQUEST["file"]??"") && is_file($workDir."/".$_REQUEST["file"])) {
	while (ob_get_level()) { ob_end_clean(); }
	header("Content-Type: application/gzip");
	header("Content-Disposition: attachment; filename=\"".$_REQUEST["file"]."\"");
	readfile($workDir."/".$_REQUEST["file"]);
	exit();
}

echo "<title>".dm_h(s("data_management"))."</title>".stylesheet.
"<style>
.dm { max-width: 980px; margin: 12px 16px; line-height: 1.5; }
.dm-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.dm-card { border: 1px solid rgba(127,127,127,.3); border-radius: 10px; padding: 12px 16px; }
.dm-card h3 { margin: 0 0 6px; font-size: 16px; }
.dm-card p { margin: 6px 0; }
.dm table { border-collapse: collapse; margin: 8px 0; }
.dm td, .dm th { padding: 3px 10px; border-bottom: 1px solid rgba(127,127,127,.25); text-align: left; vertical-align: top; }
.dm pre { white-space: pre-wrap; background: rgba(127,127,127,.08); padding: 10px; border-radius: 6px; max-height: 420px; overflow: auto; }
.dm-warn { color: #b40; }
.dm-ok { color: #070; }
</style></head><body><div class=\"dm\"><h2>".dm_h(s("data_management"))."</h2>";

$log=function ($text) {
	echo dm_h($text)."\n";
	if (ob_get_level()) { @ob_flush(); }
	flush();
};
$back="<p><a href=\"".dm_h($self)."\">".$t("Zurück zum Datenmanagement","Back to data management")."</a></p>";

// table and ids of the datasets to remove: from the search (cached_query) or given directly (project/person select)
function dm_target($dbObj) {
	$table=$_REQUEST["table"]??"";
	$ids=array();
	if (!empty($_REQUEST["cached_query"])) {
		$cache=readCache($_REQUEST["cached_query"]);
		$table=$cache["table"]??$table;
		$ids=$cache["results"]["db"][-1]??array(); // only datasets of this database
	}
	elseif (!empty($_REQUEST["ids"])) {
		$ids=array_map("intval",explode(",",$_REQUEST["ids"]));
	}
	$baseTable=getBaseTable($table);
	return array($baseTable,array_values(array_filter(array_map("intval",$ids),function ($id) { return $id>0 || $id===0; })));
}

switch ($action) {
// ---------------------------------------------------------------- the own user account (besides root)
case "own_account":
	$acc=array("first" => trim($_POST["first_name"]??""), "last" => trim($_POST["last_name"]??""), "user" => trim($_POST["username"]??""), "code" => trim($_POST["lj_code"]??""));
	if ($acc["last"]==="" || $acc["user"]==="") {
		$result=array(FAILURE,$t("Bitte Nachnamen und Benutzernamen angeben.","Please give the last name and the user name."));
	}
	else {
		$result=oeDmCreateAccount($db,$acc["first"],$acc["last"],$acc["user"],$_POST["new_password"]??"",$_POST["new_password_repeat"]??"",$acc["code"]);
	}
	if ($result[0]==SUCCESS) {
		echo "<div class=\"dm-card\"><h3 class=\"dm-ok\">".$t("Ihr Benutzerkonto ist angelegt","Your user account is ready")."</h3><p>".
			$t("Benutzername <b>".dm_h($acc["user"])."</b>".($acc["code"]!==""?", Laborjournal <b>".dm_h(strtoupper($acc["code"]))."</b>":"").". Melden Sie sich für die tägliche Arbeit damit an; root brauchen Sie nur noch für die Verwaltung (Benutzer, Daten, Einstellungen).",
				"User name <b>".dm_h($acc["user"])."</b>".($acc["code"]!==""?", lab journal <b>".dm_h(strtoupper($acc["code"]))."</b>":"").". Log in with it for everyday work; root is only needed for administration (users, data, settings).")."</p>
<form method=\"post\" action=\"index.php\">
<input type=\"hidden\" name=\"desired_action\" value=\"login\"><input type=\"hidden\" name=\"loginTarget\" value=\"inventory\">
<input type=\"hidden\" name=\"db_name\" value=\"".dm_h($db_name)."\"><input type=\"hidden\" name=\"user\" value=\"".dm_h($acc["user"])."\">
<input type=\"hidden\" name=\"password\" value=\"".dm_h($_POST["new_password"]??"")."\">
<button type=\"submit\">".$t("Jetzt als ".dm_h($acc["user"])." anmelden","Log in as ".dm_h($acc["user"])." now")."</button></form>
<p><small>".$t("Oder als root hier weitermachen, z. B. Daten übernehmen oder weitere Benutzer anlegen (Einstellungen → Benutzer).","Or carry on here as root, e.g. take over data or create more users (Settings → Users).")."</small></p></div>";
		echo $back."</div></body></html>";
		completeDoc();
		exit();
	}
	$accountError=$result[1]!==""?$result[1]:$t("Das Konto ließ sich nicht anlegen.","The account could not be created.");
break;

// ---------------------------------------------------------------- sample database
case "demo_create":
	session_write_close();
	set_time_limit(0);
	echo "<pre>";
	try {
		$report=oeDmDemoCreate($log);
		echo "</pre><h3 class=\"dm-ok\">".$t("Beispieldatenbank angelegt","Sample database created")."</h3><p>".
			$t("Anmelden mit Datenbank <b>".OE_DM_DEMO_DB."</b>, Benutzer <b>beispiel</b>, Passwort <b>beispiel</b> (oder als root). Entfernen hier im Datenmanagement.",
				"Log in with database <b>".OE_DM_DEMO_DB."</b>, user <b>beispiel</b>, password <b>beispiel</b> (or as root). Remove it here in data management.")."</p>";
	} catch (Exception $e) {
		echo "</pre><p class=\"dm-warn\">".dm_h(str_replace("EXISTS:",$t("Gibt es schon: ","Exists already: "),$e->getMessage()))."</p>";
	}
	echo $back."</div></body></html>";
	completeDoc();
	exit();

case "demo_remove":
	if (($_POST["confirm"]??"")=="1" && oeDmDemoExists($db)) {
		try {
			$n=oeDmDemoRemove($db);
			echo "<p class=\"dm-ok\">".$t("Beispieldatenbank entfernt (".$n." Benutzer).","Sample database removed (".$n." users).")."</p>";
		} catch (Exception $e) {
			echo "<p class=\"dm-warn\">".dm_h($e->getMessage())."</p>";
		}
	}
	echo $back."</div></body></html>";
	completeDoc();
	exit();

// ---------------------------------------------------------------- removing datasets: preview, then delete
case "remove":
	list($table,$ids)=dm_target($db);
	if (!in_array($table,oeDmRemovableTables())) {
		echo "<p class=\"dm-warn\">".$t("Datensätze dieser Art (".dm_h($table).") lassen sich hier nicht entfernen.","Datasets of this kind (".dm_h($table).") cannot be removed here.")."</p>".$back;
	}
	elseif ($table=="person" && in_array(0,$ids)) {
		$ids=array_values(array_diff($ids,array(0))); // never root
	}
	if (in_array($table,oeDmRemovableTables())) {
		if (!count($ids)) {
			echo "<p>".$t("Keine Datensätze dieser Datenbank in der Auswahl.","No datasets of this database selected.")."</p>".$back;
		}
		else {
			$word=$t("LÖSCHEN","DELETE");
			echo "<h3 class=\"dm-warn\">".$t("Aus open enventory entfernen","Remove from open enventory")."</h3><table>";
			foreach (oeDmPreview($db,$table,$ids,$t) as $line) {
				echo "<tr><td style=\"text-align:right\"><b>".intval($line[0])."</b></td><td>".dm_h($line[1])."</td></tr>";
			}
			echo "</table>";
			$labels=oeDmLabels($db,$table,$ids,15);
			if (count($labels)) {
				echo "<p>".implode("<br>",array_map("dm_h",$labels)).(count($ids)>15?"<br>… ".$t("und ".(count($ids)-15)." weitere","and ".(count($ids)-15)." more"):"")."</p>";
			}
			echo "<form method=\"post\" action=\"".dm_h($self)."\"><input type=\"hidden\" name=\"desired_action\" value=\"remove_do\">".
				"<input type=\"hidden\" name=\"table\" value=\"".dm_h($table)."\"><input type=\"hidden\" name=\"ids\" value=\"".dm_h(implode(",",$ids))."\">".
				"<p>".$t("Vorher wird die ganze Datenbank gesichert; die Sicherung lässt sich danach herunterladen und über „Datensicherung einspielen“ zurückholen.",
					"The whole database is backed up first; the backup can then be downloaded and restored with \"Import backup\".")."</p>".
				"<p>".$t("Zum Bestätigen <b>".$word."</b> eintippen: ","Type <b>".$word."</b> to confirm: ")."<input name=\"confirm_word\" size=\"12\" autocomplete=\"off\"> ".
				"<input type=\"submit\" value=\"".$t("Endgültig entfernen","Remove for good")."\"></p></form>".$back;
		}
	}
	echo "</div></body></html>";
	completeDoc();
	exit();

case "remove_do":
	$table=getBaseTable($_POST["table"]??"");
	$ids=array_map("intval",explode(",",$_POST["ids"]??""));
	if ($table=="person") { $ids=array_values(array_diff($ids,array(0))); }
	if (!in_array($table,oeDmRemovableTables()) || !count($ids)) {
		echo "<p class=\"dm-warn\">".$t("Nichts zu entfernen.","Nothing to remove.")."</p>".$back;
	}
	elseif (mb_strtoupper(trim($_POST["confirm_word"]??""))!==$t("LÖSCHEN","DELETE")) {
		echo "<p class=\"dm-warn\">".$t("Nicht bestätigt, es wurde nichts gelöscht.","Not confirmed, nothing was deleted.")."</p>".$back;
	}
	else {
		session_write_close();
		set_time_limit(0);
		echo "<pre>";
		try {
			$log($t("Sicherung der Datenbank ".$db_name." ...","Backup of the database ".$db_name." ..."));
			$copy=oeDmSafetyCopy($db,$db_name,"oe-before-delete");
			$log($t("Entfernen ...","Removing ..."));
			$n=oeDmRemove($db,$table,$ids);
			echo "</pre><h3 class=\"dm-ok\">".$t($n." Datensätze entfernt.",$n." datasets removed.")."</h3>".
				"<p>".$t("Sicherung von vorher: ","Backup from before: ")."<a href=\"".dm_h($self."&desired_action=download&file=".urlencode($copy))."\">".dm_h($copy)."</a></p>".$back;
		} catch (Exception $e) {
			echo "</pre><p class=\"dm-warn\">".$t("Abgebrochen, die Änderungen wurden zurückgenommen: ","Stopped, the changes were rolled back: ").dm_h($e->getMessage())."</p>".$back;
		}
	}
	echo "</div></body></html>";
	completeDoc();
	exit();
}

// ---------------------------------------------------------------- overview
$databases=oeDmDatabases($db);
$demo=in_array(OE_DM_DEMO_DB,$databases);
$projects=array();
if ($res=mysqli_query($db,"SELECT project_id, project_name FROM project ORDER BY project_name")) {
	while ($row=mysqli_fetch_row($res)) { $projects[]=$row; }
}
$persons=array();
if ($res=mysqli_query($db,"SELECT person_id, CONCAT(IFNULL(last_name,''),', ',IFNULL(first_name,''),' (',IFNULL(username,''),')') FROM person WHERE person_id<>0 AND username<>'root' ORDER BY last_name, first_name")) {
	while ($row=mysqli_fetch_row($res)) { $persons[]=$row; }
}
$opts=function ($rows) { $o=""; foreach ($rows as $r) { $o.="<option value=\"".intval($r[0])."\">".dm_h($r[1])."</option>"; } return $o; };
$dbOpts=""; foreach ($databases as $d) { $dbOpts.="<option".($d==$db_name?" selected":"").">".dm_h($d)."</option>"; }

// no account besides root yet: the own account first (root administers, the everyday work happens under a name)
$users=oeDmUsers($db);
if (!count($users) || isset($accountError)) {
	$v=function ($k) { return dm_h($_POST[$k]??""); };
	echo "<div class=\"dm-card\" id=\"dm-account\" style=\"margin-bottom:14px;border-width:2px\"><h3>".$t("Ihr Benutzerkonto anlegen","Create your user account")."</h3><p>".
		$t("Sie sind als <b>root</b> angemeldet, dem Verwalter. Für die tägliche Arbeit (Chemikalien, Laborjournal) legen Sie sich hier ein eigenes Konto an – auch wenn Sie open enventory allein nutzen. Kommen Ihre Daten aus einer alten Installation, übernehmen Sie sie zuerst unten unter Import: die Benutzer von dort kommen mit, dann ist dieser Schritt nicht nötig.",
			"You are logged in as <b>root</b>, the administrator. For everyday work (chemicals, lab journal) create an account of your own here – also when you use open enventory on your own. If your data come from an old installation, take them over first below under Import: its users come along, then this step is not needed.")."</p>".
		(isset($accountError)?"<p class=\"dm-warn\">".dm_h(strip_tags($accountError))."</p>":"").
		"<form method=\"post\" action=\"data_management.php?".dm_h(getSelfRef(array("~script~","desired_action")))."\">
<input type=\"hidden\" name=\"desired_action\" value=\"own_account\">
<table>
<tr><td>".$t("Vorname","First name")."</td><td><input name=\"first_name\" value=\"".$v("first_name")."\" size=\"24\" autocomplete=\"given-name\"></td></tr>
<tr><td>".$t("Nachname","Last name")."</td><td><input name=\"last_name\" value=\"".$v("last_name")."\" size=\"24\" required autocomplete=\"family-name\"></td></tr>
<tr><td>".$t("Benutzername","User name")."</td><td><input name=\"username\" value=\"".$v("username")."\" size=\"16\" maxlength=\"16\" required autocomplete=\"off\" pattern=\"[A-Za-z0-9_.\-]+\"> <small>".$t("zum Anmelden, z. B. <i>mmuster</i>","for logging in, e.g. <i>jdoe</i>")."</small></td></tr>
<tr><td>".$t("Passwort","Password")."</td><td><input type=\"password\" name=\"new_password\" size=\"16\" required autocomplete=\"new-password\"></td></tr>
<tr><td>".$t("Passwort wiederholen","Repeat the password")."</td><td><input type=\"password\" name=\"new_password_repeat\" size=\"16\" required autocomplete=\"new-password\"></td></tr>
<tr><td>".$t("Kürzel für Ihr Laborjournal","Code of your lab journal")."</td><td><input name=\"lj_code\" value=\"".$v("lj_code")."\" size=\"6\" maxlength=\"8\" autocomplete=\"off\"> <small>".$t("z. B. Ihre Initialen; leer lassen, wenn Sie kein Laborjournal brauchen","e.g. your initials; leave empty if you need no lab journal")."</small></td></tr>
</table>
<input type=\"submit\" value=\"".dm_h($t("Konto anlegen","Create account"))."\"></form>
<p><small>".$t("Das Konto bekommt die Rechte „Verwalter der Arbeitsgruppe“ in dieser Datenbank. Weitere Benutzer legt root später unter Einstellungen → Benutzer an.",
	"The account gets the rights of a group administrator in this database. root creates more users later under Settings → Users.")."</small></p></div>";
}

// first login into a new database (main.php): a word of welcome and the choices
if (!empty($_REQUEST["welcome"]) && getGVar("welcome_pending")) {
	setGVar("welcome_pending",0);
	$imp=dm_h(s("import_backup")); $tab=dm_h(s("import_tab_sep")); $dm=dm_h(s("data_management"));
	echo "<div class=\"dm-card\" style=\"margin-bottom:14px\"><h3>".$t("Willkommen bei open enventory","Welcome to open enventory")."</h3><p>".
		$t("Die Datenbank <b>".dm_h($db_name)."</b> ist angelegt. So kommen Ihre Daten hinein:","The database <b>".dm_h($db_name)."</b> is ready. This is how your data get in:")."</p><ol>".
		"<li>".$t("<b>Aus einer alten open-enventory-Installation</b> (z. B. XAMPP oder ein älterer Server): dort die Daten in eine Datei exportieren, am besten mit dem Skript <code>tools/migrate/oe-export.sh</code> (dann behalten alle Benutzer ihre Passwörter), sonst mit phpMyAdmin (<i>Exportieren</i>, Format SQL) oder <code>mysqldump</code>. Die Datei hier unter Import mit <b>„".$imp."“</b> hochladen (bis etwa 1 GB). open enventory bringt die Datenbank auf den aktuellen Stand, legt die Benutzer an und zeichnet Strukturen und Suchdaten neu.",
			"<b>From an old open enventory installation</b> (e.g. XAMPP or an older server): export the data there into a file, best with the script <code>tools/migrate/oe-export.sh</code> (all users then keep their passwords), otherwise with phpMyAdmin (<i>Export</i>, format SQL) or <code>mysqldump</code>. Upload the file here under Import with <b>\"".$imp."\"</b> (up to about 1 GB). open enventory brings the database up to date, creates the users and redraws structures and search data.")."</li>".
		"<li>".$t("<b>Aus einer anderen neuen Installation</b> (z. B. von der Windows-Version auf einen Server): dort unter ".$dm." → Export <b>Herunterladen</b>, die Datei hier genauso einspielen.",
			"<b>From another new installation</b> (e.g. from the Windows version to a server): there under ".$dm." → Export <b>Download</b>, then import the file here the same way.")."</li>".
		"<li>".$t("<b>Eine Chemikalienliste aus Excel:</b> in Excel als <i>Text (Tabstopp-getrennt)</i> speichern und hier unter Import mit <b>„".$tab."“</b> einlesen; die Spalten ordnet man beim Import zu.",
			"<b>A chemicals list from Excel:</b> save it in Excel as <i>Text (tab delimited)</i> and read it in here under Import with <b>\"".$tab."\"</b>; the columns are assigned during the import.")."</li>".
		"<li>".$t("<b>Neu beginnen:</b> oben Ihr eigenes Benutzerkonto anlegen; weitere Mitarbeiter unter Einstellungen → Benutzer, dann Lager und Laborjournale.","<b>Start fresh:</b> create your own user account above; more coworkers under Settings → Users, then storages and lab journals.")."</li>".
		"<li>".$t("<b>Erst ausprobieren:</b> unten unter Beispieldaten eine eigene Beispieldatenbank anlegen; Ihre Daten bleiben davon unberührt.","<b>Try it out first:</b> create a separate sample database below under sample data; your data stay untouched.")."</li>".
		"</ol><p><small>".$t("Ersetzt ein Import eine vorhandene Datenbank, wird sie vorher gesichert. Diese Seite ist jederzeit über „".$dm."“ in der Kopfzeile erreichbar.","When an import replaces an existing database, it is backed up first. This page is always available through \"".$dm."\" in the top bar.")."</small></p></div>";
}

echo "<div class=\"dm-grid\">
<div class=\"dm-card\" id=\"dm-import\"><h3>".$t("Import","Import")."</h3>
<p><a href=\"import_backup.php?".dm_h(getSelfRef(array("~script~")))."\">".s("import_backup")."</a><br><small>".$t("Datenbank einer alten Installation (Export, mysqldump, phpMyAdmin) übernehmen, mit Reparatur und den Passwörtern der Benutzer.",
	"Take over the database of an old installation (export, mysqldump, phpMyAdmin), with repair and the users' passwords.")."</small></p>
<p><a href=\"import.php?".dm_h(getSelfRef(array("~script~")))."\">".s("import_tab_sep")."</a><br><small>".$t("Gebinde aus einer Tabelle (tab-getrennt, z. B. aus Excel).","Containers from a table (tab-separated, e.g. from Excel).")."</small></p>
<p class=\"dm-muted\"><small>Sciflection: ".$t("folgt","coming")."</small></p></div>

<div class=\"dm-card\" id=\"dm-export\"><h3>".$t("Export","Export")."</h3>
<form method=\"get\" action=\"data_management.php\">".simpleHidden("db_name").simpleHidden("user").simpleHidden("sess_proof")."<input type=\"hidden\" name=\"desired_action\" value=\"export\">
<p><select name=\"export_db\">".$dbOpts."</select> <input type=\"submit\" value=\"".$t("Herunterladen","Download")."\"></p></form>
<p><small>".$t("Eine Datei mit der Datenbank und den Passwörtern ihrer Benutzer, im selben Format wie der Export alter Installationen: lässt sich in jede neue Installation einspielen (z. B. die Windows-Version auf einem eigenen Rechner).",
	"One file with the database and its users' passwords, in the same format as the export of old installations: can be imported into any new installation (e.g. the Windows version on one's own computer).")."</small></p>
<p><a href=\"list.php?table=data_publication&dbs=-1&".dm_h(getSelfRef(array("~script~","table","desired_action")))."\">".s("edit_data_publications")."</a><br><small>".$t("Veröffentlichung von Reaktionen und Analytik auf Sciflection.","Publishing reactions and analytical data on Sciflection.")."</small></p></div>

<div class=\"dm-card\" id=\"dm-demo\"><h3>".$t("Beispieldaten","Sample data")."</h3>".
($demo
	?"<p>".$t("Die Beispieldatenbank <b>".OE_DM_DEMO_DB."</b> ist angelegt (Benutzer <b>beispiel</b>, Passwort <b>beispiel</b>).","The sample database <b>".OE_DM_DEMO_DB."</b> exists (user <b>beispiel</b>, password <b>beispiel</b>).")."</p>
<form method=\"post\" action=\"".dm_h($self)."\"><input type=\"hidden\" name=\"desired_action\" value=\"demo_remove\">
<p><label><input type=\"checkbox\" name=\"confirm\" value=\"1\"> ".$t("ja, entfernen","yes, remove")."</label> <input type=\"submit\" value=\"".$t("Beispieldatenbank entfernen","Remove sample database")."\"></p></form>"
	:"<p>".$t("Eine eigene Datenbank <b>".OE_DM_DEMO_DB."</b> mit Beispielprojekt, Laborjournal, Reaktionen, Molekülen, Gebinden und einer Bestellung, zum Ausprobieren. Die eigenen Daten bleiben unberührt; entfernen mit einem Klick.",
		"A separate database <b>".OE_DM_DEMO_DB."</b> with a sample project, lab journal, reactions, molecules, containers and an order, to try things out. Your own data stay untouched; removed with one click.")."</p>
<form method=\"post\" action=\"".dm_h($self)."\"><input type=\"hidden\" name=\"desired_action\" value=\"demo_create\"><p><input type=\"submit\" value=\"".$t("Beispieldatenbank anlegen","Create sample database")."\"></p></form>").
"</div>

<div class=\"dm-card\" id=\"dm-remove\"><h3>".$t("Entfernen","Remove")."</h3>
<p><small>".$t("Beliebige Teilmengen: links suchen (Projekt, Laborjournal, Person, Zeitraum, …), dann in der Ergebnisliste den Knopf <b>„Aus open enventory entfernen“</b> (Papierkorb rechts oben). Es folgt eine Vorschau mit Bestätigung.",
	"Any subset: search on the left (project, lab journal, person, period, ...), then use the button <b>\"Remove from open enventory\"</b> (bin at the top right) in the result list. A preview with confirmation follows.")."</small></p>
<form method=\"get\" action=\"data_management.php\">".simpleHidden("db_name").simpleHidden("user").simpleHidden("sess_proof")."<input type=\"hidden\" name=\"desired_action\" value=\"remove\"><input type=\"hidden\" name=\"table\" value=\"project\">
<p>".$t("Projekt","Project").": <select name=\"ids\">".$opts($projects)."</select> <input type=\"submit\" value=\"".$t("Vorschau","Preview")."\"></p></form>
<form method=\"get\" action=\"data_management.php\">".simpleHidden("db_name").simpleHidden("user").simpleHidden("sess_proof")."<input type=\"hidden\" name=\"desired_action\" value=\"remove\"><input type=\"hidden\" name=\"table\" value=\"person\">
<p>".$t("Mitarbeiter","Coworker").": <select name=\"ids\">".$opts($persons)."</select> <input type=\"submit\" value=\"".$t("Vorschau","Preview")."\"></p></form>
</div>
</div></div></body></html>";
completeDoc();
?>
