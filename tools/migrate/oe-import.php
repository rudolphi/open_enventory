<?php
/*
open enventory - import a backup/export of an old installation into this one, with repair.
The work is done by lib_import_backup.php in the application (also used by the page import_backup.php).

  php oe-import.php FILE --list                  what is in the file (JSON)
  php oe-import.php FILE [options]               import

Options:
  --db NAME        only this database from the file (repeatable; default: all open enventory databases in it)
  --target NAME    name for a dump of a single database without name (e.g. phpMyAdmin export)
  --as NAME        import the database given with --db under this name (e.g. next to an existing one)
  --replace        replace databases of the same name here (default: stop with exit code 3)
  --web URL        address of this open enventory (default http://localhost/)
  --cnf FILE       option file with the root login ([client] user/password/host/port), e.g. Windows client.cnf;
                   otherwise root with OE_ROOT_PASSWORD or OE_DB_PASSWORD, host OE_DB_HOST (default localhost)
  --client PATH    command line client (default: mariadb or mysql from PATH)
  --app DIR        open enventory folder (default: found automatically)

Docker:   docker compose exec open-enventory php /var/www/tools/migrate/oe-import.php /tmp/export.sql.gz
          (install-linux.sh import FILE does that, with a backup before)
Exit codes: 0 done, 1 error, 2 usage, 3 a database of that name exists (use --replace), 4 no open enventory database in the file,
            5 a single database without name in the file (use --target NAME)
*/
if (PHP_SAPI !== "cli") {
	exit("command line only\n");
}
$args = array_slice($argv, 1);
$opt = array("as" => "", "db" => array(), "list" => false, "replace" => false, "web" => "http://localhost/", "cnf" => "", "client" => "", "app" => "", "target" => "");
$file = "";
for ($i = 0; $i < count($args); $i++) {
	$a = $args[$i];
	switch ($a) {
		case "--list": $opt["list"] = true; break;
		case "--replace": $opt["replace"] = true; break;
		case "--db": $opt["db"][] = $args[++$i] ?? ""; break;
		case "--as": case "--target": case "--web": case "--cnf": case "--client": case "--app":
			$opt[substr($a, 2)] = $args[++$i] ?? ""; break;
		case "-h": case "--help":
			echo preg_replace('/^.*?\/\*\n|\*\/.*$/s', "", file_get_contents(__FILE__)); exit(0);
		default:
			if ($a !== "" && $a[0] === "-") { fwrite(STDERR, "unknown option $a\n"); exit(2); }
			$file = $a;
	}
}
if ($file === "" || !is_file($file)) {
	fwrite(STDERR, "usage: php oe-import.php FILE [--list] [--replace] ... (--help)\n");
	exit(2);
}

// the application
$app = $opt["app"] ?: (getenv("OE_APP_DIR") ?: "");
if ($app === "") {
	foreach (array("/var/www/html", __DIR__ . "/../../app", __DIR__ . "/../..", __DIR__ . "/../../open_enventory_2026-11-27", __DIR__ . "/../../htdocs") as $c) { // container, repository (app/), its root (earlier), older checkout, portable Windows version
		if (is_file($c . "/lib_import_backup.php")) { $app = $c; break; }
	}
}
if ($app === "" || !is_file($app . "/lib_import_backup.php")) {
	fwrite(STDERR, "open enventory not found (--app)\n");
	exit(1);
}
require_once $app . "/lib_import_backup.php";

if ($opt["list"]) {
	$info = oeImportAnalyse($file);
	echo json_encode(array("format" => $info["format"], "created" => $info["created"], "databases" => $info["databases"],
		"users" => array_values(array_map(function ($u) { return $u["user"]; }, $info["users"]))), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

// root login of this installation
$conn = array("host" => getenv("OE_DB_HOST") ?: "localhost", "port" => "", "user" => "root",
	"password" => getenv("OE_DB_PASSWORD") ?: (getenv("OE_ROOT_PASSWORD") ?: ""));
if ($opt["cnf"] !== "") {
	$ini = @parse_ini_file($opt["cnf"], true, INI_SCANNER_RAW);
	$c = $ini["client"] ?? array();
	foreach (array("host", "port", "user", "password") as $k) {
		if (isset($c[$k])) { $conn[$k] = trim($c[$k], "\"'"); }
	}
}
$client = $opt["client"];
if ($client === "") {
	foreach (array("mariadb", "mysql") as $c) {
		$found = trim((string)@shell_exec((PHP_OS_FAMILY === "Windows" ? "where " : "command -v ") . $c . " 2>" . (PHP_OS_FAMILY === "Windows" ? "NUL" : "/dev/null")));
		if ($found !== "") { $client = strtok($found, "\r\n"); break; }
	}
}
if ($client === "") {
	fwrite(STDERR, "command line client mariadb/mysql not found (--client)\n");
	exit(1);
}

$log = function ($text) { echo $text, "\n"; @flush(); };
try {
	$report = oeImportRun($file, array(
		"conn" => $conn,
		"client" => $client,
		"web" => $opt["web"],
		"databases" => $opt["db"],
		"target" => $opt["target"],
		"rename" => ($opt["as"] !== "" && count($opt["db"]) == 1) ? array($opt["db"][0] => $opt["as"]) : array(),
		"replace" => $opt["replace"],
		"regenerate" => __DIR__ . "/../regenerate_reaction_images.php",
		"app_dir" => $app,
	), $log);
	echo "\n", oeImportReportText($report), "\n";
	exit(0);
} catch (Exception $e) {
	$msg = $e->getMessage();
	if (strpos($msg, "EXISTS:") === 0) {
		fwrite(STDERR, "Die Datenbank " . substr($msg, 7) . " gibt es hier schon. Ersetzen mit --replace (vorher eine Datensicherung machen).\n");
		exit(3);
	}
	fwrite(STDERR, "Fehler: " . $msg . "\n");
	if (strpos($msg, "ohne Namen") !== false) { exit(5); }
	exit(strpos($msg, "keine open-enventory-Datenbank") !== false ? 4 : 1);
}
