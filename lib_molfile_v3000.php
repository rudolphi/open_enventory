<?php
/*
Copyright 2006-2018 Felix Rudolphi and Lukas Goossen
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

// MDL V3000 molfiles and RXN files (e.g. from VectorMol 2 with the setting "V3000") turned into V2000 before reading
// (readMolfile, readRxnfile): everything else in open enventory (formula, SMILES, fingerprints, search, pictures) works
// on V2000 as before. The stored text is not changed, so VectorMol 2 gets its V3000 back.
// - a multi-centre bond (a metal bonded to a star atom that lists end points, ENDPTS: a pi ligand) becomes bonds of type
//   8 from the metal to each end point, as VectorMol 2 writes pi ligands in V2000 ("any" form): the pictures show them
//   with one bond to the ligand's middle again (lib_draw_molecule.php prepareComplexDisplay); the star atom goes
// - coordinative (9) and hydrogen bonds (10) stay as they are (order 0, written back as read)
// - charges, radicals and isotopes as M  CHG, M  RAD, M  ISO; R# with its R-group number as M  RGP; other labels (M, ALK)
//   as C with the label as alias; S-groups are not taken over (residues are written out as atoms anyway)
// More than 999 atoms or bonds: V2000 cannot hold them, the structure is read empty.

function isV3000Molfile($str) {
	$lines=explode("\n",substr($str,0,2000),6);
	return isset($lines[3]) && strpos($lines[3],"V3000")!==false;
}

// the fields of a V30 line: words, (lists) and "quoted text" kept whole
function v3000Fields($line) {
	$out=array();
	$len=strlen($line);
	$i=0;
	while ($i<$len) {
		while ($i<$len && $line[$i]==" ") {
			$i++;
		}
		if ($i>=$len) {
			break;
		}
		$j=$i;
		$depth=0;
		$quote=false;
		for (;$j<$len;$j++) {
			$c=$line[$j];
			if ($c=="\"") {
				$quote=!$quote;
			}
			elseif (!$quote && $c=="(") {
				$depth++;
			}
			elseif (!$quote && $c==")") {
				$depth--;
			}
			elseif (!$quote && $depth<=0 && $c==" ") {
				break;
			}
		}
		$out[]=substr($line,$i,$j-$i);
		$i=$j;
	}
	return $out;
}

function v3000Keyed($fields) {
	$kv=array();
	foreach ($fields as $f) {
		$p=strpos($f,"=");
		if ($p!==false) {
			$kv[strtoupper(substr($f,0,$p))]=substr($f,$p+1);
		}
	}
	return $kv;
}

// "(3 1 2 3)" -> array(1,2,3)
function v3000List($v) {
	if (!preg_match("/^\((.*)\)$/",trim($v??""),$m)) {
		return array();
	}
	$xs=preg_split("/\s+/",trim($m[1]));
	$n=intval(array_shift($xs));
	return array_map("intval",array_slice($xs,0,$n));
}

// the V30 lines of a text (after "M  V30 "), continued lines joined
function v3000Body($lines) {
	$body=array();
	foreach ($lines as $l) {
		if (strncmp($l,"M  END",6)==0) {
			break;
		}
		if (strncmp($l,"M  V30 ",7)!=0) {
			continue;
		}
		$content=rtrim(substr($l,7),"\r");
		$last=count($body)-1;
		if ($last>=0 && substr($body[$last],-1)=="-") {
			$body[$last]=substr($body[$last],0,-1).$content;
		}
		else {
			$body[]=$content;
		}
	}
	return $body;
}

// one connection table (the V30 lines from BEGIN CTAB to END CTAB) as a V2000 molfile
function v3000CtabToV2000($body,$title="") {
	$atoms=array(); // id => [symbol, x, y, z, map, kv]
	$bonds=array(); // [type, id1, id2, kv]
	$block="";
	foreach ($body as $l) {
		$l=trim($l);
		if (preg_match("/^BEGIN (\w+)/",$l,$m)) {
			$block=$m[1];
			continue;
		}
		if (preg_match("/^END (\w+)/",$l)) {
			$block="";
			continue;
		}
		$f=v3000Fields($l);
		if ($block=="ATOM" && count($f)>=5) {
			$atoms[intval($f[0])]=array($f[1],floatval($f[2]),floatval($f[3]),floatval($f[4]),intval($f[5]??0),v3000Keyed($f));
		}
		elseif ($block=="BOND" && count($f)>=4) {
			$bonds[]=array(intval($f[1]),intval($f[2]),intval($f[3]),v3000Keyed($f));
		}
	}
	// multi-centre bonds: the metal bonded to each end point with type 8, the star atom dropped
	$drop=array();
	$extra=array();
	foreach ($bonds as $k => $b) {
		$ends=v3000List($b[3]["ENDPTS"]??"");
		if (count($ends)<2) {
			continue;
		}
		$star=(($atoms[$b[1]][0]??"")=="*")?$b[1]:$b[2];
		$metal=($star==$b[1])?$b[2]:$b[1];
		$drop[$star]=true;
		unset($bonds[$k]);
		foreach ($ends as $e) {
			if (isset($atoms[$e])) {
				$extra[]=array(8,$metal,$e,array());
			}
		}
	}
	$bonds=array_merge($bonds,$extra);
	$no=array(); // V3000 id -> V2000 number
	$n=0;
	foreach ($atoms as $id => $a) {
		if (!isset($drop[$id])) {
			$no[$id]=++$n;
		}
	}
	$bondLines=array();
	foreach ($bonds as $b) {
		if (!isset($no[$b[1]]) || !isset($no[$b[2]])) {
			continue;
		}
		$type=($b[0]>=1 && $b[0]<=10)?$b[0]:8;
		$stereo=0;
		$cfg=intval($b[3]["CFG"]??0);
		if ($type==1) {
			$stereo=($cfg==1?1:($cfg==3?6:($cfg==2?4:0)));
		}
		elseif ($type==2 && $cfg==2) {
			$stereo=3;
		}
		$bondLines[]=leftSpace($no[$b[1]],3).leftSpace($no[$b[2]],3).leftSpace($type,3).leftSpace($stereo,3)."  0  0  0";
	}
	if ($n>999 || count($bondLines)>999) {
		return "";
	}
	$atomLines=array();
	$chg=$rad=$iso=$rgp=$alias=array();
	foreach ($atoms as $id => $a) {
		if (!isset($no[$id])) {
			continue;
		}
		list($sym,$x,$y,$z,$map,$kv)=$a;
		$i=$no[$id];
		if ($sym=="R#") {
			$r=v3000List($kv["RGROUPS"]??"");
			$rgp[]=array($i,$r[0]??1);
		}
		elseif (!preg_match("/^[A-Z][a-z]?$/",$sym) && !in_array($sym,array("A","Q","L","*"))) { // a label: C with an alias
			$alias[]="A  ".leftSpace($i,3)."\n".substr($sym,0,30);
			$sym="C";
		}
		if (intval($kv["CHG"]??0)!=0) {
			$chg[]=array($i,intval($kv["CHG"]));
		}
		if (intval($kv["RAD"]??0)!=0) {
			$rad[]=array($i,intval($kv["RAD"]));
		}
		if (intval($kv["MASS"]??0)>0) {
			$iso[]=array($i,intval($kv["MASS"]));
		}
		$atomLines[]=leftSpace(sprintf("%.4f",$x),10).leftSpace(sprintf("%.4f",$y),10).leftSpace(sprintf("%.4f",$z),10)." ".rightSpace($sym,3)." 0  0  0  0  0  0  0  0  0".leftSpace($map,3)."  0  0";
	}
	$out=array(substr($title,0,80),"  VectorMol2 V3000","",leftSpace($n,3).leftSpace(count($bondLines),3)."  0  0  0  0  0  0  0  0999 V2000");
	$out=array_merge($out,$atomLines,$bondLines,$alias);
	foreach (array("CHG" => $chg,"RAD" => $rad,"ISO" => $iso,"RGP" => $rgp) as $key => $list) {
		foreach (array_chunk($list,8) as $part) {
			$line="M  ".$key.leftSpace(count($part),3);
			foreach ($part as $p) {
				$line.=" ".leftSpace($p[0],3)." ".leftSpace($p[1],3);
			}
			$out[]=$line;
		}
	}
	$out[]="M  END";
	return join("\n",$out)."\n";
}

// a V3000 molfile as V2000 (its main connection table; R-group blocks are left out)
function molV3000ToV2000($str) {
	$lines=explode("\n",str_replace(array("\r\n","\r"),"\n",$str));
	$body=v3000Body(array_slice($lines,4));
	$ctab=array();
	$in=false;
	foreach ($body as $l) {
		$t=trim($l);
		if ($t=="BEGIN CTAB") {
			$in=true;
			continue;
		}
		if ($t=="END CTAB") {
			break;
		}
		if ($in) {
			$ctab[]=$l;
		}
	}
	return v3000CtabToV2000($ctab,$lines[0]??"");
}

// a V3000 RXN file as V2000: reactants, products, then agents (readRxnfile adds them to the reactants)
function rxnV3000ToV2000($str) {
	$lines=explode("\n",str_replace(array("\r\n","\r"),"\n",$str));
	$parts=array("REACTANT" => array(),"PRODUCT" => array(),"AGENT" => array());
	$section="";
	$ctab=null;
	foreach (v3000Body($lines) as $l) {
		$t=trim($l);
		if (preg_match("/^BEGIN (REACTANT|PRODUCT|AGENT)$/",$t,$m)) {
			$section=$m[1];
			continue;
		}
		if (preg_match("/^END (REACTANT|PRODUCT|AGENT)$/",$t)) {
			$section="";
			continue;
		}
		if ($section=="") {
			continue;
		}
		if ($t=="BEGIN CTAB") {
			$ctab=array();
			continue;
		}
		if ($t=="END CTAB" && is_array($ctab)) {
			$parts[$section][]=v3000CtabToV2000($ctab);
			$ctab=null;
			continue;
		}
		if (is_array($ctab)) {
			$ctab[]=$l;
		}
	}
	$out="\$RXN\n\n  VectorMol2 V3000\n\n".leftSpace(count($parts["REACTANT"]),3).leftSpace(count($parts["PRODUCT"]),3).(count($parts["AGENT"])?leftSpace(count($parts["AGENT"]),3):"")."\n";
	foreach (array_merge($parts["REACTANT"],$parts["PRODUCT"],$parts["AGENT"]) as $mol) {
		$out.="\$MOL\n".$mol;
	}
	return $out;
}
?>
