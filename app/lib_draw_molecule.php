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
require_once "lib_gd_common.php";
require_once "lib_molecule_geometry.php";
if (!defined("atom_font_scale")) { // set in lib_global_settings.php; installations with their own settings file keep working
	define("atom_font_scale",1.0);
}

function getReactionGif($reaction,$minX,$minY,$aspectRatio,$scale,$flags=0,$format=array("png") ) { // $flags: 1: Color, 2: Identifier, 4: stöchiometrische Koeff, 8: SVG
	global $fontsize,$fontname,$g_settings;
	$margin=struc_margin; //px
	$arrowlength=60*$scale;
	$plussize=7*$scale;
	
	$format_count=arrCount($format);
	if ($format_count==0) {
		return;
	}
	$retval=array_fill(0,$format_count,"");
	
	// bei $format_count==1 nur den String zurückgeben
	
	// see http://bugs.php.net/bug.php?id=12775
	//$reaction=unserialize(serialize($reaction)); // fix PHP Bug that leads to object corruption though passed byval
	// serialisierung erhält referenz von bondsFromNeighbours
	
	$reaction["reactants"]+=0;
	$reaction["products"]+=0;
	if (!arrCount($reaction["molecules"]) || ($reaction["reactants"]<1 && $reaction["products"]<1) || arrCount($reaction["molecules"])!=$reaction["reactants"]+$reaction["products"]) {
		foreach($format as $idx => $ext) {
			$retval[$idx]=getEmptyImage($ext);
		}
		if ($format_count==1) {
			return $retval[0];
		}
		return $retval;
	}
	
	// leere Teile herausnehmen, Zuordnung der Bezeichner und stöch Faktoren erhalten
	for ($a=arrCount($reaction["molecules"])-1;$a>=0;$a--) {
		if (arrCount($reaction["molecules"][$a]["atoms"])>0) {
			$atomsFound=true;
		}
		else {
			// rausnehmen
			array_splice($reaction["molecules"],$a,1);
			if (is_array($reaction["identifier"])) {
				array_splice($reaction["identifier"],$a,1);
			}
			if (is_array($reaction["stoch_coeff"])) {
				array_splice($reaction["stoch_coeff"],$a,1);
			}
			if ($a<$reaction["reactants"]) {
				$reaction["reactants"]--;
			}
			else {
				$reaction["products"]++;
			}
		}
	}
	
	if (!$atomsFound) {
		foreach($format as $idx => $ext) {
			$retval[$idx]=getEmptyImage($ext);
		}
		if ($format_count==1) {
			return $retval[0];
		}
		return $retval;
	}
	
	$reaction["molecules"]=array_values($reaction["molecules"]);
	if (is_array($reaction["identifier"]??null)) {
		$reaction["identifier"]=array_values($reaction["identifier"]);
	}
	if (is_array($reaction["stoch_coeff"]??null)) {
		$reaction["stoch_coeff"]=array_values($reaction["stoch_coeff"]);
	}
	
	// für alle Moleküle Dimensionen holen
	//~ $molscale=getMolscale($reaction);
	$molscale=1;
	//~ normaliseReaction($reaction); // can we save time here as normalisation is already done when reading the rxn?
	
	$totalHeight=$plussize;
	$totalWidth=0;
	$textHeight=0;
	$idHeight=0; // identifiers (A, B, 1): a strip at the bottom of the image
	$idBlock=0;
	$stoich_in_line=$g_settings["stoich_in_line"]??false;
	$contentWidth=0; // what the drawing loop below really uses, without the gaps
	$gapCount=0; // the loop adds $Xmargin after each molecule, arrow, plus and in-line coefficient
	for ($a=0;$a<arrCount($reaction["molecules"]);$a++) {
		$reaction["molecules"][$a]["dimensions"]=getMoleculeDimensions($reaction["molecules"][$a],$scale*$molscale,$margin);
		// print_r($reaction["molecules"][$a]["dimensions"]);
		if ($flags & 4) {
			list($stoichW,$stoichH)=getTextDimensions($reaction["stoch_coeff"][$a],atom_font_scale); // coefficients and identifiers as large as the atom symbols
			$textHeight=max($textHeight,$stoichH);
			if ($stoich_in_line && $stoichW>0) {
				$totalWidth+=$stoichW+$margin;
				$contentWidth+=$stoichW;
				$gapCount++;
			}
		}
		if ($flags & 2) { // identifier (A, B, 1) below the molecule: its height counts as well
			list($idW,$idH)=getTextDimensions(($reaction["identifier"][$a]??"")."",atom_font_scale);
			$idHeight=max($idHeight,$idH);
		}
		$totalWidth+=$reaction["molecules"][$a]["dimensions"][4];
		$totalHeight=max($totalHeight,$reaction["molecules"][$a]["dimensions"][5]);
		$contentWidth+=$reaction["molecules"][$a]["dimensions"][4];
		$gapCount++;
	}
	$plusCount=max(0,$reaction["reactants"]+$reaction["products"]-2);
	$contentWidth+=$arrowlength+$plusCount*$plussize;
	$gapCount+=1+$plusCount;
	
	if ($flags & 4 && !$stoich_in_line) {
		$totalHeight+=$textHeight+1.5*$margin;
	}
	
	$totalHeight+=2*$margin;
	$maxHeight=$totalHeight;
	if ($flags & 2) { // hier für Identifier Höhe hinzufügen
		$idBlock=$idHeight+4+2.7; // text, 4 px air above, baseline 2 pt above the bottom edge
		$totalHeight+=$idBlock;
	}
	$totalWidth+=(arrCount($reaction["molecules"])*2+1)*$margin+$arrowlength+$plussize*($reaction["reactants"]+$reaction["products"]-2); // Zwischenraum + Pfeil + Plus
	// echo "<br/>".$totalWidth." ".$totalHeight."<br/>";
	// ggf. zentrieren (dürfte in der Praxis kaum auftreten)
	$xOffset=0;
	$yOffset=0;
	if ($totalHeight<$minY) {
		$yOffset=($minY-$totalHeight)*0.5;
		$totalHeight=$minY;
	}
	// Gaps grow a little when there is room (at most 3x), the rest of the width stays free and the scheme is centred.
	// (Before, all free width went into the gaps, and widening for the aspect ratio left the scheme at the left.)
	$Xmargin=$margin;
	if ($minX>0 && $gapCount>0 && $contentWidth+$gapCount*$margin<$minX) {
		$Xmargin=min(3*$margin,($minX-$contentWidth)/$gapCount);
	}
	$usedWidth=$contentWidth+$gapCount*$Xmargin;
	$totalWidth=max($minX,$usedWidth+$margin);

	// Seitenverhältnis anpassen
	if ($aspectRatio==0 && $minX>0 && $minY>0) { // use minX,Y for aspect ratio
		$aspectRatio=$minX/$minY;
	}

	if ($aspectRatio>0) { // Höhe oder Breite vergrößern, um Seitenverhältnis zu erreichen
		if ($totalWidth/$totalHeight>$aspectRatio) {
			$totalHeight=$totalWidth/$aspectRatio;
		}
		else {
			$totalWidth=$aspectRatio*$totalHeight;
		}
	}
	$xOffset=max(0,0.5*($totalWidth-$usedWidth)); // centre horizontally
	
	foreach($format as $idx => $ext) {
		$xOffset_arr[$idx]=$xOffset; // byref!!
		$midY=0.5*($totalHeight-$idBlock); // molecules, arrow and plus: centred in the height above the identifier strip
		$retval[$idx]=imgcreate($totalWidth,$totalHeight,$ext);
		switch ($ext) {
		case "svg":
			$colorIndex[$idx]=getColorIndex($retval[$idx],$ext);
			$retval[$idx].=svg_header."<svg height=\"".$totalHeight."\" width=\"".$totalWidth."\" viewBox=\"0 0 ".$totalWidth." ".$totalHeight."\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\">
<script>
<![CDATA[
function followLink() {
	var url=document.defaultView.frameElement.getAttribute(\"href\");
	if (parent && url) {
		parent.location.href=url;
	}
}
]]>
</script><a xlink:href=\"javascript:followLink()\"><rect x=\"0\" y=\"0\" height=\"".$totalHeight."\" width=\"".$totalWidth."\" fill=".fixStr($colorIndex[$idx]["transparent"])."/>";
		break;
		case "png":
		case "gif":
			// Bild erzeugen
			$colorIndex[$idx]=getColorIndex($retval[$idx],$ext);
		break;
		}
		
		// Edukte reinmalen
		for ($a=0;$a<arrCount($reaction["molecules"]);$a++) {
			if ($a==$reaction["reactants"]) {
				paintArrowIntoImage(
					$retval[$idx],
					$xOffset_arr[$idx],
					$midY,
					$arrowlength,
					$Xmargin,
					$colorIndex[$idx]["black"],
					$ext
				); // ---> malen
			}
			elseif ($a!=0) {
				paintPlusIntoImage(
					$retval[$idx],
					$xOffset_arr[$idx],
					$midY,
					$plussize,
					$Xmargin,
					$colorIndex[$idx]["black"],
					$ext
				); // + malen
			}
			// hier den stöchiometrischen Koeffizienten für das nachfolgende Molekül zeichnen
			if ($flags & 4) {
				if ($stoich_in_line) {
					$xOffset_arr[$idx]+=$Xmargin;
					$stoichX=$xOffset_arr[$idx];
					$stoichY=$midY+0.5*$textHeight;
				}
				else {
					$stoichX=$xOffset_arr[$idx]+0.5*($reaction["molecules"][$a]["dimensions"][4]-$margin);
					$stoichY=$midY+0.5*$maxHeight-$margin;
				}
				paintStoichCoeff(
					$retval[$idx],
					$stoichX,
					$stoichY,
					$reaction["stoch_coeff"][$a],
					0,
					$colorIndex[$idx]["black"],
					$ext
				);
			}
			if ($flags & 2) { // hier den Identifier mittig unter das Molekül zeichnen
				list($idW,$idH)=getTextDimensions(($reaction["identifier"][$a]??"")."",atom_font_scale);
				drawText(
					$retval[$idx],
					$xOffset_arr[$idx]+0.5*$reaction["molecules"][$a]["dimensions"][4]-0.5*$idW, // centred under the molecule (was: starting at its middle)
					$totalHeight-2.7, // baseline 2 pt above the bottom edge
					$colorIndex[$idx]["black"],
					$reaction["identifier"][$a]??"",
					atom_font_scale,
					$ext
				);
			}
			paintMoleculeIntoImage(
				$retval[$idx],
				$colorIndex[$idx],
				$reaction["molecules"][$a],
				$xOffset_arr[$idx],
				$midY-0.5*$reaction["molecules"][$a]["dimensions"][5],
				$reaction["molecules"][$a]["dimensions"][0],
				$reaction["molecules"][$a]["dimensions"][3],
				$reaction["molecules"][$a]["dimensions"][4],
				$reaction["molecules"][$a]["dimensions"][5],
				$scale,
				$molscale,
				$margin,
				($flags & 1),
				$Xmargin,
				$ext
			);
			// echo $xOffset."<br/>";
		}
		
		switch ($ext) {
		case "svg":
			$retval[$idx].="</a></svg>";		
		break;
		default:
			// Bild erzeugen
			$retval[$idx]=getImage($retval[$idx],$colorIndex[$idx]["white"],$ext);
		}
	}
	
	// Bild zurückgeben
	if ($format_count==1) {
		return $retval[0];
	}
	return $retval;	
}

function formatStoichCoeff($stoich_coeff) {
	if ($stoich_coeff==1 || $stoich_coeff=="") {
		return "";
	}
	return roundLJ($stoich_coeff);
}

function paintStoichCoeff(& $im,& $xOffset,$yOffset,$stoich_coeff,$margin,$color,$format="png") {
	$stoich_coeff=formatStoichCoeff($stoich_coeff);
	$dimensions=drawText($im,$xOffset,$yOffset,$color,$stoich_coeff,atom_font_scale,$format);
	$xOffset+=abs(($dimensions[2]??0)-$dimensions[0])+$margin;
}

function paintPlusIntoImage(& $im,& $xOffset,$yOffset,$plussize,$margin,$color,$format="png") {
	// Standard: 10x10 px, mittig zu yOffset und links von xOffset; drawn as thin as the bonds
	$xMiddle=$xOffset+0.5*$plussize;
	$arm=0.5*$plussize;
	imgline($im,$xMiddle,$yOffset-$arm,$xMiddle,$yOffset+$arm,$color,1,$format); // |
	imgline($im,$xMiddle-$arm,$yOffset,$xMiddle+$arm,$yOffset,$color,1,$format); // -
	$xOffset+=$plussize+$margin;
}

function paintArrowIntoImage(& $im,& $xOffset,$yOffset,$arrowlength,$margin,$color,$format="png") {
	// Standard: 40x10 px, mittig zu yOffset und links von xOffset; thin shaft as the bonds, small filled head
	$xEnd=$xOffset+$arrowlength;
	$headLength=min(10,0.18*$arrowlength);
	$headHalfWidth=0.38*$headLength;

	imgline($im,$xOffset,$yOffset,$xEnd-0.6*$headLength,$yOffset,$color,1,$format); // ----
	imgfilledpolygon($im,array(
		$xEnd,$yOffset,
		$xEnd-$headLength,$yOffset-$headHalfWidth,
		$xEnd-0.75*$headLength,$yOffset, // slightly swept back, like the arrows of VectorMol 2
		$xEnd-$headLength,$yOffset+$headHalfWidth,
	),$color,$format); // >

	$xOffset=$xEnd+$margin;
}

function getMoleculeGif($molecule,$minX=400,$minY=300,$aspectRatio=1.33,$scale=1,$color=true,$format=array("png") ) {
	$format_count=arrCount($format);
	if ($format_count==0) {
		return;
	}
	$retval=array_fill(0,$format_count,"");
	
	// bei $format_count==1 nur den String zurückgeben
	
	foreach($format as $idx => $ext) {
		switch ($ext) {
		case "svg":
			$retval[$idx].=svg_header;
		break;
		}
	}
	
	// see http://bugs.php.net/bug.php?id=12775
	//$molecule=unserialize(serialize($molecule)); // fix PHP Bug that leads to object corruption though passed byval
	// serialisierung erhält referenz von bondsFromNeighbours
	
	$margin=7; //px
	if (!arrCount($molecule["atoms"]??null)) {
		foreach($format as $idx => $ext) {
			$retval[$idx]=getEmptyImage($ext);
		}
		if ($format_count==1) {
			return $retval[0];
		}
		return $retval;
	}
	
	//~ echo "<table valign=top><tbody><tr><td valign=top><pre>";
	//~ print_r($molecule);
	//~ echo "</pre></td><td valign=top><pre>";
	
	if (!($molecule["has_transition_metal"]??false)) { // not for transition metal complexes as they might look BS
		optimiseMoleculeParts($molecule); // es werden keine Bindungslängen verändert!!
	}
	
	//~ print_r($molecule);
	//~ echo "</pre></td></tr></tbody></table>";
	
	$molscale=getMolscale($molecule);
	//~ print_r(getMoleculeDimensions($molecule,$scale*$molscale,$margin));
	//~ die($molscale."X".$margin);
	
	// Dimensionen holen
	list($xMin,$yMin,$xMax,$yMax,$iWidth,$iHeight)=getMoleculeDimensions($molecule,$scale*$molscale,$margin);
	// kleine Moleküle zentrieren
	$xOffset=0;
	$yOffset=0;
	if ($iHeight<$minY) {
		$yOffset=($minY-$iHeight)*0.5;
		$iHeight=$minY;
	}
	if ($iWidth<$minX) {
		$xOffset=($minX-$iWidth)*0.5;
		$iWidth=$minX;
	}
	// Skalierungsfaktoren festlegen, damit es paßt
	// Vorsicht, minX/minY nicht mit xMin,yMin verwechseln
	if ($aspectRatio==0 && $minX>0 && $minY>0) { // use minX,Y for aspect ratio
		$aspectRatio=$minX/$minY;
	}
	
	if ($aspectRatio>0) { // Höhe oder Breite vergrößern, um Seitenverhältnis zu erreichen
		if ($iWidth/$iHeight>$aspectRatio) {
			$iHeight=$iWidth/$aspectRatio;
		}
		else {
			$iWidth=$aspectRatio*$iHeight;
		}
	}
	
	foreach($format as $idx => $ext) {
		$xOffset_arr[$idx]=$xOffset; // byref
		$retval[$idx]=imgcreate($iWidth,$iHeight,$ext);
		
		switch ($ext) {
		case "svg":
			$colorIndex[$idx]=getColorIndex($retval[$idx],$ext);
			$retval[$idx].="<svg height=\"".$iHeight."\" width=\"".$iWidth."\" viewBox=\"0 0 ".$iWidth." ".$iHeight."\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\">
<script>
<![CDATA[
function followLink() {
	var url=document.defaultView.frameElement.getAttribute(\"href\");
	if (parent && url) {
		parent.location.href=url;
	}
}
]]>
</script><a xlink:href=\"javascript:followLink()\"><rect x=\"0\" y=\"0\" height=\"".$iHeight."\" width=\"".$iWidth."\" fill=".fixStr($colorIndex[$idx]["transparent"])."/>";
		break;
		case "png":
		case "gif":
			// Bild erzeugen
			$colorIndex[$idx]=getColorIndex($retval[$idx],$ext);
		break;
		}
		
		
		paintMoleculeIntoImage($retval[$idx],$colorIndex[$idx],$molecule,$xOffset_arr[$idx],$yOffset,$xMin,$yMax,$iWidth,$iHeight,$scale,$molscale,$margin,$color,0,$ext);
		
		switch ($ext) {
		case "svg":
			$retval[$idx].="</a></svg>";		
		break;
		default:
			// Bild erzeugen
			$retval[$idx]=getImage($retval[$idx],$colorIndex[$idx]["white"],$ext);
		}
	}
	
	if ($format_count==1) {
		return $retval[0];
	}
	return $retval;	
}

function getImage($im,$colortransparent,$format) {
	imagecolortransparent($im,$colortransparent);
	ob_start();
	switch ($format) {
	case "gif":
		ImageGif($im);
	break;
	case "png":
		ImagePng($im);
	break;
	}
	return ob_get_clean();
}

// Element colours as in VectorMol 2 (src/main.ts ELEMENT_COLOURS), so the lab journal shows structures like its editor.
function getAtomColourTable() {
	return array(
		"N" => "#2A4DB3", "O" => "#CC2E2E", "S" => "#9A6A00", "P" => "#C25E12",
		"F" => "#2A8358", "Cl" => "#2A8358", "Br" => "#A04722", "I" => "#8E1F95",
		"B" => "#B5506B", "Si" => "#8A6A35",
	);
}

// reuses a colour already in a palette image (GIF: 256 entries, a reaction paints many molecules into one image)
function atomColourAlloc(& $im,$hex,$format) {
	$r=hexdec(substr($hex,1,2));
	$g=hexdec(substr($hex,3,2));
	$b=hexdec(substr($hex,5,2));
	if ($format=="png" || $format=="gif") {
		$existing=imagecolorexact($im,$r,$g,$b);
		if ($existing!=-1) {
			return $existing;
		}
	}
	return colorAlloc($im,$r,$g,$b,$format);
}

// Metal complexes as VectorMol 2 writes them, drawn as chemists draw them (and as VectorMol 2 shows them). Only for the
// picture: the molecule's chemistry (formula, SMILES, search) is not touched.
// VectorMol 2 (src/mdl.ts coordinate) writes a metal's coordinative bonds with type 8 (here bond order 0, so that the
// hydrogens come out right): to each atom of a pi ligand (allyl, Cp, arene, diene, olefin), and to a donor (PPh3, CO,
// pyridine); an allyl alternates and has a radical on its end, CO is C-#O+, a carbene has its free pair (singlet).
// Older structures (VectorMol 1: plain single bonds to the metal) have no bonds of order 0 and stay as they were.
// Sets on the molecule (a copy, from paintMoleculeIntoImage): "oe_hide" on bonds not drawn, "oe_plain" on bonds drawn as
// a plain line; returns what is drawn in addition (molfile coordinates): lines to the middle of a pi ligand, the arc
// across an allyl group, the circle (an ellipse for a ring drawn in perspective) of an aromatic ring.
// pi ligands from V3000 (lib_molfile_v3000.php): the molecule is read as V2000 lab journals hold them (single bonds from
// the metal to each atom of the ligand, an olefin without bond), the picture shows the drawing: the bonds to the metal
// coordinative (order 0, drawn by prepareComplexDisplay as one bond to the ligand's middle), the ligand's own bonds as drawn
function applyDisplayBonds(& $molecule) {
	foreach (($molecule["display_bonds"]??array()) as $d) {
		list($a1,$a2,$order)=$d;
		$found=false;
		for ($k=0,$kMax=arrCount($molecule[BONDS]);$k<$kMax;$k++) {
			$b=& $molecule[BONDS][$k];
			if (($b[ATOM1]==$a1 && $b[ATOM2]==$a2) || ($b[ATOM1]==$a2 && $b[ATOM2]==$a1)) {
				$b[ORIG_BOND_ORDER]=$order;
				$b[BOND_ORDER]=$order;
				$b[STEREO]=0;
				$found=true;
			}
			unset($b);
		}
		if (!$found && isset($molecule["atoms"][$a1]) && isset($molecule["atoms"][$a2])) {
			$molecule[BONDS][]=array(
				BOND_NO => arrCount($molecule[BONDS]),
				ATOM1 => $a1,
				ATOM2 => $a2,
				BOND_ORDER => $order,
				ORIG_BOND_ORDER => $order,
				STEREO => 0,
			);
		}
	}
}

// Superatoms (SUP) with more than one bond leaving them, as VectorMol 2 writes them; lib_molfile.php puts every atom
// with such a bond onto the group's middle, the label on the first:
// - a chelating ligand (two donors, not bonded to each other, on one metal: P^N): the donors stay where they are, the
//   rest is hidden, an arc from donor to donor bulges away from the metal with the label beyond it (as VectorMol 2
//   draws it, src/core/draw.ts);
// - a pi ligand or any group whose bonds all go to one atom (an eta3 allyl as R): the label alone on the middle, one
//   bond to that atom;
// - a group in a chain (bonds to different atoms): the label on the middle with each bond to it, none between the
//   group's own atoms.
function prepareGroupDisplay(& $molecule) {
	$extras=array();
	$atoms=& $molecule["atoms"];
	$bonds=& $molecule[BONDS];
	foreach (($molecule[GROUPS]??array()) as $group) {
		$rep=array_values(array_unique($group["repres_atoms"]??array()));
		if (($group[GROUP_TYPE]??"")!="SUP" || ($group[EXPAND]??false) || count($rep)<2 || !is_array($group["atoms"]??null)) {
			continue;
		}
		$in=array_flip($group["atoms"]);
		$outside=array();
		$between=array(); // bonds between the representing atoms
		for ($k=0,$kMax=arrCount($bonds);$k<$kMax;$k++) {
			$a1=$bonds[$k][ATOM1];
			$a2=$bonds[$k][ATOM2];
			if (isset($in[$a1])!=isset($in[$a2])) {
				$outside[ isset($in[$a1])?$a2:$a1 ]=true;
			}
			elseif (isset($in[$a1]) && in_array($a1,$rep) && in_array($a2,$rep)) {
				$between[]=$k;
			}
		}
		$label="";
		foreach ($rep as $i) {
			if (!empty($atoms[$i][GROUP_TEXT])) {
				$label=$atoms[$i][GROUP_TEXT];
			}
		}
		if (count($outside)==1 && count($rep)==2 && !count($between)) { // a chelating ligand
			$metal=key($outside);
			foreach ($group["atoms"] as $i) {
				$atoms[$i][HIDE]=true;
			}
			foreach ($rep as $i) {
				$atoms[$i][HIDE]=false;
				unset($atoms[$i][GROUP_TEXT],$atoms[$i]["t_x"],$atoms[$i]["t_y"]);
			}
			$p=array($atoms[$rep[0]]["x"],$atoms[$rep[0]]["y"]);
			$q=array($atoms[$rep[1]]["x"],$atoms[$rep[1]]["y"]);
			$full=hypot($q[0]-$p[0],$q[1]-$p[1]);
			if ($full<1e-6) {
				continue;
			}
			$nn=array(-($q[1]-$p[1])/$full,($q[0]-$p[0])/$full);
			$m=array($atoms[$metal]["x"]+($atoms[$metal]["t_x"]??0),$atoms[$metal]["y"]+($atoms[$metal]["t_y"]??0));
			$side=($nn[0]*($m[0]-$p[0])+$nn[1]*($m[1]-$p[1])>0)?-1:1;
			$mid=array(($p[0]+$q[0])/2,($p[1]+$q[1])/2);
			$ctrl=array($mid[0]+$nn[0]*$side*$full*0.9,$mid[1]+$nn[1]*$side*$full*0.9);
			$extras[]=array("arc",$p,$ctrl,$q,0.16,0.84); // off the donors' symbols
			if ($label!=="") {
				$extras[]=array("text",$mid[0]+$nn[0]*$side*$full*0.75,$mid[1]+$nn[1]*$side*$full*0.75,$label);
			}
			continue;
		}
		foreach ($between as $k) {
			$bonds[$k]["oe_hide"]=true;
		}
		if (count($outside)==1) { // all bonds to one atom: one label, one bond
			$first=null;
			foreach ($rep as $i) {
				if (!empty($atoms[$i][GROUP_TEXT])) {
					$first=$i;
				}
			}
			if ($first===null) {
				$first=$rep[0];
			}
			foreach ($rep as $i) {
				if ($i!=$first) {
					$atoms[$i][HIDE]=true;
				}
			}
			$atoms[$first]["oe_group"]=true; // a plain bond to the metal (prepareComplexDisplay)
		}
	}
	return $extras;
}

function prepareComplexDisplay(& $molecule) {
	$extras=array();
	$n=arrCount($molecule["atoms"]??null);
	if (!$n) {
		return $extras;
	}
	$atoms=& $molecule["atoms"];
	$bonds=& $molecule[BONDS];
	$nonmetals=getNonmetals();
	$isMetal=array();
	for ($i=0;$i<$n;$i++) {
		$s=$atoms[$i][ATOMIC_SYMBOL]??"";
		$isMetal[$i]=($s!="" && $s!="*" && !in_array($s,$nonmetals));
	}
	$order=function ($k) use (& $bonds) { return $bonds[$k][ORIG_BOND_ORDER]??1; };
	$xy=function ($i) use (& $atoms) { return array($atoms[$i]["x"]+($atoms[$i]["t_x"]??0),$atoms[$i]["y"]+($atoms[$i]["t_y"]??0)); };
	$centroid=function ($ids) use ($xy) {
		$x=$y=0;
		foreach ($ids as $i) { list($ax,$ay)=$xy($i); $x+=$ax; $y+=$ay; }
		return array($x/count($ids),$y/count($ids));
	};

	// aromatic rings (type 4, e.g. Cp and arene ligands): single lines and a circle (ellipse) inside a simple ring
	$adjAr=array();
	for ($k=0,$kMax=arrCount($bonds);$k<$kMax;$k++) {
		if ($order($k)==1.5) {
			$adjAr[ $bonds[$k][ATOM1] ][]=$bonds[$k][ATOM2];
			$adjAr[ $bonds[$k][ATOM2] ][]=$bonds[$k][ATOM1];
		}
	}
	$seen=array();
	foreach (array_keys($adjAr) as $start) {
		if (isset($seen[$start])) {
			continue;
		}
		$group=array($start);
		$seen[$start]=true;
		for ($g=0;$g<count($group);$g++) {
			foreach ($adjAr[ $group[$g] ] as $j) {
				if (!isset($seen[$j])) { $seen[$j]=true; $group[]=$j; }
			}
		}
		$simple=(count($group)>=3);
		foreach ($group as $i) {
			if (count($adjAr[$i])!=2) { $simple=false; }
		}
		if ($simple) {
			// the ring's own shape: a Cp ring drawn in perspective (flattened) gets a flattened circle, an ellipse along
			// the ring's axes (for a regular ring the spread of its atoms along any axis is r²/2, so the axes are
			// sqrt(2·spread)), 0.55 of the way to the atoms as for a circle
			list($cx,$cy)=$centroid($group);
			$sxx=$syy=$sxy=0;
			foreach ($group as $i) {
				list($ax,$ay)=$xy($i);
				$sxx+=($ax-$cx)*($ax-$cx);
				$syy+=($ay-$cy)*($ay-$cy);
				$sxy+=($ax-$cx)*($ay-$cy);
			}
			$cnt=count($group);
			$sxx/=$cnt;
			$syy/=$cnt;
			$sxy/=$cnt;
			$mean=($sxx+$syy)/2;
			$diff=sqrt((($sxx-$syy)/2)**2+$sxy**2);
			$extras[]=array("ellipse",$cx,$cy,0.55*sqrt(2*($mean+$diff)),0.55*sqrt(2*max(0,$mean-$diff)),0.5*atan2(2*$sxy,$sxx-$syy));
		}
	}

	// bonds between non-metals (the ligands' own bonds)
	$adj=array();
	for ($k=0,$kMax=arrCount($bonds);$k<$kMax;$k++) {
		$a1=$bonds[$k][ATOM1];
		$a2=$bonds[$k][ATOM2];
		if (!$isMetal[$a1] && !$isMetal[$a2] && $order($k)>0) {
			$adj[$a1][$a2]=$k;
			$adj[$a2][$a1]=$k;
		}
	}
	for ($m=0;$m<$n;$m++) {
		if (!$isMetal[$m]) {
			continue;
		}
		// the metal's coordinative bonds (order 0) to non-metals
		$ligBond=array();
		for ($k=0,$kMax=arrCount($bonds);$k<$kMax;$k++) {
			if ($order($k)!=0) {
				continue;
			}
			$other=($bonds[$k][ATOM1]==$m)?$bonds[$k][ATOM2]:(($bonds[$k][ATOM2]==$m)?$bonds[$k][ATOM1]:null);
			if ($other===null || $isMetal[$other]) {
				continue;
			}
			if (($atoms[$other][HIDE]??false) || ($atoms[$other]["oe_group"]??false)) { // a superatom (prepareGroupDisplay)
				$bonds[$k]["oe_plain"]=true;
				continue;
			}
			$ligBond[$other]=$k;
		}
		list($mx,$my)=$xy($m);
		$done=array();
		foreach (array_keys($ligBond) as $s) {
			if (isset($done[$s])) {
				continue;
			}
			// the ligand atoms bonded to this metal and to one another: one pi ligand, or a single donor atom
			$group=array($s);
			$done[$s]=true;
			for ($g=0;$g<count($group);$g++) {
				foreach (($adj[ $group[$g] ]??array()) as $j => $k) {
					if (isset($ligBond[$j]) && !isset($done[$j])) { $done[$j]=true; $group[]=$j; }
				}
			}
			$inGroup=array_flip($group);
			$inner=array();
			$degree=array_fill_keys($group,0);
			foreach ($group as $i) {
				foreach (($adj[$i]??array()) as $j => $k) {
					if (isset($inGroup[$j]) && $i<$j) { $inner[]=$k; $degree[$i]++; $degree[$j]++; }
				}
			}
			$size=count($group);
			$olefin=($size==2 && count($inner)==1 && $order($inner[0])>=2);
			if ($size<3 && !$olefin) { // donors (PPh3, CO, pyridine, a bridging halide): ordinary bonds
				foreach ($group as $i) {
					$bonds[ $ligBond[$i] ]["oe_plain"]=true;
					if (($atoms[$i][ATOMIC_SYMBOL]??"")!="C") {
						continue;
					}
					if (($atoms[$i][ORIG_RADICAL]??0)==1) { // carbene: its free pair is written as singlet
						$atoms[$i][ORIG_RADICAL]=0;
					}
					if (($atoms[$i][ORIG_CHARGE]??0)==-1) { // CO: C-#O+ is drawn as C#O
						foreach (($adj[$i]??array()) as $j => $k) {
							if (($atoms[$j][ATOMIC_SYMBOL]??"")=="O" && ($atoms[$j][ORIG_CHARGE]??0)==1 && $order($k)==3) {
								$atoms[$i][ORIG_CHARGE]=0;
								$atoms[$j][ORIG_CHARGE]=0;
							}
						}
					}
				}
				continue;
			}
			// a pi ligand: no bond to each atom, one to its middle
			foreach ($group as $i) {
				$bonds[ $ligBond[$i] ]["oe_hide"]=true;
			}
			$ring=($size>=3 && count($inner)==$size && min($degree)==2 && max($degree)==2);
			$path=null;
			if (!$ring && count($inner)==$size-1 && max($degree)<=2) { // an open chain, in order from one end
				$path=array(array_search(1,$degree));
				while (count($path)<$size) {
					$i=end($path);
					$next=null;
					foreach (($adj[$i]??array()) as $j => $k) {
						if (isset($inGroup[$j]) && !in_array($j,$path)) { $next=$j; break; }
					}
					if ($next===null) { break; }
					$path[]=$next;
				}
				if (count($path)!=$size) {
					$path=null;
				}
			}
			if ($path && $size>=3 && $size%2==1) { // allyl, pentadienyl: single bonds, the arc across, no radical on the end
				foreach ($inner as $k) {
					$bonds[$k][ORIG_BOND_ORDER]=1;
					$bonds[$k][STEREO]=0;
				}
				foreach ($group as $i) {
					if (($atoms[$i][ORIG_RADICAL]??0)==2) {
						$atoms[$i][ORIG_RADICAL]=0;
					}
				}
				// as VectorMol 2 draws it (src/mdl.ts allylArc)
				$a=$xy($path[0]);
				$c=$xy(end($path));
				$b=$xy($path[($size-1)/2]);
				$ends=array(($a[0]+$c[0])/2,($a[1]+$c[1])/2);
				$mid=array($b[0]+0.6*($ends[0]-$b[0]),$b[1]+0.6*($ends[1]-$b[1]));
				$from=array($a[0]+0.22*($mid[0]-$a[0]),$a[1]+0.22*($mid[1]-$a[1]));
				$to=array($c[0]+0.22*($mid[0]-$c[0]),$c[1]+0.22*($mid[1]-$c[1]));
				$control=array(2*$mid[0]-($from[0]+$to[0])/2,2*$mid[1]-($from[1]+$to[1])/2);
				$extras[]=array("arc",$from,$control,$to);
				$extras[]=array("line",$mx,$my,$mid[0],$mid[1]);
			}
			elseif ($path && $size>=4) { // diene: a bond to the middle of each double bond
				for ($p=0;$p+1<$size;$p+=2) {
					list($ax,$ay)=$xy($path[$p]);
					list($bx,$by)=$xy($path[$p+1]);
					$extras[]=array("line",$mx,$my,($ax+$bx)/2,($ay+$by)/2);
				}
			}
			else { // ring, olefin, other: a bond to the middle
				list($cx,$cy)=$centroid($group);
				$extras[]=array("line",$mx,$my,$cx,$cy);
			}
		}
	}
	return $extras;
}

function drawComplexExtras(& $im,$extras,$xm,$xb,$ym,$yb,$black,$scale,$format) {
	$px=function ($x,$y) use ($xm,$xb,$ym,$yb) { return array($xm*$x+$xb,$ym*$y+$yb); };
	foreach ($extras as $e) {
		switch ($e[0]) {
		case "line":
			list($x1,$y1)=$px($e[1],$e[2]);
			list($x2,$y2)=$px($e[3],$e[4]);
			drawSingleBond($im,$x1,$y1,$x2,$y2,$black,$scale,$format);
		break;
		case "arc": // quadratic curve from, control, to (and the part of it drawn, t from…to)
			$prev=null;
			$t0=$e[4]??0;
			$t1=$e[5]??1;
			for ($t=0;$t<=16;$t++) {
				$u=$t0+($t1-$t0)*$t/16;
				$x=(1-$u)*(1-$u)*$e[1][0]+2*(1-$u)*$u*$e[2][0]+$u*$u*$e[3][0];
				$y=(1-$u)*(1-$u)*$e[1][1]+2*(1-$u)*$u*$e[2][1]+$u*$u*$e[3][1];
				$p=$px($x,$y);
				if ($prev) {
					@imgline($im,$prev[0],$prev[1],$p[0],$p[1],$black,1,$format);
				}
				$prev=$p;
			}
		break;
		case "text": // a superatom's label, centred
			list($x,$y)=$px($e[1],$e[2]);
			drawTextWithBG($im,$x,$y,$e[3],$black,5,null,atom_font_scale,$format);
		break;
		case "ellipse": // centre, semi-axes, angle of the first axis
			$prev=null;
			for ($t=0;$t<=36;$t++) {
				$u=$t*M_PI/18;
				$p=$px($e[1]+$e[3]*cos($e[5])*cos($u)-$e[4]*sin($e[5])*sin($u),$e[2]+$e[3]*sin($e[5])*cos($u)+$e[4]*cos($e[5])*sin($u));
				if ($prev) {
					@imgline($im,$prev[0],$prev[1],$p[0],$p[1],$black,1,$format);
				}
				$prev=$p;
			}
		break;
		}
	}
}

// where the implicit H of a labelled atom go, as in IUPAC 2008 (Brecher) and ChemDraw: right by default, left when the
// bonds go only to the right, above or below when bonds go both left and right (e.g. the NH of carbazole: H below)
function getHydrogenSide(& $molecule,$a) {
	$atom=$molecule["atoms"][$a];
	$hasLeft=false;
	$hasRight=false;
	$sumY=0;
	foreach ($atom[NEIGHBOURS]??array() as $b) {
		$dx=$molecule["atoms"][$b]["x"]-$atom["x"];
		$dy=$molecule["atoms"][$b]["y"]-$atom["y"];
		$len=hypot($dx,$dy);
		if ($len==0) {
			continue;
		}
		if ($dx/$len>0.3) {
			$hasRight=true;
		}
		elseif ($dx/$len<-0.3) {
			$hasLeft=true;
		}
		$sumY+=$dy/$len;
	}
	if (!$hasRight) {
		return "right";
	}
	if (!$hasLeft) {
		return "left";
	}
	if (abs($sumY)<0.3) { // bonds all around: keep the default
		return "right";
	}
	return $sumY>0?"below":"above"; // molfile y points up
}

function getNonmetals() { // everything else in the periodic table is drawn violet, as in VectorMol 2
	return array("H","D","T","He","B","C","N","O","F","Ne","Si","P","S","Cl","Ar","Ge","As","Se","Br","Kr","Sb","Te","I","Xe","At","Rn");
}

function getChargeText($charge) {
	if ($charge==1) { // Ladungssymbol => sup
		return "+";
	}
	elseif ($charge==-1) { // Ladungssymbol => sup
		return "-";
	}
	elseif ($charge>1) { // Ladungssymbol => sup
		return $charge."+";
	}
	elseif ($charge<-1) { // Ladungssymbol => sup
		return (-$charge)."-";
	}
}

function paintMoleculeIntoImage(& $im,& $colorIndex,$molecule,& $xOffset,$yOffset,$xMin,$yMax,$iWidth,$iHeight,$scale,$molscale,$margin,$color,$Xmargin=0,$format="png") { // malt molekül in GIF
	// xOffset wird automatisch um iWidth und margin erhöht
	// xyOffset: Verschiebung des Starts, px
	// xMin yMax: niedrigste x/höchste y-Koordinate im Molekül (Zahlen im Molfile)
	// iW/H: Breite/Höhe in px
	// scale: vom Benutzer gesetzter Skalierungsfaktor
	// molscale: Normierungsfaktor, aus mittlerer Bindungslänge berechnet
	// margin: Rand, px
	// color: bool
	// Xmargin: zusätzlicher Inkrement für xOffset
	global $fontsize,$fontname;
	// Farben init
	
	// the bonds are shared with the caller's molecule through the references in bondsFromNeighbours (a copied array keeps
	// them): own copies first, so that the changes for the picture stay in the picture
	$ownBonds=array();
	foreach (($molecule[BONDS]??array()) as $k => $bond) {
		$ownBonds[$k]=$bond;
	}
	unset($molecule[BONDS],$molecule["bondsFromNeighbours"]);
	$molecule[BONDS]=$ownBonds;
	applyDisplayBonds($molecule); // pi ligands from V3000 as drawn
	renewBondsFromNeighbours($molecule);

	transformMoleculeForDisplay($molecule);
	$groupExtras=prepareGroupDisplay($molecule); // superatoms with more than one bond leaving them
	$complexExtras=array_merge($groupExtras,prepareComplexDisplay($molecule)); // metal complexes from VectorMol 2, aromatic rings

	$sup_px=round(4*atom_font_scale/font_scale); // super-/subscript offsets grow with the atom symbols
	$sub_px=round(4*atom_font_scale/font_scale);
	$right_text=2;
	$att_radius=5;
	
	// x(img)=xm*x(mol)+xb
	// y(img)=ym*y(mol)+yb
	$xm=$scale*$molscale;
	$xb=$margin+$xOffset-$xMin*$xm;
	$ym=-1*$scale*$molscale;
	$yb=$margin+$yOffset-$yMax*$ym;
	
	// bindungsgerüst zeichnen
	for ($a=0;$a<arrCount($molecule[BONDS]??null);$a++) {
		$atom1=& $molecule[BONDS][$a][ATOM1];
		$atom2=& $molecule[BONDS][$a][ATOM2];
		if (($molecule["atoms"][$atom1][HIDE]??false) || ($molecule["atoms"][$atom2][HIDE]??false) || ($molecule[BONDS][$a]["oe_hide"]??false)) {
			continue;
		}

		$ax1=$molecule["atoms"][$atom1]["x"]+($molecule["atoms"][$atom1]["t_x"]??0);
		$ay1=$molecule["atoms"][$atom1]["y"]+($molecule["atoms"][$atom1]["t_y"]??0);
		$ax2=$molecule["atoms"][$atom2]["x"]+($molecule["atoms"][$atom2]["t_x"]??0);
		$ay2=$molecule["atoms"][$atom2]["y"]+($molecule["atoms"][$atom2]["t_y"]??0);
		$x1=$xm*$ax1+$xb;
		$y1=$ym*$ay1+$yb;
		$x2=$xm*$ax2+$xb;
		$y2=$ym*$ay2+$yb;
		
		switch($molecule[BONDS][$a][ORIG_BOND_ORDER]??1) {
		case 0: // "any" bond (molfile type 8, also 9 and 10): no valence, but shown; a metal's donor bond as a plain line
			if ($molecule[BONDS][$a]["oe_plain"]??false) {
				drawSingleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
			}
			else {
				drawDashedBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
			}
		break;
		case 1.5: // aromatic (type 4): a line, the ring gets its circle (prepareComplexDisplay)
			drawSingleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
		break;
		case 1:
			switch($molecule[BONDS][$a][STEREO]) {
			case 1: // up
				drawUpLine($im,$x1,$y1,$x2,$y2,$colorIndex["black"],2*$scale,$format);			
			break;
			case 4: // undefined
				drawEitherLine($im,$x1,$y1,$x2,$y2,$colorIndex["black"],2*$scale,$format);			
			break;
			case 6: // down
				drawDownLine($im,$x1,$y1,$x2,$y2,$colorIndex["black"],2*$scale,$format);
			break;
			default:
				drawSingleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
			}
		break;
		case 2:
			unset($smallestRing);
			unset($maxPrio);
			unset($refPointX);
			unset($refPointY);
			unset($count);
			
			$refPointX=$refPointY=null;
			$neighbours1=arrCount($molecule["atoms"][$atom1][NEIGHBOURS]);
			$neighbours2=arrCount($molecule["atoms"][$atom2][NEIGHBOURS]);
			if (($neighbours1==1 && $neighbours2>=3) || ($neighbours1>=3 && $neighbours2==1) || ($molecule["atoms"][$atom1][IS_CUMULENE]??false) || ($molecule["atoms"][$atom2][IS_CUMULENE]??false)) { // also P / S
				// symmetric double bond, do nothing
			}
			else {
				// von den kleinen zu den großen Ringen arbeiten, Aromaten bevorzugen (-0.5)
				for ($b=0;$b<arrCount($molecule[BONDS][$a][RINGS]??null);$b++) {
					$ring_no=$molecule[BONDS][$a][RINGS][$b];
					$thisPrio=$molecule[RINGS][$ring_no]["size"]-($molecule[RINGS][$ring_no]["ar"]?0.5:0);
					if (!isset($maxPrio) || $thisPrio<$maxPrio) {
						$maxPrio=$thisPrio;
						$smallestRing=$ring_no;
					}
				}
				if (isset($maxPrio)) { // Ring gefunden
					$refPointX=$molecule[RINGS][$smallestRing]["x"];
					$refPointY=$molecule[RINGS][$smallestRing]["y"];
				}
				else { // Substituenten
					$refPointX=$refPointY=0.0;
					$count=0;
					for ($b=0;$b<$neighbours1;$b++) {
						$atom_no=$molecule["atoms"][$atom1][NEIGHBOURS][$b];
						if ($atom_no!=$atom2) {
							$refPointX+=$molecule["atoms"][$atom_no]["x"];
							$refPointY+=$molecule["atoms"][$atom_no]["y"];
							$count++;
						}
					}
					//~ echo "D";
					for ($b=0;$b<$neighbours2;$b++) {
						$atom_no=$molecule["atoms"][$atom2][NEIGHBOURS][$b];
						if ($atom_no!=$atom1) {
							$refPointX+=$molecule["atoms"][$atom_no]["x"];
							$refPointY+=$molecule["atoms"][$atom_no]["y"];
							$count++;
						}
					}
					if ($count) {
						$refPointX/=$count;
						$refPointY/=$count;
					}
				}
			}
			if (isset($refPointX) && isset($refPointX)) {
				// orientation towards ref point
				$ang_bond=atan2($ay2-$ay1,$ax2-$ax1);
				$ang_ref=atan2($ay2-$refPointY,$ax2-$refPointX);
				//~ echo $refPointX."X".$refPointY." ".$ax1."X".$ay1." ".$ax2."X".$ay2."<br/>";
				//~ imagesetpixel($im, $margin+$xOffset+($refPointX-$xMin)*$scale*$molscale, $margin+$yOffset+($yMax-$refPointY)*$scale*$molscale, $colorIndex["blue"]);
				$delta_rad=$ang_bond-$ang_ref;
				if (abs($delta_rad)>pi()) {
					$delta_rad*=-1;
				}
				if ($delta_rad>0) {
					drawDoubleBondR($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
				}
				elseif ($delta_rad<0) {
					drawDoubleBondL($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
				}
				else {
					drawDoubleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
				}
			}
			else {
				drawDoubleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
			}
		break;
		case 3:
			drawTripleBond($im,$x1,$y1,$x2,$y2,$colorIndex["black"],$scale,$format);
		break;
		}
	}
	
	drawComplexExtras($im,$complexExtras,$xm,$xb,$ym,$yb,$colorIndex["black"],$scale,$format);

	// atom colours of VectorMol 2 (src/main.ts ELEMENT_COLOURS): per element, metals violet
	global $pse;
	$atomColors=array();
	foreach (getAtomColourTable() as $symbol => $hex) {
		$atomColors[$symbol]=atomColourAlloc($im,$hex,$format);
	}
	$metalColor=atomColourAlloc($im,"#6E44B5",$format);
	if (is_array($pse)) foreach ($pse as $symbol => $number) {
		if (!isset($atomColors[$symbol]) && !in_array($symbol,getNonmetals())) {
			$atomColors[$symbol]=$metalColor;
		}
	}

	// Atome drauf
	for ($a=0;$a<arrCount($molecule["atoms"]??null);$a++) {
		if (($molecule["atoms"][$a][HIDE]??false) && empty($molecule["atoms"][$a]["te"]) ) {
			continue;
		}
		
		$thisT=$molecule["atoms"][$a][ATOMIC_SYMBOL];
		$charge=$molecule["atoms"][$a][ORIG_CHARGE]??0;
		$radical=$molecule["atoms"][$a][ORIG_RADICAL]??0;
		
		$fullPaint=($thisT!="C" || $charge!=0 || arrCount($molecule["atoms"][$a][NEIGHBOURS])==0 || ($molecule["atoms"][$a][IS_CUMULENE]??false) || ($molecule["atoms"][$a][IS_ISOTOPE]??false) || $radical!=0);
		$hasText=!empty($molecule["atoms"][$a]["te"]);
		$thisX=$xm*($molecule["atoms"][$a]["x"]+($molecule["atoms"][$a]["t_x"]??0))+$xb;
		$thisY=$ym*($molecule["atoms"][$a]["y"]+($molecule["atoms"][$a]["t_y"]??0))+$yb;
		
		if ($fullPaint || !empty($molecule["atoms"][$a]["assign"]) || $hasText) { // print CH4 for methane
			
			if ($color && !$hasText) {
				$thisColor=$atomColors[$thisT]??$colorIndex["black"];
			}
			else {
				$thisColor=$colorIndex["black"];
			}
			
			// isotopic superscript left
			if (($molecule["atoms"][$a][IS_ISOTOPE]??false) && !($molecule["atoms"][$a]["hideMass"]??false)) {
				$supText=round($molecule["atoms"][$a][MASS]);
				list($thisW,$thisH)=getTextDimensions($supText,atom_font_scale);
				drawTextWithBG($im,$thisX-$thisW,$thisY-$sup_px,$supText,$thisColor,4,null,atom_font_scale*0.85,$format); // $white
			}
			
			// side of the implicit hydrogens, away from the bonds (plain atom labels only)
			$hSide=($fullPaint && !$hasText && empty($molecule["atoms"][$a]["assign"]) && $radical==0)?getHydrogenSide($molecule,$a):"right";
			
			$thisT.=$molecule["atoms"][$a]["assign"]??"";
			if ($fullPaint) { // not Cs when assignment is on
				$iHyd=$molecule["atoms"][$a][ORIG_IMPLICIT_H];
				if (isset($molecule["att_atom"]) && $molecule["att_atom"]==$a) {
					$iHyd--;
				}
				if ($iHyd>=1 && $hSide=="right") {
					$thisT.="H";
				}
			}
			
			// double dot looks better normal
			if ($radical==1) {
				$thisT.=":";
			}
			
			//~ list($thisW,$thisH)=getTextDimensions($thisT,font_scale);
			//~ imagefilledrectangle($im,$thisX-0.5*$thisW,$thisY-0.5*$thisH,$thisX+0.5*$thisW,$thisY+0.5*$thisH,$white);
			//~ drawText($im,$thisX-0.5*$thisW,$thisY+0.5*$thisH,$thisColor,$thisT,font_scale);
			list($thisW,$thisH)=drawTextWithBG(
				$im, 
				$thisX+$right_text, 
				$thisY, 
				ifempty($molecule["atoms"][$a]["te"]??"",$thisT), 
				$thisColor, 
				5, 
				$colorIndex["transparent"], 
				atom_font_scale, 
				$format
			);
			// drawTextWithBG($im,$x,$y,$text,$textColor,$orientation=0,$bgColor=null,$size_scale=1)
			
			if ($fullPaint && !$hasText) {
				// hochgestellt
				$supText="";
				
				// dot looks better superscript
				if ($radical==2) {
					$supText.=".";
				}
				
				$supText.=getChargeText($charge);
				
				drawTextWithBG($im,$thisX+0.5*$thisW,$thisY-$sup_px,$supText,$thisColor,4,null,atom_font_scale*0.85,$format); // $white
				
				// tiefgestellt
				$subText="";
				if ($iHyd>1 && $hSide=="right") { // Zahl der Hs => sub
					$subText.=$iHyd;
				}
				drawTextWithBG($im,$thisX+0.5*$thisW,$thisY+$sub_px,$subText,$thisColor,4,null,atom_font_scale*0.85,$format); // $white
				
				// H (and their number) left of, above or below the symbol
				if ($iHyd>=1 && $hSide!="right") {
					$countText=($iHyd>1?$iHyd:"");
					list($hW,$hH)=getTextDimensions("H",atom_font_scale);
					list($countW)=getTextDimensions($countText,atom_font_scale*0.85);
					$symbolX=$thisX+$right_text;
					if ($hSide=="left") { // H2N–
						$symbolLeft=$symbolX-0.5*$thisW;
						drawTextWithBG($im,$symbolLeft,$thisY+$sub_px,$countText,$thisColor,6,$colorIndex["transparent"],atom_font_scale*0.85,$format);
						drawTextWithBG($im,$symbolLeft-($countText===""?0:$countW),$thisY,"H",$thisColor,6,$colorIndex["transparent"],atom_font_scale,$format);
					}
					else { // H on its own line under or over the symbol
						$hY=$thisY+($hSide=="below"?1:-1)*$thisH;
						drawTextWithBG($im,$symbolX,$hY,"H",$thisColor,5,$colorIndex["transparent"],atom_font_scale,$format);
						drawTextWithBG($im,$symbolX+0.5*$hW,$hY+$sub_px,$countText,$thisColor,4,$colorIndex["transparent"],atom_font_scale*0.85,$format);
					}
				}
			}
		}
		
		// mark att atom
		if (isset($molecule["att_atom"]) && $molecule["att_atom"]==$a) {
			imgfilledellipse($im,$thisX,$thisY,$att_radius,$att_radius,$colorIndex["red"],$format);
		}
	}
	
	// Boxen für Oligomer/Polymer
	$fac=0.1;
	if (arrCount($molecule[GROUPS]??null)) foreach ($molecule[GROUPS] as $group) {
		// superatom with no outgoing bonds
		if ($group[GROUP_TYPE]=="SUP"
			&& !($group[EXPAND]??false)
			&& !arrCount($group["repres_atoms"])) {
			// get group center and draw text
			drawText($im,$xm*$group["cx"]+$xb,$ym*$group["cy"]+$yb,$colorIndex["black"],$group[GROUP_TEXT],font_scale,$format);
		}
		
		if (is_array($group[BRACKETS]??null)) {
			// transform coords
			foreach ($group[BRACKETS] as $idx => $bracket) {
				$group[BRACKETS][$idx][0]=$xm*$bracket[0]+$xb;
				$group[BRACKETS][$idx][1]=$ym*$bracket[1]+$yb;
				$group[BRACKETS][$idx][2]=$xm*$bracket[2]+$xb;
				$group[BRACKETS][$idx][3]=$ym*$bracket[3]+$yb;
			}
			
			// main lines
			imgline($im,$group[BRACKETS][0][0],$group[BRACKETS][0][1],$group[BRACKETS][0][2],$group[BRACKETS][0][3],$colorIndex["black"],1,$format);
			imgline($im,$group[BRACKETS][1][0],$group[BRACKETS][1][1],$group[BRACKETS][1][2],$group[BRACKETS][1][3],$colorIndex["black"],1,$format);
			
			// corner lines
			$x_ol=$group[BRACKETS][0][0]*(1-$fac)+$group[BRACKETS][1][2]*$fac;
			$y_ol=$group[BRACKETS][0][1]*(1-$fac)+$group[BRACKETS][1][3]*$fac;
			
			$x_or=$group[BRACKETS][0][2]*$fac+$group[BRACKETS][1][0]*(1-$fac);
			$y_or=$group[BRACKETS][0][3]*$fac+$group[BRACKETS][1][1]*(1-$fac);
			
			$x_ul=$group[BRACKETS][0][2]*(1-$fac)+$group[BRACKETS][1][0]*$fac;
			$y_ul=$group[BRACKETS][0][3]*(1-$fac)+$group[BRACKETS][1][1]*$fac;
			
			$x_ur=$group[BRACKETS][0][0]*$fac+$group[BRACKETS][1][2]*(1-$fac);
			$y_ur=$group[BRACKETS][0][1]*$fac+$group[BRACKETS][1][3]*(1-$fac);
			
			imgline($im,$group[BRACKETS][0][0],$group[BRACKETS][0][1],$x_ol,$y_ol,$colorIndex["black"],1,$format);
			imgline($im,$group[BRACKETS][0][2],$group[BRACKETS][0][3],$x_ul,$y_ul,$colorIndex["black"],1,$format);
			imgline($im,$group[BRACKETS][1][0],$group[BRACKETS][1][1],$x_or,$y_or,$colorIndex["black"],1,$format);
			imgline($im,$group[BRACKETS][1][2],$group[BRACKETS][1][3],$x_ur,$y_ur,$colorIndex["black"],1,$format);
			
			// Texts
			$max_x=max($group[BRACKETS][0][0],$group[BRACKETS][0][2],$group[BRACKETS][1][0],$group[BRACKETS][1][2])+2;
			$max_y=max($group[BRACKETS][0][1],$group[BRACKETS][0][3],$group[BRACKETS][1][1],$group[BRACKETS][1][3]);
			$min_y=min($group[BRACKETS][0][1],$group[BRACKETS][0][3],$group[BRACKETS][1][1],$group[BRACKETS][1][3])+8;
			drawText($im,$max_x,$min_y,$colorIndex["black"],$group[GROUP_TEXT2],font_scale,$format);
			drawText($im,$max_x,$max_y,$colorIndex["black"],($group[GROUP_TEXT]??""),font_scale,$format);
		}
	}
	
	switch ($format) {
	case "png":
	case "gif":
		imagecolortransparent($im,$colorIndex["white"]);
	break;
	}
	$xOffset+=$iWidth+$Xmargin;
}

?>
