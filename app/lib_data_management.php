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
Data management (data_management.php, import_backup.php; root only): export, sample database, deleting a
project or a coworker with everything that belongs only to them.

What a reaction "owns": its components (reaction_chemical keeps its own copy of name, structure, amounts),
properties, literature links and its analytical data (spectra, GC peaks, images), plus the *_archive versions.
The inventory (molecules, containers) is only referenced and stays; references to deleted reactions
(from_reaction_id: a product used elsewhere, a container made from a product) are cleared.
*/
require_once __DIR__."/lib_import_backup.php";

define("OE_DM_DEMO_DB", "beispiel");

// ---------------------------------------------------------------- environment of this installation
function oeDmClient() { // command line client of this installation's database server
	if (PHP_OS_FAMILY==="Windows") {
		$c=dirname(ini_get("extension_dir"),2)."/mariadb/bin/mariadb.exe"; // portable layout: <app>\php\ext, <app>\mariadb\bin
		return is_file($c)?$c:"mariadb.exe";
	}
	foreach (array("/usr/bin/mariadb","/usr/bin/mysql","/usr/local/bin/mariadb","/usr/local/bin/mysql") as $c) {
		if (is_executable($c)) { return $c; }
	}
	return "mariadb";
}
function oeDmDumpBin() {
	if (PHP_OS_FAMILY==="Windows") {
		$c=dirname(ini_get("extension_dir"),2)."/mariadb/bin/mariadb-dump.exe";
		return is_file($c)?$c:"mariadb-dump.exe";
	}
	foreach (array("/usr/bin/mariadb-dump","/usr/bin/mysqldump","/usr/local/bin/mariadb-dump","/usr/local/bin/mysqldump") as $c) {
		if (is_executable($c)) { return $c; }
	}
	return "mysqldump";
}
function oeDmConn() { // root of the current session
	global $db_pw;
	$port=intval(ini_get("mysqli.default_port"));
	return array(
		"host" => (PHP_OS_FAMILY==="Windows")?"127.0.0.1":db_server,
		"port" => (PHP_OS_FAMILY==="Windows" && $port)?$port:"",
		"user" => ROOT,
		"password" => $db_pw,
	);
}
// address under which this open enventory answers from the server itself: the browser's port (portable Windows
// version) or port 80 (inside the Docker container, also behind a reverse proxy); the page must be open enventory's
function oeDmWeb() {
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
function oeDmWorkDir() {
	$d=sys_get_temp_dir()."/oe-import";
	if (!is_dir($d)) { @mkdir($d,0700,true); }
	return $d;
}
function oeDmToolsDir() { // tools/ next to the application (Docker: /var/www/tools, Windows: <app>\tools)
	return dirname(__DIR__)."/tools";
}

// ---------------------------------------------------------------- databases
function oeDmDatabases($dbObj) { // open enventory databases on this server
	$ret=array();
	$res=mysqli_query($dbObj,"SELECT table_schema FROM information_schema.tables WHERE table_name='global_settings' AND table_schema IN (SELECT table_schema FROM information_schema.tables WHERE table_name='person') ORDER BY 1");
	while ($res && $row=mysqli_fetch_row($res)) { $ret[]=$row[0]; }
	return $ret;
}

// ---------------------------------------------------------------- export (same format as tools/migrate/oe-export.sh)
// writes a gzip stream to $out (php://output or a file): header, password hashes of the database's users, dump
function oeDmExport($dbObj,$dbName,$out) {
	if (!oeImportValidDbName($dbName)) {
		throw new Exception("invalid database name");
	}
	$conn=oeDmConn();
	$gz=deflate_init(ZLIB_ENCODING_GZIP,array("level" => 6));
	$put=function ($s) use ($out,$gz) { fwrite($out,deflate_add($gz,$s,ZLIB_NO_FLUSH)); };
	$version="";
	if ($res=mysqli_query($dbObj,"SELECT value FROM `".$dbName."`.global_settings WHERE name='Version'")) {
		$row=mysqli_fetch_row($res);
		$version=$row[0]??"";
	}
	$put("-- open enventory export 1\n-- created: ".date("Y-m-d H:i:s")." on ".php_uname("n").", ".mysqli_get_server_info($dbObj)."\n-- databases: ".$dbName."\n-- version: ".$dbName." ".$version."\n");
	// password hashes of the users of this database (not root)
	$res=mysqli_query($dbObj,"SELECT u.User, u.Host, u.authentication_string FROM mysql.user u INNER JOIN `".$dbName."`.person p ON p.username=u.User WHERE u.User<>'root'");
	while ($res && $row=mysqli_fetch_row($res)) {
		if (preg_match('/^\*[0-9A-Fa-f]{40}$/',$row[2])) {
			$put("-- OEUSER\t".$row[0]."\t".$row[1]."\t".$row[2]."\tmysql_native_password\n");
		}
	}
	$put("-- END OEUSERS\n");
	$cnf=oeImportClientCnf($conn);
	$p=proc_open(array(oeDmDumpBin(),"--defaults-extra-file=".$cnf,"--single-transaction","--routines","--events","--hex-blob","--default-character-set=utf8mb4","--databases",$dbName),
		array(1 => array("pipe","w"),2 => array("file",oeDmWorkDir()."/dump-error.log","a")),$pipes);
	if (!is_resource($p)) {
		@unlink($cnf);
		throw new Exception("mariadb-dump not found");
	}
	while (!feof($pipes[1])) {
		$chunk=fread($pipes[1],1<<20);
		if ($chunk!==false && $chunk!=="") { $put($chunk); }
	}
	fclose($pipes[1]);
	$code=proc_close($p);
	@unlink($cnf);
	fwrite($out,deflate_add($gz,"",ZLIB_FINISH));
	if ($code!=0) {
		throw new Exception("mariadb-dump: exit code ".$code);
	}
}

// export into a file in the work folder (safety copy before deleting); returns the file name
function oeDmSafetyCopy($dbObj,$dbName,$prefix) {
	$name=$prefix."-".$dbName."-".date("Y-m-d_His").".sql.gz";
	$fp=fopen(oeDmWorkDir()."/".$name,"wb");
	oeDmExport($dbObj,$dbName,$fp);
	fclose($fp);
	return $name;
}

// ---------------------------------------------------------------- sample database
function oeDmDemoFile() {
	return oeDmToolsDir()."/migrate/open-enventory-beispiel.sql.gz";
}
function oeDmDemoExists($dbObj) {
	return in_array(OE_DM_DEMO_DB,oeDmDatabases($dbObj));
}
function oeDmDemoCreate($log) {
	return oeImportRun(oeDmDemoFile(),array(
		"conn" => oeDmConn(),
		"client" => oeDmClient(),
		"web" => oeDmWeb(),
		"databases" => array(OE_DM_DEMO_DB),
		"replace" => false,
		"regenerate" => oeDmToolsDir()."/regenerate_reaction_images.php",
		"app_dir" => __DIR__,
		"php" => function_exists("oePhpCli")?oePhpCli():PHP_BINARY,
	),$log);
}
// drop the sample database and its users (unless another database uses the same user name)
function oeDmDemoRemove($dbObj) {
	$users=array();
	if ($res=mysqli_query($dbObj,"SELECT username, IFNULL(NULLIF(remote_host,''),'localhost') FROM `".OE_DM_DEMO_DB."`.person WHERE username<>'' AND username<>'root'")) {
		while ($row=mysqli_fetch_row($res)) { $users[]=$row; }
	}
	foreach (oeDmDatabases($dbObj) as $other) {
		if ($other==OE_DM_DEMO_DB) { continue; }
		foreach ($users as $i => $u) {
			$r=mysqli_query($dbObj,"SELECT 1 FROM `".$other."`.person WHERE username='".mysqli_real_escape_string($dbObj,$u[0])."' LIMIT 1");
			if ($r && mysqli_num_rows($r)) { unset($users[$i]); }
		}
	}
	mysqli_query($dbObj,"DROP DATABASE `".OE_DM_DEMO_DB."`") or throw new Exception(mysqli_error($dbObj));
	foreach ($users as $u) {
		mysqli_query($dbObj,"DROP USER IF EXISTS '".mysqli_real_escape_string($dbObj,$u[0])."'@'".mysqli_real_escape_string($dbObj,$u[1])."'");
	}
	return count($users);
}

// ---------------------------------------------------------------- deleting
function oeDmHasColumn($dbObj,$table,$column) {
	static $cache=array();
	$key=$table.".".$column;
	if (!isset($cache[$key])) {
		$res=mysqli_query($dbObj,"SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='".mysqli_real_escape_string($dbObj,$table)."' AND column_name='".mysqli_real_escape_string($dbObj,$column)."' AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE')");
		$cache[$key]=($res && mysqli_num_rows($res)>0);
	}
	return $cache[$key];
}
function oeDmIds($dbObj,$sql) {
	$ids=array();
	if ($res=mysqli_query($dbObj,$sql)) {
		while ($row=mysqli_fetch_row($res)) { $ids[]=intval($row[0]); }
	}
	return $ids;
}
function oeDmExec($dbObj,$sql,$count=false) {
	$ok=mysqli_query($dbObj,$sql);
	if (!$ok) {
		throw new Exception(mysqli_error($dbObj)." (".$sql.")");
	}
	return $count?mysqli_affected_rows($dbObj):0;
}
// DELETE FROM table WHERE column IN (ids), for the table and its _archive, if they exist
function oeDmDeleteWhere($dbObj,$tables,$column,$ids) {
	$n=0;
	if (!count($ids)) { return 0; }
	$in=implode(",",array_map("intval",$ids));
	foreach ((array)$tables as $t) {
		foreach (array($t,$t."_archive") as $tt) {
			if (oeDmHasColumn($dbObj,$tt,$column)) {
				$n+=oeDmExec($dbObj,"DELETE FROM `".$tt."` WHERE `".$column."` IN (".$in.")",true);
			}
		}
	}
	return $n;
}
function oeDmDeleteAnalytics($dbObj,$analyticalIds) {
	oeDmDeleteWhere($dbObj,array("xy_data","analytical_data_image","gc_peak","publication_analytical_data"),"analytical_data_id",$analyticalIds);
	return oeDmDeleteWhere($dbObj,"analytical_data","analytical_data_id",$analyticalIds);
}
// reactions with everything that belongs only to them; returns array(reactions, analytical data)
function oeDmDeleteReactions($dbObj,$reactionIds) {
	if (!count($reactionIds)) { return array(0,0); }
	$in=implode(",",array_map("intval",$reactionIds));
	$analytical=oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE reaction_id IN (".$in.")");
	$nAnalytical=oeDmDeleteAnalytics($dbObj,$analytical);
	$rc=oeDmIds($dbObj,"SELECT reaction_chemical_id FROM reaction_chemical WHERE reaction_id IN (".$in.")");
	oeDmDeleteWhere($dbObj,array("reaction_chemical_property","retention_time"),"reaction_chemical_id",$rc);
	oeDmDeleteWhere($dbObj,array("reaction_chemical","reaction_property","reaction_literature","publication_reaction","gc_peak","analytical_data_image"),"reaction_id",$reactionIds);
	// references from elsewhere: products used in other reactions, containers made from products
	foreach (array("reaction_chemical","reaction_chemical_archive","chemical_storage","chemical_storage_archive") as $t) {
		if (oeDmHasColumn($dbObj,$t,"from_reaction_id")) {
			oeDmExec($dbObj,"UPDATE `".$t."` SET from_reaction_id=NULL WHERE from_reaction_id IN (".$in.")");
		}
	}
	$nReactions=oeDmDeleteWhere($dbObj,"reaction","reaction_id",$reactionIds);
	return array(count($reactionIds),$nAnalytical);
}

// what would go: array of label => count (and the ids for deleting)
function oeDmProjectPlan($dbObj,$projectId) {
	$p=intval($projectId);
	$reactions=oeDmIds($dbObj,"SELECT reaction_id FROM reaction WHERE project_id=".$p);
	$in=count($reactions)?implode(",",$reactions):"0";
	return array(
		"reactions" => $reactions,
		"analytical" => oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE project_id=".$p." OR reaction_id IN (".$in.")"),
		"members" => oeDmIds($dbObj,"SELECT person_id FROM project_person WHERE project_id=".$p),
		"journals" => oeDmIds($dbObj,"SELECT DISTINCT lab_journal_id FROM reaction WHERE project_id=".$p),
	);
}
function oeDmPersonPlan($dbObj,$personId) {
	$p=intval($personId);
	$journals=oeDmIds($dbObj,"SELECT lab_journal_id FROM lab_journal WHERE person_id=".$p);
	$jin=count($journals)?implode(",",$journals):"0";
	$reactions=oeDmIds($dbObj,"SELECT reaction_id FROM reaction WHERE lab_journal_id IN (".$jin.")");
	$rin=count($reactions)?implode(",",$reactions):"0";
	return array(
		"journals" => $journals,
		"reactions" => $reactions,
		"analytical" => oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE reaction_id IN (".$rin.")"),
		"containers" => oeDmIds($dbObj,"SELECT chemical_storage_id FROM chemical_storage WHERE owner_person_id=".$p),
		"borrowed" => oeDmIds($dbObj,"SELECT chemical_storage_id FROM chemical_storage WHERE borrowed_by_person_id=".$p),
		"projects" => oeDmIds($dbObj,"SELECT project_id FROM project_person WHERE person_id=".$p),
	);
}

function oeDmDeleteProject($dbObj,$projectId) {
	$p=intval($projectId);
	$plan=oeDmProjectPlan($dbObj,$p);
	oeDmExec($dbObj,"START TRANSACTION");
	try {
		list($nR,$nA)=oeDmDeleteReactions($dbObj,$plan["reactions"]);
		// analytical data of the project that hang on no reaction (e.g. on a container)
		$rest=oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE project_id=".$p);
		$nA+=oeDmDeleteAnalytics($dbObj,$rest);
		if (oeDmHasColumn($dbObj,"reaction_type","project_id")) {
			oeDmExec($dbObj,"UPDATE reaction_type SET project_id=NULL WHERE project_id=".$p);
		}
		oeDmDeleteWhere($dbObj,array("project_person","project_literature","project"),"project_id",array($p));
		oeDmExec($dbObj,"COMMIT");
	} catch (Exception $e) {
		mysqli_query($dbObj,"ROLLBACK");
		throw $e;
	}
	return array("reactions" => $nR, "analytical" => $nA);
}

function oeDmDeletePerson($dbObj,$personId) {
	$p=intval($personId);
	$res=mysqli_query($dbObj,"SELECT username, IFNULL(NULLIF(remote_host,''),'%') FROM person WHERE person_id=".$p);
	$row=$res?mysqli_fetch_row($res):null;
	if (!$row) {
		throw new Exception("person not found");
	}
	list($username,$host)=$row;
	if ($username==ROOT || $p==0) {
		throw new Exception("root cannot be deleted");
	}
	$plan=oeDmPersonPlan($dbObj,$p);
	oeDmExec($dbObj,"START TRANSACTION");
	try {
		list($nR,$nA)=oeDmDeleteReactions($dbObj,$plan["reactions"]);
		oeDmDeleteWhere($dbObj,array("lab_journal_person","lab_journal"),"lab_journal_id",$plan["journals"]);
		// containers stay in the inventory: without owner, borrowed ones count as returned
		oeDmExec($dbObj,"UPDATE chemical_storage SET owner_person_id=NULL WHERE owner_person_id=".$p);
		oeDmExec($dbObj,"UPDATE chemical_storage SET borrowed_by_person_id=NULL, borrowed_by_db_id=NULL WHERE borrowed_by_person_id=".$p);
		oeDmDeleteWhere($dbObj,array("lab_journal_person","project_person","message_person","analytics_device_permission","cache"),"person_id",array($p));
		oeDmDeleteWhere($dbObj,"person","person_id",array($p));
		oeDmExec($dbObj,"COMMIT");
	} catch (Exception $e) {
		mysqli_query($dbObj,"ROLLBACK");
		throw $e;
	}
	// database login and the user's own view (outside the transaction: DDL)
	if ($username!=="") {
		if (function_exists("getSelfViewName")) {
			@mysqli_query($dbObj,"DROP VIEW IF EXISTS ".getSelfViewName($username));
		}
		@mysqli_query($dbObj,"DROP USER IF EXISTS '".mysqli_real_escape_string($dbObj,$username)."'@'".mysqli_real_escape_string($dbObj,$host)."'");
	}
	return array("reactions" => $nR, "analytical" => $nA, "journals" => count($plan["journals"]));
}

// containers: their own properties, literature links and types; analytical data only of the container itself
// (with a reaction they belong to the reaction and only lose the reference); orders and reactions keep their copy
function oeDmDeleteContainers($dbObj,$ids) {
	if (!count($ids)) { return 0; }
	$in=implode(",",array_map("intval",$ids));
	oeDmDeleteAnalytics($dbObj,oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE chemical_storage_id IN (".$in.") AND reaction_id IS NULL"));
	foreach (array("analytical_data","analytical_data_archive","reaction_chemical","reaction_chemical_archive","chemical_order") as $t) {
		if (oeDmHasColumn($dbObj,$t,"chemical_storage_id")) {
			oeDmExec($dbObj,"UPDATE `".$t."` SET chemical_storage_id=NULL WHERE chemical_storage_id IN (".$in.")");
		}
	}
	oeDmDeleteWhere($dbObj,array("chemical_storage_property","chemical_storage_literature","chemical_storage_chemical_storage_type"),"chemical_storage_id",$ids);
	return oeDmDeleteWhere($dbObj,"chemical_storage","chemical_storage_id",$ids);
}
// molecules: only those without containers (a container needs its molecule); names, properties, literature,
// types, instructions, offers; reactions keep their copy and only lose the reference
function oeDmDeleteMolecules($dbObj,$ids) {
	if (!count($ids)) { return 0; }
	$in=implode(",",array_map("intval",$ids));
	$ids=oeDmIds($dbObj,"SELECT molecule_id FROM molecule WHERE molecule_id IN (".$in.") AND molecule_id NOT IN (SELECT molecule_id FROM chemical_storage WHERE molecule_id IS NOT NULL)");
	if (!count($ids)) { return 0; }
	$in=implode(",",$ids);
	oeDmDeleteAnalytics($dbObj,oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE molecule_id IN (".$in.") AND reaction_id IS NULL AND chemical_storage_id IS NULL"));
	foreach (array("analytical_data","analytical_data_archive","reaction_chemical","reaction_chemical_archive") as $t) {
		if (oeDmHasColumn($dbObj,$t,"molecule_id")) {
			oeDmExec($dbObj,"UPDATE `".$t."` SET molecule_id=NULL WHERE molecule_id IN (".$in.")");
		}
	}
	oeDmDeleteWhere($dbObj,array("molecule_names","molecule_property","molecule_literature","molecule_molecule_type","molecule_instructions","mat_stamm_nr","retention_time","supplier_offer"),"molecule_id",$ids);
	return oeDmDeleteWhere($dbObj,"molecule","molecule_id",$ids);
}

// ---------------------------------------------------------------- one entry point: table + ids (search results)
function oeDmRemovableTables() {
	return array("reaction","analytical_data","project","person","chemical_storage","molecule");
}

// readable names for the preview (at most $limit)
function oeDmLabels($dbObj,$table,$ids,$limit=15) {
	$ids=array_slice(array_map("intval",$ids),0,$limit);
	if (!count($ids)) { return array(); }
	$in=implode(",",$ids);
	$sql=array(
		"reaction" => "SELECT CONCAT(IFNULL(j.lab_journal_code,'?'),' ',r.nr_in_lab_journal,IF(IFNULL(r.reaction_title,'')<>'',CONCAT(': ',r.reaction_title),'')) FROM reaction r LEFT JOIN lab_journal j ON j.lab_journal_id=r.lab_journal_id WHERE r.reaction_id IN (".$in.")",
		"analytical_data" => "SELECT CONCAT('#',analytical_data_id,' ',IFNULL(analytical_data_identifier,'')) FROM analytical_data WHERE analytical_data_id IN (".$in.")",
		"project" => "SELECT project_name FROM project WHERE project_id IN (".$in.")",
		"person" => "SELECT CONCAT(IFNULL(last_name,''),', ',IFNULL(first_name,''),' (',IFNULL(username,''),')') FROM person WHERE person_id IN (".$in.")",
		"chemical_storage" => "SELECT CONCAT(IFNULL((SELECT molecule_name FROM molecule_names n WHERE n.molecule_id=c.molecule_id ORDER BY is_standard DESC LIMIT 1),'?'),' · ',IFNULL(c.amount,''),' ',IFNULL(c.amount_unit,''),IF(IFNULL(c.lot_no,'')<>'',CONCAT(' · ',c.lot_no),'')) FROM chemical_storage c WHERE c.chemical_storage_id IN (".$in.")",
		"molecule" => "SELECT IFNULL((SELECT molecule_name FROM molecule_names n WHERE n.molecule_id=m.molecule_id ORDER BY is_standard DESC LIMIT 1),CONCAT('#',m.molecule_id)) FROM molecule m WHERE m.molecule_id IN (".$in.")",
	);
	$ret=array();
	if (isset($sql[$table]) && ($res=mysqli_query($dbObj,$sql[$table]))) {
		while ($row=mysqli_fetch_row($res)) { $ret[]=$row[0]; }
	}
	return $ret;
}

// what goes with these datasets: list of (count, text) lines for the preview
function oeDmPreview($dbObj,$table,$ids,$t) {
	$lines=array();
	$n=count($ids);
	switch ($table) {
	case "reaction":
		$in=implode(",",array_map("intval",$ids));
		$lines[]=array($n,$t("Reaktionen mit Komponenten, Eigenschaften und Literaturbezügen","reactions with components, properties and literature links"));
		$lines[]=array(count(oeDmIds($dbObj,"SELECT analytical_data_id FROM analytical_data WHERE reaction_id IN (".$in.")")),$t("Analytikdaten (Spektren, GC) dieser Reaktionen","analytical data (spectra, GC) of these reactions"));
		break;
	case "analytical_data":
		$lines[]=array($n,$t("Analytikdaten mit Spektren, Bildern und GC-Peaks","analytical data with spectra, images and GC peaks"));
		break;
	case "project":
		$r=0; $a=0; $m=0;
		foreach ($ids as $id) { $p=oeDmProjectPlan($dbObj,$id); $r+=count($p["reactions"]); $a+=count($p["analytical"]); $m+=count($p["members"]); }
		$lines[]=array($n,$t("Projekte","projects"));
		$lines[]=array($r,$t("Reaktionen dieser Projekte (auch aus den Laborjournalen der Mitglieder)","reactions of these projects (also from the members' lab journals)"));
		$lines[]=array($a,$t("Analytikdaten","analytical data"));
		$lines[]=array($m,$t("Mitgliedschaften (die Personen bleiben)","memberships (the persons stay)"));
		break;
	case "person":
		$j=0; $r=0; $a=0; $c=0;
		foreach ($ids as $id) { $p=oeDmPersonPlan($dbObj,$id); $j+=count($p["journals"]); $r+=count($p["reactions"]); $a+=count($p["analytical"]); $c+=count($p["containers"])+count($p["borrowed"]); }
		$lines[]=array($n,$t("Mitarbeiter mit ihrem Login","coworkers with their login"));
		$lines[]=array($j,$t("Laborjournale","lab journals"));
		$lines[]=array($r,$t("Reaktionen darin","reactions in them"));
		$lines[]=array($a,$t("Analytikdaten","analytical data"));
		$lines[]=array($c,$t("Gebinde bleiben im Inventar, ohne Besitzer bzw. als zurückgegeben","containers stay in the inventory, without owner or as returned"));
		break;
	case "chemical_storage":
		$lines[]=array($n,$t("Gebinde (Reaktionen und Bestellungen behalten ihre Angaben)","containers (reactions and orders keep their data)"));
		break;
	case "molecule":
		$in=implode(",",array_map("intval",$ids));
		$kept=count(oeDmIds($dbObj,"SELECT DISTINCT molecule_id FROM chemical_storage WHERE molecule_id IN (".$in.")"));
		$lines[]=array($n-$kept,$t("Moleküle mit Namen, Eigenschaften und Angeboten (Reaktionen behalten ihre Angaben)","molecules with names, properties and offers (reactions keep their data)"));
		if ($kept) { $lines[]=array($kept,$t("Moleküle bleiben, weil es noch Gebinde davon gibt","molecules stay because there are still containers of them")); }
		break;
	}
	return $lines;
}

function oeDmRemove($dbObj,$table,$ids) {
	$ids=array_values(array_unique(array_map("intval",$ids)));
	switch ($table) {
	case "reaction":
		oeDmExec($dbObj,"START TRANSACTION");
		try { $r=oeDmDeleteReactions($dbObj,$ids); oeDmExec($dbObj,"COMMIT"); } catch (Exception $e) { mysqli_query($dbObj,"ROLLBACK"); throw $e; }
		return $r[0];
	case "analytical_data":
		oeDmExec($dbObj,"START TRANSACTION");
		try { $n=oeDmDeleteAnalytics($dbObj,$ids); oeDmExec($dbObj,"COMMIT"); } catch (Exception $e) { mysqli_query($dbObj,"ROLLBACK"); throw $e; }
		return $n;
	case "project":
		foreach ($ids as $id) { oeDmDeleteProject($dbObj,$id); }
		return count($ids);
	case "person":
		$n=0;
		foreach ($ids as $id) { if ($id>0) { oeDmDeletePerson($dbObj,$id); $n++; } }
		return $n;
	case "chemical_storage":
		oeDmExec($dbObj,"START TRANSACTION");
		try { $n=oeDmDeleteContainers($dbObj,$ids); oeDmExec($dbObj,"COMMIT"); } catch (Exception $e) { mysqli_query($dbObj,"ROLLBACK"); throw $e; }
		return $n;
	case "molecule":
		oeDmExec($dbObj,"START TRANSACTION");
		try { $n=oeDmDeleteMolecules($dbObj,$ids); oeDmExec($dbObj,"COMMIT"); } catch (Exception $e) { mysqli_query($dbObj,"ROLLBACK"); throw $e; }
		return $n;
	}
	throw new Exception("not supported: ".$table);
}

// ---------------------------------------------------------------- the first user account besides root
// Everyday work happens under an account of one's own, not as root (root administers: users, data, settings).
// Created like under Settings > Users (performEdit): rights of the level "admin" in this database, a private
// project, and with a code a lab journal of its own. Returns array(SUCCESS|FAILURE, message).
function oeDmUsers($dbObj) { // accounts of people besides root (not the links between databases)
	$rows=array();
	if ($res=mysqli_query($dbObj,"SELECT person_id, username, CONCAT(IFNULL(first_name,''),' ',IFNULL(last_name,'')) FROM person WHERE username<>'root' AND username<>'' AND (permissions & "._remote_read.")=0 ORDER BY last_name, first_name")) {
		while ($row=mysqli_fetch_row($res)) { $rows[]=$row; }
	}
	return $rows;
}
function oeDmCreateAccount($dbObj,$first,$last,$username,$pw,$pw2,$ljCode) {
	global $permissions_list_value;
	$first=trim($first); $last=trim($last); $username=trim($username); $ljCode=strtoupper(trim($ljCode));
	if ($last==="" || $username==="") {
		return array(FAILURE,"");
	}
	$keep=$_REQUEST;
	$_REQUEST["desired_action"]="add";
	$_REQUEST["person_id"]="";
	$_REQUEST["permissions_general"]=array($permissions_list_value["admin"]);
	$_REQUEST["permissions_chemical"]=array();
	$_REQUEST["permissions_lab_journal"]=array();
	$_REQUEST["permissions_order"]=array();
	$_REQUEST["first_name"]=$first;
	$_REQUEST["last_name"]=$last;
	$_REQUEST["username"]=$username;
	$_REQUEST["new_password"]=$pw;
	$_REQUEST["new_password_repeat"]=$pw2;
	$_REQUEST["sigle"]=$ljCode;
	unset($_REQUEST["person_disabled"]); // active: NULL (as the form under Settings > Users leaves it)
	if ($ljCode!=="") {
		$_REQUEST["new_lab_journal"]=1;
		$_REQUEST["lab_journal_code"]=$ljCode;
	}
	$result=performEdit("person",-1,$dbObj);
	mysqli_query($dbObj,"FLUSH PRIVILEGES");
	$_REQUEST=$keep;
	return array($result[0]??FAILURE,$result[1]??"");
}
?>
