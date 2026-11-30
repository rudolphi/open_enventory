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
Fine comparison of a substructure search on several processor cores.

PHP has no threads (outside special ZTS builds), so the comparison runs in worker processes
(substructure_worker.php, PHP command line, with JIT). The SQL fingerprint prefilter stays as it is; only the
candidates it lets through are compared here, which is where the time goes.

- Each worker gets the query structures once, then small packets of stored, compressed structures
  (molecule_serialized, binary via serialize()), decompresses and compares them itself and answers each packet
  with one line of 0/1. A worker that has answered gets the next packet, so fast and slow cores and
  large and small molecules even out (static equal shares would wait for the slowest core).
- Reading and writing go through stream_select: no fixed polling interval, no worker blocks on a full pipe.

If parallel matching does not pay off (few candidates, one core) or anything goes wrong, oeSubstMatchMany()
returns null and the caller compares one after the other as before.

Optional setting: $g_settings["no_processors"] = maximum number of workers (default: all cores).
*/

define("SSS_MIN_PER_PROCESS", 500); // below that, starting a process costs more than it saves
define("SSS_MAX_PROCESSES", 32);
define("SSS_PACKET_SIZE", 200); // structures per packet
define("SSS_PACKETS_IN_FLIGHT", 2); // per worker, so it never waits for the next packet

function oeCpuCount() {
	global $g_settings;
	$setting=intval($g_settings["no_processors"]??0);
	if ($setting>0) {
		return $setting;
	}
	static $count=null;
	if ($count===null) {
		$count=1;
		$cpuinfo=@file_get_contents("/proc/cpuinfo");
		if ($cpuinfo!==false) {
			$count=max(1,preg_match_all("/^processor\s*:/m",$cpuinfo));
		}
		elseif (getenv("NUMBER_OF_PROCESSORS")) { // Windows
			$count=max(1,intval(getenv("NUMBER_OF_PROCESSORS")));
		}
	}
	return $count;
}

function oeSubstructureWorkerCount($jobCount) {
	if (!function_exists("proc_open")) {
		return 1;
	}
	return max(1,min(oeCpuCount(),SSS_MAX_PROCESSES,intdiv($jobCount,SSS_MIN_PER_PROCESS)));
}

function oePhpCli() {
	$candidates=array(PHP_BINDIR."/php",PHP_BINDIR."/php.exe");
	$extDir=ini_get("extension_dir");
	if (!empty($extDir)) { // portable Windows installation: PHP_BINDIR is the build path (C:\php), php.exe sits above ext\
		$candidates[]=dirname($extDir)."/php.exe";
	}
	foreach ($candidates as $candidate) {
		if (@is_executable($candidate)) {
			return $candidate;
		}
	}
	return "php"; // from PATH
}

function oeSssFrame($data) {
	$data=serialize($data);
	return strlen($data)."\n".$data;
}

