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
Import of a database backup from an existing (old) open enventory installation, followed by the repair.
Used by the command line (tools/migrate/oe-import.php: install-docker-linux.sh / install-native-linux.sh import, Windows "Daten übernehmen")
and by the page import_backup.php (settings, root only).

Accepted files (plain or .gz):
- the export of tools/migrate/oe-export.sh / oe-export.ps1: databases plus the users' password hashes (-- OEUSER lines)
- a mysqldump/mariadb-dump with --databases or -A (only the open enventory databases are taken; password hashes
  are read from the dumped mysql.user / mysql.global_priv, if present)
- a dump of a single database without CREATE DATABASE (e.g. phpMyAdmin): a target name is needed

Steps: import the selected databases (system databases skipped, DEFINER clauses removed) -> create the users with
their old password hashes -> repair through open enventory itself, as an administrator would after an update:
log in as root (creates missing tables), update.php (adapts the database to the current version and recreates
the users' permissions; users without a known password get a new one, which is reported), recalculation of
SMILES and fingerprints (root_db_man.php fix_structures) -> redraw the structure images.
The old installation is never touched; the importing side should make a backup first (the installers and oe.ps1 do).
*/

define("OE_IMPORT_SYSTEM_DBS", "information_schema,mysql,performance_schema,sys,phpmyadmin,test");

function oeImportOpen($file) {
	$fp=@gzopen($file,"rb"); // also reads uncompressed files
	if (!$fp) {
		throw new Exception("Datei kann nicht gelesen werden: ".$file);
	}
	return $fp;
}

function oeImportDbFromLine($line,&$isCreate) {
	$isCreate=false;
	if (preg_match('/^USE `([^`]+)`;/',$line,$m)) {
		return $m[1];
	}
	if (preg_match('/^CREATE DATABASE (?:\/\*!\d+ IF NOT EXISTS\*\/ |IF NOT EXISTS )?`([^`]+)`/',$line,$m)) {
		$isCreate=true;
		return $m[1];
	}
	return null;
}

/* look through the file: format, databases (open enventory or not, version), password hashes */
function oeImportAnalyse($file) {
	$fp=oeImportOpen($file);
	$info=array(
		"format" => "dump",
		"databases" => array(), // name => array("tables" => n, "oe" => bool, "version" => ...)
		"users" => array(), // "user@host" => array(user, host, hash)
		"unnamed" => false, // tables before any USE (single database dump)
		"created" => "",
	);
	$current=null;
	$lineNo=0;
	$insertTable="";
	while (($line=gzgets($fp))!==false) {
		$lineNo++;
		if ($lineNo==1 && strpos($line,"-- open enventory export")===0) {
			$info["format"]="oe-export";
		}
		if ($line[0]=="-" && substr($line,0,2)=="--") {
			if (preg_match('/^-- OEUSER\t([^\t]*)\t([^\t]*)\t([^\t]*)\t?(.*)$/',rtrim($line,"\r\n"),$m)) {
				$info["users"][$m[1]."@".$m[2]]=array("user" => $m[1], "host" => $m[2], "hash" => $m[3]);
			}
			elseif (preg_match('/^-- created: (.*)$/',rtrim($line),$m)) {
				$info["created"]=$m[1];
			}
			continue;
		}
		$isCreate=false;
		$db=oeImportDbFromLine($line,$isCreate);
		if (!is_null($db)) {
			$current=$db;
			if (!isset($info["databases"][$db])) {
				$info["databases"][$db]=array("tables" => 0, "oe" => false, "has_person" => false, "has_gs" => false, "version" => "");
			}
			continue;
		}
		if (strncmp($line,"CREATE TABLE ",13)==0 && preg_match('/^CREATE TABLE (?:IF NOT EXISTS )?`([^`]+)`/',$line,$m)) {
			$key=$current;
			if (is_null($key)) {
				$info["unnamed"]=true;
				$key="";
				if (!isset($info["databases"][$key])) {
					$info["databases"][$key]=array("tables" => 0, "oe" => false, "has_person" => false, "has_gs" => false, "version" => "");
				}
			}
			$info["databases"][$key]["tables"]++;
			if ($m[1]=="person") { $info["databases"][$key]["has_person"]=true; }
			if ($m[1]=="global_settings") { $info["databases"][$key]["has_gs"]=true; }
			continue;
		}
		$key=is_null($current)?"":$current;
		// rows of an INSERT: on the same line (mysqldump, older MariaDB) or on the following lines (newer
		// mariadb-dump writes "INSERT INTO `t` VALUES" alone, then one row per line) - remember the table
		if (strncmp($line,"INSERT INTO `",13)==0 && preg_match('/^INSERT INTO `([^`]+)`/',$line,$m)) {
			$insertTable=$m[1];
		}
		$inInsert=$insertTable??"";
		if ($inInsert!=="" && substr(rtrim($line),-1)==";") {
			$insertTable=""; // this line ends the statement
		}
		// version of open enventory: ('Version','d:0.815;') or ('Version',0x643A...) in global_settings
		if ($inInsert==="global_settings" && preg_match("/\('Version',(?:0x([0-9A-Fa-f]+)|'([^']*)')/",$line,$m)) {
			$v=($m[1]!=="")?hex2bin($m[1]):$m[2];
			if (preg_match('/[\d.]+/',$v,$vm)) {
				$info["databases"][$key]["version"]=$vm[0];
			}
		}
		// password hashes from a dump of the system database (mysqldump -A), if there was no OEUSER header
		if ($current==="mysql") {
			if ($inInsert==="global_priv" && preg_match_all("/\('([^']*)','([^']*)','(\{.*?\})'\)/",$line,$all,PREG_SET_ORDER)) {
				foreach ($all as $m) {
					$json=json_decode(stripslashes($m[3]),true);
					if (!empty($json["authentication_string"])) {
						$info["users"][$m[2]."@".$m[1]]=$info["users"][$m[2]."@".$m[1]]??array("user" => $m[2], "host" => $m[1], "hash" => $json["authentication_string"]);
					}
				}
			}
			elseif ($inInsert==="user" && preg_match_all("/\('([^']*)','([^']*)','(\*[0-9A-Fa-f]{40})'/",$line,$all,PREG_SET_ORDER)) {
				foreach ($all as $m) {
					$info["users"][$m[2]."@".$m[1]]=$info["users"][$m[2]."@".$m[1]]??array("user" => $m[2], "host" => $m[1], "hash" => $m[3]);
				}
			}
		}
	}
	gzclose($fp);
	$system=explode(",",OE_IMPORT_SYSTEM_DBS);
	foreach ($info["databases"] as $name => &$d) {
		$d["oe"]=$d["has_person"] && $d["has_gs"] && !in_array(strtolower($name),$system);
	}
	unset($d);
	unset($info["users"]["root@localhost"],$info["users"]["root@127.0.0.1"],$info["users"]["root@::1"],$info["users"]["root@%"]);
	return $info;
}

// path of open enventory on its web server ("/" or e.g. "/open-enventory/" when installed under a subpath):
// the folder of the page that is running
function oeSelfPath() {
	$path=str_replace("\\","/",dirname($_SERVER["SCRIPT_NAME"]??"/"));
	return rtrim($path,"/")."/";
}

function oeImportValidDbName($name) {
	return (bool)preg_match('/^[A-Za-z0-9_]{1,64}$/',$name);
}

/* temporary option file for the command line client: no password on the command line */
function oeImportClientCnf($conn) {
	$cnf=tempnam(sys_get_temp_dir(),"oecnf");
	$lines=array("[client]","user=".$conn["user"],"password=\"".str_replace(array("\\","\""),array("\\\\","\\\""),$conn["password"])."\"");
	if (!empty($conn["host"])) { $lines[]="host=".$conn["host"]; }
	if (!empty($conn["port"])) { $lines[]="port=".$conn["port"]; }
	file_put_contents($cnf,implode("\n",$lines)."\n");
	@chmod($cnf,0600);
	return $cnf;
}

/* simple HTTP client with cookies for the repair through open enventory's own pages */
function oeImportHttp($url,$post=null,&$cookies=array(),$timeout=2000) { // Windows: the timeout must be below 2147 s
	$headers=array();
	if (count($cookies)) {
		$pairs=array();
		foreach ($cookies as $k => $v) { $pairs[]=$k."=".$v; }
		$headers[]="Cookie: ".implode("; ",$pairs);
	}
	$opts=array("method" => "GET", "timeout" => $timeout, "ignore_errors" => true, "follow_location" => 0);
	if (!is_null($post)) {
		$opts["method"]="POST";
		$headers[]="Content-Type: application/x-www-form-urlencoded";
		$opts["content"]=http_build_query($post);
	}
	$opts["header"]=implode("\r\n",$headers);
	$body=@file_get_contents($url,false,stream_context_create(array("http" => $opts)));
	$responseHeaders=function_exists("http_get_last_response_headers")?(http_get_last_response_headers()??array()):($http_response_header??array());
	foreach ($responseHeaders as $h) {
		if (preg_match('/^Set-Cookie:\s*([^=;]+)=([^;]*)/i',$h,$m)) {
			$cookies[$m[1]]=$m[2];
		}
	}
	if ($body===false) {
		throw new Exception("open enventory antwortet nicht unter ".$url);
	}
	return $body;
}

function oeImportCount($dbObj,$db,$table) {
	$res=@mysqli_query($dbObj,"SELECT COUNT(*) FROM `".$db."`.`".$table."`");
	if (!$res) { return 0; }
	$row=mysqli_fetch_row($res);
	return intval($row[0]);
}

/*
$opts:
  conn          array(host, port, user, password) root of THIS installation's database server
  client        command line client (mariadb / mysql / ...\mariadb.exe)
  web           base URL of this open enventory, e.g. http://localhost/
  databases     list of database names from the file to import (default: all open enventory databases in it)
  target        name for a dump without database name
  replace       true: existing databases of the same name are replaced (default: stop)
  regenerate    path of tools/regenerate_reaction_images.php (optional), app_dir for it
  php           PHP command line binary for the regeneration (default PHP_BINARY)
$log: function($text) for progress messages
returns array("databases" => ..., "kept_passwords" => [...], "new_passwords" => [user => pw], "warnings" => [...])
*/
function oeImportRun($file,$opts,$log) {
	$t0=microtime(true);
	$info=oeImportAnalyse($file);
	$conn=$opts["conn"];
	$report=array("databases" => array(), "kept_passwords" => array(), "new_passwords" => array(), "missing_passwords" => array(), "warnings" => array());

	// which databases
	$selected=$opts["databases"]??array();
	if (!count($selected)) {
		foreach ($info["databases"] as $name => $d) {
			if ($d["oe"]) { $selected[]=$name; }
		}
	}
	if (!count($selected)) {
		throw new Exception("In der Datei ist keine open-enventory-Datenbank (Tabellen global_settings und person).");
	}
	$rename=array(); // name in file => name here
	foreach ($selected as $name) {
		if (!isset($info["databases"][$name])) {
			throw new Exception("Die Datenbank ".$name." ist nicht in der Datei.");
		}
		$target=$name;
		if (isset($opts["rename"][$name])) { // import under another name, e.g. next to an existing database
			$target=$opts["rename"][$name];
			if (!oeImportValidDbName($target)) {
				throw new Exception("Ungültiger Datenbankname: ".$target." (Buchstaben, Ziffern, _).");
			}
		}
		elseif ($name==="") {
			$target=$opts["target"]??"";
			if (!oeImportValidDbName($target)) {
				throw new Exception("Die Datei enthält eine einzelne Datenbank ohne Namen; bitte einen Namen angeben (Buchstaben, Ziffern, _).");
			}
		}
		$rename[$name]=$target;
	}

	mysqli_report(MYSQLI_REPORT_OFF); // errors as return values, reported below
	$dbObj=@mysqli_connect($conn["host"],$conn["user"],$conn["password"],"",intval($conn["port"]??0)?:null);
	if (!$dbObj) {
		throw new Exception("Keine Verbindung zur Datenbank: ".mysqli_connect_error());
	}

	// existing databases of the same name
	foreach ($rename as $target) {
		$res=mysqli_query($dbObj,"SHOW DATABASES LIKE '".mysqli_real_escape_string($dbObj,$target)."'");
		if ($res && mysqli_num_rows($res)) {
			if (empty($opts["replace"])) {
				throw new Exception("EXISTS:".$target);
			}
			$log("Datenbank ".$target." gibt es schon, sie wird ersetzt.");
			mysqli_query($dbObj,"DROP DATABASE `".$target."`") or throw new Exception("DROP DATABASE ".$target.": ".mysqli_error($dbObj));
		}
	}

	// import: stream the file through the command line client, filtered
	$log("Datenbanken werden eingespielt: ".implode(", ",$rename)." ...");
	$cnf=oeImportClientCnf($conn);
	$errFile=tempnam(sys_get_temp_dir(),"oeerr");
	$cmd=array($opts["client"],"--defaults-extra-file=".$cnf,"--default-character-set=utf8mb4","--max-allowed-packet=1073741824");
	$proc=proc_open($cmd,array(0 => array("pipe","r"),1 => array("file",$errFile,"a"),2 => array("file",$errFile,"a")),$pipes);
	if (!is_resource($proc)) {
		@unlink($cnf);
		throw new Exception("Der Datenbank-Client lässt sich nicht starten: ".$opts["client"]);
	}
	$fp=oeImportOpen($file);
	$current=null;
	$take=isset($rename[""]); // a dump without database name starts with tables right away
	if ($take) {
		fwrite($pipes[0],"CREATE DATABASE IF NOT EXISTS `".$rename[""]."` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\nUSE `".$rename[""]."`;\n");
	}
	$bytes=0;
	$nextLog=50*1024*1024;
	while (($line=gzgets($fp))!==false) {
		$isCreate=false;
		$db=oeImportDbFromLine($line,$isCreate);
		if (!is_null($db)) {
			$current=$db;
			$take=isset($rename[$db]);
			if ($take) {
				$line=str_replace("`".$db."`","`".$rename[$db]."`",$line);
			}
			else {
				continue;
			}
		}
		if (!$take) {
			// the dump's session settings before the first database (character set, FOREIGN_KEY_CHECKS=0, sql_mode, ...;
			// MySQL writes them as /*!40101 ...*/, newer MariaDB also as /*M!100616 ...*/)
			if (is_null($current) && (strncmp($line,"/*",2)==0 || strncmp($line,"SET ",4)==0) && strpos($line,"GTID_PURGED")===false) {
				fwrite($pipes[0],$line);
			}
			continue;
		}
		if (strpos($line,"GTID_PURGED")!==false) { // MySQL 5.6+ replication info, MariaDB rejects it
			continue;
		}
		if (strpos($line,"DEFINER=")!==false) { // views/triggers/routines of the old server's users
			$line=preg_replace('/\s*DEFINER=(`[^`]*`|\'[^\']*\'|[^@\s]+)@(`[^`]*`|\'[^\']*\'|[^\s*]+)/',"",$line);
		}
		if (fwrite($pipes[0],$line)===false) {
			break;
		}
		$bytes+=strlen($line);
		if ($bytes>$nextLog) {
			$log(sprintf("  %.0f MB ...",$bytes/1048576));
			$nextLog+=50*1024*1024;
		}
	}
	gzclose($fp);
	fclose($pipes[0]);
	$code=proc_close($proc);
	@unlink($cnf);
	$err=trim(@file_get_contents($errFile));
	@unlink($errFile);
	if ($code!=0) {
		throw new Exception("Fehler beim Einspielen (".$code."): ".mb_substr($err,-1500)); // the client reports the error at the end
	}
	$log("  eingespielt (".($bytes<1048576?round($bytes/1024)." KB":round($bytes/1048576)." MB")." SQL)");

	// users: create them with their old password hashes; update.php then grants the permissions
	foreach ($rename as $target) {
		$res=mysqli_query($dbObj,"SELECT username, remote_host FROM `".$target."`.person WHERE username<>'' AND username<>'root'");
		if (!$res) { continue; }
		while ($row=mysqli_fetch_assoc($res)) {
			$user=$row["username"];
			$host=$row["remote_host"]?:"localhost";
			$hash=null;
			foreach (array($user."@".$host,$user."@localhost",$user."@%") as $k) {
				if (isset($info["users"][$k])) { $hash=$info["users"][$k]["hash"]; break; }
			}
			$exists=mysqli_query($dbObj,"SELECT 1 FROM mysql.user WHERE User='".mysqli_real_escape_string($dbObj,$user)."' AND Host='".mysqli_real_escape_string($dbObj,$host)."'");
			if ($exists && mysqli_num_rows($exists)) {
				// already there (e.g. from another database): keeps its password. open enventory's accounts belong to the
				// whole server, the repair moves the permissions to the imported database -> the other one loses this user
				$eu=mysqli_real_escape_string($dbObj,$user);
				$et=mysqli_real_escape_string($dbObj,$target);
				$other=array();
				$res2=mysqli_query($dbObj,"SELECT DISTINCT Db FROM mysql.tables_priv WHERE User='".$eu."' AND Db<>'".$et."' UNION SELECT DISTINCT Db FROM mysql.db WHERE User='".$eu."' AND Db<>'".$et."'");
				while ($res2 && ($r2=mysqli_fetch_row($res2))) { $other[]=$r2[0]; }
				if (count($other)) {
					$report["warnings"][]="Benutzer ".$user." gibt es schon in ".implode(", ",$other).": Konten gelten für den ganzen Server, ".$user." arbeitet ab jetzt in ".$target." (Passwort wie bisher). Soll es zwei Personen sein, in einer Datenbank umbenennen.";
				}
				else {
					$report["kept_passwords"][]=$user;
				}
				continue;
			}
			if (!is_null($hash) && preg_match('/^\*[0-9A-Fa-f]{40}$/',$hash)) {
				$ok=mysqli_query($dbObj,"CREATE USER '".mysqli_real_escape_string($dbObj,$user)."'@'".mysqli_real_escape_string($dbObj,$host)."' IDENTIFIED BY PASSWORD '".$hash."'");
				if ($ok) {
					$report["kept_passwords"][]=$user;
				}
				else {
					$report["warnings"][]="Benutzer ".$user.": ".mysqli_error($dbObj);
				}
			}
			else {
				$report["missing_passwords"][]=$user;
			}
		}
	}
	mysqli_query($dbObj,"FLUSH PRIVILEGES");

	// settings of older databases: no extra (full screen) window after the login, as in new databases; the structure
	// editor VectorMol becomes its successor VectorMol2 (the default of new databases; other editors stay), globally
	// and in the users' own settings
	$oeVm2=function (&$s) {
		$changed=false;
		foreach (array("applet_code","applet_rxn_code") as $k) {
			if (($s[$k]??null)==="VectorMol") {
				$s[$k]="VectorMol2";
				$changed=true;
			}
		}
		return $changed;
	};
	foreach ($rename as $target) {
		$res=mysqli_query($dbObj,"SELECT value FROM `".$target."`.global_settings WHERE name='settings'");
		$row=$res?mysqli_fetch_row($res):null;
		$gs=$row?@unserialize($row[0],array("allowed_classes" => false)):false;
		if (is_array($gs)) {
			$changed=$oeVm2($gs);
			if (empty($gs["no_win_open_on_start"])) {
				$gs["no_win_open_on_start"]=1;
				$changed=true;
			}
			if ($changed) {
				mysqli_query($dbObj,"UPDATE `".$target."`.global_settings SET value='".mysqli_real_escape_string($dbObj,serialize($gs))."' WHERE name='settings'");
			}
		}
		$res=mysqli_query($dbObj,"SELECT person_id, preferences FROM `".$target."`.person WHERE preferences LIKE '%\"VectorMol\"%'");
		while ($res && ($row=mysqli_fetch_row($res))) {
			$prefs=@unserialize($row[1],array("allowed_classes" => false));
			if (is_array($prefs) && $oeVm2($prefs)) {
				mysqli_query($dbObj,"UPDATE `".$target."`.person SET preferences='".mysqli_real_escape_string($dbObj,serialize($prefs))."' WHERE person_id=".intval($row[0]));
			}
		}
	}

	// files no converter recognised (e.g. JEOL .jdf): older versions wrote the whole file as a PHP array into the
	// interpretation (analytics/unknown); nobody types "array (\n  0 => " there, so clear exactly that
	foreach ($rename as $target) {
		if (mysqli_query($dbObj,"UPDATE `".$target."`.analytical_data SET analytical_data_interpretation='' WHERE analytical_data_interpretation LIKE CONCAT('array (',CHAR(10),'  0 => %')")) {
			$n=mysqli_affected_rows($dbObj);
			if ($n>0) {
				$log("  ".$n." Analytik-Einträge: Interpretation geleert (Dateiinhalt eines unbekannten Formats, Datei bleibt erhalten)");
			}
		}
	}

	// repair through open enventory itself, per database
	$web=rtrim($opts["web"],"/")."/";
	foreach ($rename as $from => $target) {
		$log("Reparatur von ".$target.": Anmeldung als root, Anpassung an die aktuelle Version ...");
		$cookies=array();
		$body=oeImportHttp($web."index.php",array("db_name" => $target, "user" => "root", "password" => $conn["password"], "desired_action" => "login", "loginTarget" => "inventory"),$cookies);
		if (!preg_match('/sess_proof=([0-9a-f]+)/',$body,$m)) {
			$report["warnings"][]=$target.": Anmeldung als root nicht möglich, Reparatur übersprungen (bitte als root anmelden, update.php läuft dann von selbst).";
			continue;
		}
		$q="db_name=".urlencode($target)."&user=root&sess_proof=".$m[1];
		$body=oeImportHttp($web."update.php?".$q."&update=true",null,$cookies);
		// new passwords of users whose old password was not known
		$tbody=(strpos($body,"<tbody>")!==false)?substr($body,strpos($body,"<tbody>")):""; // only the rows, not the header
		if (preg_match_all('/<tr><td>([^<]+)<\/td><td>([^<]+)<\/td><\/tr>/',$tbody,$all,PREG_SET_ORDER)) {
			foreach ($all as $pw) {
				$report["new_passwords"][html_entity_decode($pw[1])]=html_entity_decode($pw[2]);
			}
		}
		$log("  Strukturen (SMILES, Fingerprints für die Suche) werden neu berechnet ...");
		oeImportHttp($web."root_db_man.php?".$q."&desired_action=fix_structures",array(
			"save_settings" => "true", "db_names" => array($target), "molecule" => 1, "reactants" => 1, "reagents" => 1, "products" => 1,
			"smiles" => 1, "fingerprint" => 1, "emp_formula" => 1, "mw" => 1, "rdb" => 1,
		),$cookies);
		if (!empty($opts["regenerate"]) && is_file($opts["regenerate"])) {
			$log("  Strukturbilder werden neu gezeichnet ...");
			$env=array_merge(getenv(),array("OE_DB_HOST" => $conn["host"], "OE_DB_USER" => $conn["user"], "OE_DB_PASSWORD" => $conn["password"]));
			if (!empty($opts["app_dir"])) { $env["OE_APP_DIR"]=$opts["app_dir"]; }
			$p=proc_open(array($opts["php"]??PHP_BINARY,$opts["regenerate"],$target),array(1 => array("pipe","w"),2 => array("pipe","w")),$pp,null,$env);
			if (is_resource($p)) {
				$out=stream_get_contents($pp[1]).stream_get_contents($pp[2]);
				fclose($pp[1]); fclose($pp[2]);
				if (proc_close($p)!=0) { $report["warnings"][]=$target.": Strukturbilder: ".trim($out); }
				else { $log("  ".str_replace("\n","; ",trim($out))); }
			}
		}
		$report["databases"][$target]=array(
			"from" => ($from===""?"(ohne Namen)":$from),
			"version_before" => $info["databases"][$from]["version"],
			"persons" => oeImportCount($dbObj,$target,"person"),
			"molecules" => oeImportCount($dbObj,$target,"molecule"),
			"containers" => oeImportCount($dbObj,$target,"chemical_storage"),
			"reactions" => oeImportCount($dbObj,$target,"reaction"),
		);
	}
	mysqli_close($dbObj);
	$report["seconds"]=round(microtime(true)-$t0);
	return $report;
}

/* plain text report (command line, Windows dialog) */
function oeImportReportText($report) {
	$t=array();
	foreach ($report["databases"] as $name => $d) {
		$t[]="Datenbank ".$name.($d["from"]!==$name?" (in der Datei: ".$d["from"].")":"").", vorher Version ".($d["version_before"]?:"?").": ".
			$d["persons"]." Personen, ".$d["molecules"]." Moleküle, ".$d["containers"]." Gebinde, ".$d["reactions"]." Reaktionen";
	}
	if (count($report["kept_passwords"])) {
		$t[]="Benutzer mit ihrem bisherigen Passwort: ".implode(", ",$report["kept_passwords"]);
	}
	if (count($report["new_passwords"])) {
		$t[]="Neue Passwörter (das alte war in der Datei nicht enthalten) - bitte weitergeben:";
		foreach ($report["new_passwords"] as $u => $pw) {
			$t[]="   ".$u.": ".$pw;
		}
	}
	foreach ($report["warnings"] as $w) {
		$t[]="Hinweis: ".$w;
	}
	$t[]="Fertig nach ".$report["seconds"]." s. Das alte System ist unverändert.";
	return implode("\n",$t);
}
?>
