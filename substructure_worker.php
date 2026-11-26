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
Worker for the parallel substructure search (started by lib_substructure_parallel.php, command line only).
stdin: frames "<length>\n<serialized data>"
  first frame: array(key => query molecule)
  then any number of packets: list of array(needle key, gzcompressed serialized molecule)
  a frame of length 0 (or end of input) ends the worker
stdout: per packet one line, one character per job, 1 = the needle is a substructure of the stored molecule, 0 = not
The worker stays alive and gets the next packet as soon as it has answered, so fast and slow cores
(and large and small molecules) even out.
*/
if (PHP_SAPI!=="cli") {
	http_response_code(404);
	exit();
}
chdir(__DIR__);
require_once "lib_molfile.php";

function readFrame() {
	$header=fgets(STDIN);
	if ($header===false) {
		return null;
	}
	$length=intval($header);
	if ($length<=0) {
		return null;
	}
	$data="";
	while (strlen($data)<$length && !feof(STDIN)) {
		$data.=fread(STDIN,$length-strlen($data));
	}
	return unserialize($data,array("allowed_classes" => false));
}

$needles=readFrame();
if (!is_array($needles)) {
	fwrite(STDERR,"invalid input\n");
	exit(1);
}
while (is_array($jobs=readFrame())) {
	$answer="";
	foreach ($jobs as $job) {
		$haystackMolecule=@gzuncompress(strval($job[1]));
		$haystackMolecule=($haystackMolecule===false?false:unserialize($haystackMolecule,array("allowed_classes" => false)));
		$answer.=(is_array($haystackMolecule) && isset($needles[$job[0]]) && getSubstMatch($needles[$job[0]],$haystackMolecule)?"1":"0");
	}
	fwrite(STDOUT,$answer."\n");
	fflush(STDOUT);
}
?>
