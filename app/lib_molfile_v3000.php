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
// on V2000 as before. What is stored is V2000 too (molfileForStorage): VectorMol 2 gets the drawing back as V3000 from
// its M  ZZE lines (lib/rxnfile.js toVectorMol2).
// - a multi-centre bond (a metal bonded to a star atom that lists end points, ENDPTS: a pi ligand) becomes what VectorMol 2
//   writes in V2000 ("classic", as lab journals have always held pi ligands), so that formula, SMILES, fingerprints and
//   the search for metal-organic fragments (lib_molecule_metalorg.php) see the same molecule from V2000 and V3000:
//   3 or more end points (Cp, arene, allyl): single bonds from the metal to each end point, single bonds within the
//   ligand, a doublet radical on an end point dropped; 3 end points X-C-C with O, N or S at one end (enolate, aza-allyl,
//   thioenolate): the sigma form, a single bond from the metal to the carbon end, X doubly bonded to the middle atom
//   (Pd-CH2-C(=O)OMe); 2 end points (olefin): no bond to the metal, the olefin as drawn;
//   the star atom goes. Only the pictures show the pi ligand as drawn (one bond to its middle, Cp with a circle): the
//   drawn bonds go along as M  ZZE lines into $molecule["display_bonds"], which nothing but the pictures uses
// - coordinative bonds (9) as "any" (8) and hydrogen bonds (10) left out, as in VectorMol 2's V2000; the picture keeps
//   hydrogen bonds (M  ZZE)
// - charges, radicals and isotopes as M  CHG, M  RAD, M  ISO; R# with its R-group number as M  RGP; other labels (M, ALK)
//   as C with the label as alias; superatoms (residues) as V2000 S-groups (STY SUP, SAL, SBL, SMT), other S-groups are
//   not taken over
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

// an eta3 ligand that is an open chain X-C-C with O, N or S at one end only (enolate, aza-allyl, thioenolate):
// array(X, middle, carbon end), otherwise null (allyl and everything else)
function v3000HeteroAllyl($ends,$atoms,$bonds) {
	if (count($ends)!=3) {
		return null;
	}
	$nbr=array_fill_keys($ends,array());
	foreach ($bonds as $b) {
		if (in_array($b[1],$ends) && in_array($b[2],$ends) && $b[1]!=$b[2]) {
			$nbr[$b[1]][]=$b[2];
			$nbr[$b[2]][]=$b[1];
		}
	}
	$mid=null;
	foreach ($ends as $e) {
		if (count(array_unique($nbr[$e]))==2) {
			$mid=$e;
		}
	}
	if ($mid===null) {
		return null;
	}
	$tips=array_values(array_diff($ends,array($mid)));
	if (count($tips)!=2 || in_array($tips[1],$nbr[$tips[0]])) { // a ring of three
		return null;
	}
	$het=function ($i) use ($atoms) { return in_array($atoms[$i][0]??"",array("O","N","S")); };
	if ($het($tips[0])==$het($tips[1])) {
		return null;
	}
	return $het($tips[0])?array($tips[0],$mid,$tips[1]):array($tips[1],$mid,$tips[0]);
}