/*
$needles: array(key => parsed query molecule)
$jobs: list of array(key of the needle, compressed serialized structure)
returns list of bool in the order of $jobs, or null (not worth it / failed => compare sequentially)
*/
function oeSubstMatchMany(array $needles, array $jobs) {
	$jobCount=count($jobs);
	$workerCount=oeSubstructureWorkerCount($jobCount);
	if ($workerCount<2) {
		return null;
	}
	$packets=array_chunk($jobs,SSS_PACKET_SIZE);
	$answers=array(); // packet index => string of 0/1
	$nextPacket=0;
	$cmd=array(
		oePhpCli(),
		"-d","opcache.enable_cli=1",
		"-d","opcache.jit=tracing",
		"-d","opcache.jit_buffer_size=64M",
		"-d","memory_limit=512M",
		__DIR__."/substructure_worker.php",
	);
	$needleFrame=oeSssFrame($needles);
	// Windows: stream_select and non-blocking mode do not work on pipes, only on sockets (proc_open "socket", PHP 8.0+)
	if (PHP_OS_FAMILY==="Windows") {
		$spec=array(0 => array("socket"),1 => array("socket"),2 => array("socket"));
	}
	else {
		$spec=array(0 => array("pipe","r"),1 => array("pipe","w"),2 => array("pipe","w"));
	}
	$workers=array();
	for ($b=0;$b<$workerCount;$b++) {
		$pipes=array();
		$proc=@proc_open($cmd,$spec,$pipes,__DIR__);
		if (!is_resource($proc)) {
			error_log("open enventory: substructure worker could not be started, comparing sequentially");
			foreach ($workers as $w) {
				oeSubstWorkerClose($w);
			}
			return null;
		}
		foreach ($pipes as $pipe) {
			stream_set_blocking($pipe,false);
		}
		$workers[$b]=array(
			"proc" => $proc,
			"pipes" => $pipes,
			"send" => $needleFrame, // still to be written to stdin
			"pending" => array(), // packet indices sent, answer outstanding (FIFO)
			"line" => "", // incomplete answer line
			"err" => "",
		);
	}

	$failed=false;
	$deadline=microtime(true)+max(30,intval(ini_get("max_execution_time"))-5);
	while (count($answers)<count($packets)) {
		if (microtime(true)>$deadline) {
			error_log("open enventory: substructure workers timed out");
			$failed=true;
			break;
		}
		// hand out packets: each worker keeps SSS_PACKETS_IN_FLIGHT, when no packets are left stdin is closed
		foreach ($workers as $b => &$w) {
			while (isset($w["pipes"][0]) && count($w["pending"])<SSS_PACKETS_IN_FLIGHT && $nextPacket<count($packets)) {
				$w["send"].=oeSssFrame($packets[$nextPacket]);
				$w["pending"][]=$nextPacket;
				$nextPacket++;
			}
			if (isset($w["pipes"][0]) && $w["send"]==="" && $nextPacket>=count($packets)) {
				fclose($w["pipes"][0]); // end of input: the worker finishes its packets and exits
				unset($w["pipes"][0]);
			}
		}
		unset($w);

		$read=array();
		$write=array();
		foreach ($workers as $w) {
			if (isset($w["pipes"][0]) && $w["send"]!=="") {
				$write[]=$w["pipes"][0];
			}
			foreach (array(1,2) as $fd) {
				if (isset($w["pipes"][$fd])) {
					$read[]=$w["pipes"][$fd];
				}
			}
		}
		if (!count($read) && !count($write)) {
			$failed=true; // all workers gone, answers missing
			break;
		}
		$except=null;
		if (@stream_select($read,$write,$except,1)===false) {
			$failed=true;
			break;
		}
		foreach ($workers as $b => &$w) {
			if (isset($w["pipes"][0]) && in_array($w["pipes"][0],$write,true)) {
				$n=@fwrite($w["pipes"][0],$w["send"]);
				if ($n===false) {
					$failed=true;
					break 2;
				}
				$w["send"]=substr($w["send"],$n);
			}
			if (isset($w["pipes"][2]) && in_array($w["pipes"][2],$read,true)) {
				$data=fread($w["pipes"][2],1<<16);
				if ($data!==false && $data!=="") {
					$w["err"].=$data;
				}
				elseif (feof($w["pipes"][2])) {
					fclose($w["pipes"][2]);
					unset($w["pipes"][2]);
				}
			}
			if (isset($w["pipes"][1]) && in_array($w["pipes"][1],$read,true)) {
				$data=fread($w["pipes"][1],1<<16);
				if ($data!==false && $data!=="") {
					$w["line"].=$data;
					while (($pos=strpos($w["line"],"\n"))!==false) { // complete answers
						$answer=substr($w["line"],0,$pos);
						$w["line"]=substr($w["line"],$pos+1);
						$packet=array_shift($w["pending"]);
						if ($packet===null || strlen($answer)!=count($packets[$packet]) || strspn($answer,"01")!=strlen($answer)) {
							$failed=true;
							break 3;
						}
						$answers[$packet]=$answer;
					}
				}
				elseif (feof($w["pipes"][1])) {
					fclose($w["pipes"][1]);
					unset($w["pipes"][1]);
					if (count($w["pending"])) { // exited with packets outstanding
						$failed=true;
						break 2;
					}
				}
			}
		}
		unset($w);
	}

	unset($w); // a "break 2" inside foreach (... as &$w) leaves the reference alive, it would overwrite the last worker below
	foreach ($workers as $b => $worker) {
		if ($failed && $worker["err"]!=="") {
			error_log("open enventory: substructure worker ".$b.": ".substr($worker["err"],0,500));
		}
		oeSubstWorkerClose($worker);
	}
	if ($failed) {
		error_log("open enventory: parallel substructure comparison failed, comparing sequentially");
		return null;
	}
	$retval=array();
	for ($p=0;$p<count($packets);$p++) {
		$answer=$answers[$p];
		for ($a=0,$max=strlen($answer);$a<$max;$a++) {
			$retval[]=($answer[$a]=="1");
		}
	}
	return $retval;
}

function oeSubstWorkerClose($w) {
	foreach ($w["pipes"] as $pipe) {
		if (is_resource($pipe)) { fclose($pipe); } // PHP 8: fclose on a closed stream is an error
	}
	$status=proc_get_status($w["proc"]);
	if ($status["running"]) {
		proc_terminate($w["proc"]);
	}
	proc_close($w["proc"]);
}
?>
