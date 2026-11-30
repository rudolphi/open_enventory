<?php
/*
Redraws the stored images of reactions, their components (reaction_chemical) and the inventory's molecules
from the stored molfiles, with the current renderer settings (atom colours, atom_font_scale).
Only the image columns are written; structures, amounts and texts stay as they are.
With reaction ids given, only those reactions (and their components) are redrawn, no molecules.

Docker (tools/ is mounted into the container, see compose.yaml):
  docker compose exec open-enventory php /var/www/tools/regenerate_reaction_images.php <database> [reaction_id ...]
Installation without Docker:
  OE_APP_DIR=/var/www/html/oe OE_DB_PASSWORD=... php tools/regenerate_reaction_images.php <database>

Environment: OE_APP_DIR (open enventory's folder; found automatically in the container or next to tools/),
OE_DB_HOST (localhost), OE_DB_USER (root), OE_DB_PASSWORD or OE_ROOT_PASSWORD.
*/
if (PHP_SAPI !== "cli") {
	exit("command line only\n");
}
$appDir = getenv("OE_APP_DIR") ?: "";
if ($appDir === "") {
	foreach (array("/var/www/html", __DIR__."/../app", __DIR__."/..", __DIR__."/../open_enventory_2026-11-27", __DIR__."/../htdocs") as $candidate) { // container, repository, portable Windows version
		if (is_file($candidate."/lib_draw_molecule.php")) {
			$appDir = $candidate;
			break;
		}
	}
}
if ($appDir === "" || !is_file($appDir."/lib_draw_molecule.php")) {
	exit("open enventory not found; set OE_APP_DIR to its folder\n");
}
chdir($appDir);
require_once "lib_global_funcs.php";
require_once "lib_molfile.php";
require_once "lib_draw_molecule.php";

$db_name = $argv[1] ?? "";
if ($db_name === "") {
	exit("usage: php regenerate_reaction_images.php <database> [reaction_id ...]\n");
}
$only = array_map("intval", array_slice($argv, 2));

$db = new mysqli(getenv("OE_DB_HOST") ?: "localhost", getenv("OE_DB_USER") ?: "root",
	getenv("OE_DB_PASSWORD") ?: getenv("OE_ROOT_PASSWORD"), $db_name);
$db->set_charset("utf8mb4");
$where = count($only) ? " WHERE reaction_id IN (".implode(",", $only).")" : "";

$updRxn = $db->prepare("UPDATE reaction SET rxn_gif_file=?, rxn_svg_file=? WHERE reaction_id=?");
$updRc = $db->prepare("UPDATE reaction_chemical SET gif_file=?, svg_file=? WHERE reaction_chemical_id=?");

$n = 0;
$res = $db->query("SELECT reaction_id, rxnfile_blob FROM reaction".$where);
while ($row = $res->fetch_assoc()) {
	if (empty($row["rxnfile_blob"])) {
		continue;
	}
	$reaction = readRxnfile($row["rxnfile_blob"]);
	normaliseReaction($reaction);
	// identifiers and stoich. coefficients as lib_db_manip_edit.php sets them when a reaction is saved:
	// reactants A, B, ..., products 1, 2, ..., coefficient 1 is left out
	$identifier = array();
	$stoch = array();
	foreach (array(1 => "reactants", 6 => "products") as $role => $list) {
		$b = 1;
		$lines = $db->query("SELECT stoch_coeff FROM reaction_chemical WHERE reaction_id=".intval($row["reaction_id"])." AND role+0=".$role." ORDER BY nr_in_reaction");
		while ($line = $lines->fetch_assoc()) {
			$identifier[] = ($role == 1 ? numToLett($b) : $b);
			$stoch[] = ($line["stoch_coeff"] == 1 ? "" : $line["stoch_coeff"]);
			$b++;
		}
	}
	$reaction["identifier"] = $identifier;
	$reaction["stoch_coeff"] = $stoch;
	list($gif, $svg) = getReactionGif($reaction, rxn_gif_x, rxn_gif_y, 0, 1, 7, array("png", "svg")); // 7 = colour + identifier + stoich. coeff.
	$updRxn->bind_param("ssi", $gif, $svg, $row["reaction_id"]);
	$updRxn->execute();

	$rcs = $db->query("SELECT reaction_chemical_id, molfile_blob FROM reaction_chemical WHERE reaction_id=".intval($row["reaction_id"]));
	while ($rc = $rcs->fetch_assoc()) {
		if (empty($rc["molfile_blob"])) {
			continue;
		}
		$molecule = readMolfile($rc["molfile_blob"]);
		list($gif, $svg) = getMoleculeGif($molecule, rc_gif_x, rc_gif_y, 0, 1, true, array("png", "svg"));
		$updRc->bind_param("ssi", $gif, $svg, $rc["reaction_chemical_id"]);
		$updRc->execute();
	}
	$n++;
}
echo $n." reaction(s) redrawn\n";

// molecules of the inventory (all, unless reaction ids were given)
if (!count($only)) {
	$updMol = $db->prepare("UPDATE molecule SET gif_file=?, svg_file=? WHERE molecule_id=?");
	$m = 0;
	$res = $db->query("SELECT molecule_id, molfile_blob FROM molecule WHERE molfile_blob IS NOT NULL AND molfile_blob<>''");
	while ($row = $res->fetch_assoc()) {
		$molecule = readMolfile($row["molfile_blob"]);
		list($gif, $svg) = getMoleculeGif($molecule, gif_x, gif_y, 0, 1, true, array("png", "svg"));
		$updMol->bind_param("ssi", $gif, $svg, $row["molecule_id"]);
		$updMol->execute();
		$m++;
	}
	echo $m." molecule(s) redrawn\n";
}