// one connection table (the V30 lines from BEGIN CTAB to END CTAB) as a V2000 molfile
function v3000CtabToV2000($body,$title="") {
	$atoms=array(); // id => [symbol, x, y, z, map, kv]
	$bonds=array(); // [type, id1, id2, kv]
	$sups=array(); // superatoms (residues such as Ph, OMe): [label, atom ids]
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
		elseif ($block=="SGROUP" && count($f)>=2 && strtoupper($f[1])=="SUP") {
			$kv=v3000Keyed($f);
			$label=trim($kv["LABEL"]??"","\"");
			$ids=v3000List($kv["ATOMS"]??"");
			if ($label!=="" && count($ids)) {
				$sups[]=array(substr($label,0,30),$ids);
			}
		}
	}
	// multi-centre bonds as VectorMol 2 writes them in V2000 ("classic"), the star atom dropped
	// the picture keeps the drawing: its bonds go along as M  ZZE lines (id1, id2, order; 0 = to the metal), which only
	// the pictures read (lib_draw_molecule.php applyDisplayBonds)
	$drop=array();
	$extra=array();
	$display=array(); // [id1, id2, order]
	foreach ($bonds as $k => $b) {
		$ends=v3000List($b[3]["ENDPTS"]??"");
		if (count($ends)<2) {
			continue;
		}
		$star=(($atoms[$b[1]][0]??"")=="*")?$b[1]:$b[2];
		$metal=($star==$b[1])?$b[2]:$b[1];
		$drop[$star]=true;
		unset($bonds[$k]);
		$ends=array_values(array_filter(array_unique($ends),function($e) use ($atoms) { return isset($atoms[$e]); }));
		foreach ($ends as $e) {
			$display[]=array($metal,$e,0);
		}
		if (count($ends)<3) { // olefin: no bond to the metal
			continue;
		}
		$enolate=v3000HeteroAllyl($ends,$atoms,$bonds);
		if ($enolate) { // eta3 with O, N or S at one end: the sigma form, as VectorMol 2 writes it in V2000
			list($x,$mid,$c)=$enolate;
			foreach ($bonds as $j => $lb) {
				if (in_array($lb[1],$ends) && in_array($lb[2],$ends)) {
					$display[]=array($lb[1],$lb[2],($lb[0]==4?1.5:$lb[0]));
					$bonds[$j][0]=(in_array($x,array($lb[1],$lb[2]))?2:1); // M-C-C(=X)
					unset($bonds[$j][3]["CFG"]);
				}
			}
			foreach ($ends as $e) {
				if (intval($atoms[$e][5]["RAD"]??0)==2) {
					unset($atoms[$e][5]["RAD"]);
				}
			}
			$extra[]=array(1,$metal,$c,array());
			continue;
		}
		foreach ($bonds as $j => $lb) { // single bonds within the ligand
			if (in_array($lb[1],$ends) && in_array($lb[2],$ends)) {
				$display[]=array($lb[1],$lb[2],($lb[0]==4?1.5:$lb[0]));
				$bonds[$j][0]=1;
				unset($bonds[$j][3]["CFG"]);
			}
		}
		foreach ($ends as $e) {
			if (intval($atoms[$e][5]["RAD"]??0)==2) { // doublet radical at the end of an open ligand
				unset($atoms[$e][5]["RAD"]);
			}
			$extra[]=array(1,$metal,$e,array());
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
	$bondAtoms=array(); // V2000 atom numbers of each bond line, for the superatoms' crossing bonds
	foreach ($bonds as $b) {
		if (!isset($no[$b[1]]) || !isset($no[$b[2]])) {
			continue;
		}
		$type=($b[0]>=1 && $b[0]<=10)?$b[0]:8;
		if ($type==10) { // hydrogen bond: VectorMol 2 leaves it out of V2000, the picture keeps it
			$display[]=array($b[1],$b[2],0);
			continue;
		}
		if ($type==9) { // coordinative: "any" (8) as in VectorMol 2's V2000
			$type=8;
		}
		$stereo=0;
		$cfg=intval($b[3]["CFG"]??0);
		if ($type==1) {
			$stereo=($cfg==1?1:($cfg==3?6:($cfg==2?4:0)));
		}
		elseif ($type==2 && $cfg==2) {
			$stereo=3;
		}
		$bondLines[]=leftSpace($no[$b[1]],3).leftSpace($no[$b[2]],3).leftSpace($type,3).leftSpace($stereo,3)."  0  0  0";
		$bondAtoms[]=array($no[$b[1]],$no[$b[2]]);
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
	$out=array(substr($title,0,80),"  VectorMol2","",leftSpace($n,3).leftSpace(count($bondLines),3)."  0  0  0  0  0  0  0  0999 V2000");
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
	// superatoms as VectorMol 2 writes them in V2000 (STY, SAL, SBL, SMT), so the labels come back
	$supLines=array();
	$k=0;
	foreach ($sups as $sup) {
		$set=array();
		foreach ($sup[1] as $id) {
			if (isset($no[$id])) {
				$set[]=$no[$id];
			}
		}
		if (!count($set)) {
			continue;
		}
		$k++;
		$n=leftSpace($k,3);
		foreach (array_chunk($set,15) as $part) {
			$supLines[]="M  SAL ".$n.leftSpace(count($part),3).join("",array_map(function ($a) { return " ".leftSpace($a,3); },$part));
		}
		$cross=array();
		foreach ($bondAtoms as $j => $ba) {
			if (in_array($ba[0],$set)!=in_array($ba[1],$set)) {
				$cross[]=$j+1;
			}
		}
		if (count($cross)) {
			$supLines[]="M  SBL ".$n.leftSpace(count($cross),3).join("",array_map(function ($b) { return " ".leftSpace($b,3); },$cross));
		}
		$supLines[]="M  SMT ".$n." ".$sup[0];
	}
	for ($s=1;$s<=$k;$s+=8) {
		$line="M  STY".leftSpace(min(8,$k-$s+1),3);
		for ($t=$s;$t<$s+8 && $t<=$k;$t++) {
			$line.=" ".leftSpace($t,3)." SUP";
		}
		$out[]=$line;
	}
	$out=array_merge($out,$supLines);
	foreach ($display as $d) {
		if (isset($no[$d[0]]) && isset($no[$d[1]])) {
			$out[]="M  ZZE ".$no[$d[0]]." ".$no[$d[1]]." ".$d[2];
		}
	}
	$out[]="M  END";
	return join("\n",$out)."\n";
}

// what is stored: V3000 from an editor (VectorMol 2) as V2000, the drawing (pi ligands, coordinative and hydrogen bonds)
// in M  ZZE lines; the lab journal stays V2000 throughout. VectorMol 2 gets V3000 back (lib/rxnfile.js toVectorMol2),
// every other editor the V2000. Anything else is stored as it comes.
function molfileForStorage($str) {
	$str=removePipes($str);
	if (startswith($str,"\$RXN V3000")) {
		$v2000=rxnV3000ToV2000($str);
	}
	elseif (isV3000Molfile($str)) {
		$v2000=molV3000ToV2000($str);
	}
	else {
		return $str;
	}
	return ($v2000==="")?$str:$v2000; // more than 999 atoms: V2000 cannot hold it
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
	$out="\$RXN\n\n  VectorMol2\n\n".leftSpace(count($parts["REACTANT"]),3).leftSpace(count($parts["PRODUCT"]),3).(count($parts["AGENT"])?leftSpace(count($parts["AGENT"]),3):"")."\n";
	foreach (array_merge($parts["REACTANT"],$parts["PRODUCT"],$parts["AGENT"]) as $mol) {
		$out.="\$MOL\n".$mol;
	}
	return $out;
}
?>
