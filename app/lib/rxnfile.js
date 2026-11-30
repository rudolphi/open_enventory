/*
Copyright 2006-2020 Felix Rudolphi and Lukas Goossen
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

// generate RXN file from molfiles

var emptyHeader="  0  0  0  0  0  0  0  0999 V2000",emptyHeaderOld="  0  0  0  0  0  0  0  0  0  0  0 V2000",headerOld="  0  0  0  0  0  0  0  0  0 V2000",bottomLine="M  END\n",emptyKetcher="\n  Ketcher  2112221192D 1   1.00000     0.00000     0\n\n  0  0  0     0  0            999 V2000\nM  END\n";
var searchAtom=/^([\-\s\d\.]{10})([\-\s\d\.]{10})([\-\s\d\.]{10}\s{1,3}[A-Z\%][a-z]?[^\d^\-]+[\d\-]+[^\d^\-]+[\d\-]+.*)$/i;

function fixMolfile(molfile) { // fix ACD molfiles
	molfile=String(molfile);
	return molfile.replace(/\$\$\$\$$/m, "M  END\n"); // find $$$$ at the end
	//~ return molfile.replace(/M  END\n\$MOL/m, "M  END\n\n\$MOL"); // make sure add line is there
}

/* function cleanMolfile(molfile) {
	// if it is a RXN, take 1st molecule
	molfile=String(molfile);
	if (molfile.substr(0,5)=="$RXN\n") {
		var rxn=new Reaction();
		rxn.setRxnfile(molfile);
		if (rxn.reactants.length) {
			return rxn.reactants[0];
		}
		if (rxn.products.length) {
			return rxn.products[0];
		}
		return "";
	}
	return molfile;
} */

function makeOldStyle(molfile) {
	var molfile=String(molfile),needle=new RegExp(emptyHeader,"g"),needle2=new RegExp(bottomLine,"g");
	molfile=molfile.replace(needle,headerOld);
	return molfile;
}

function makeNewStyle(molfile) {
	var molfile=String(molfile),needle=new RegExp(headerOld,"g"),needle2=new RegExp(bottomLine+"\n","g");
	molfile=molfile.replace(needle,emptyHeader);
	molfile=molfile.replace(needle2,bottomLine);
	return molfile;
}

function sp3(text) {
	var ret="   "+text;
	return ret.substr(ret.length-3);
}

function joinMolfiles(molfileArray,clean) {
	var rxnfile="";
	for (var b=0,max=molfileArray.length;b<max;b++) {
		if (molfileArray[b]!="" && molfileArray[b].indexOf(emptyHeaderOld)==-1) {
			rxnfile+="$MOL|"+addPipes(molfileArray[b]);
		}
		else if (!clean) {
			rxnfile+="$MOL||open enventory Thu, 26.06.2008 16:29:21||"+emptyHeader+"|M  END|";
		}
	}
	return rxnfile;
}

function isEmptyMolfile(molfile) {
	if (molfile=="" || molfile.indexOf(emptyHeaderOld)!=-1) {
		return true;
	}
	return false;
}

function getEmptyMolfile() {
	return "\n\n" + emptyHeader + "\n" + bottomLine;
}

function countMolfiles(molfileArray,clean) {
	if (clean) {
		var count=0;
		for (var b=0,max=molfileArray.length;b<max;b++) {
			if (isEmptyMolfile(molfileArray[b])==false) {
				count++;
			}
		}
		return count;
	}
	else {
		return molfileArray.length;
	}
}

function createRxnfile(reactants,products,clean) { // read arrays of molfiles, write RXN
	var rxnfile="";
	rxnfile="$RXN|||open enventory|"+sp3(countMolfiles(reactants,clean))+sp3(countMolfiles(products,clean))+"|"+joinMolfiles(reactants.concat(products),clean);
	return rxnfile;
}

function cleanRxnfile(rxnfile) { // remove 0 atom parts from rxnfile
	var rxn=new Reaction();
	rxn.setRxnfile(rxnfile);
	//~ alert(rxn.reactants.length+" "+rxn.products.length);
	if (rxn.reactants.length==0 && rxn.products.length==0) {
		return "";
	}
	var retval=rxn.getRxnfile(true);
	return retval;
}

// split RXN file into molfiles

function setReaction(rxnfile) {
	//~ rxnfile=escape(removePipes(rxnfile));
	//~ var molfiles=rxnfile.split("%24MOL%0A");
	this.reactants=[]; // required to handle 0
	this.products=[]; // required to handle 0
	rxnfile=removePipes(rxnfile);
	if (rxnfile=="") { // empty
		return;
	}
	if (rxnfile.indexOf("$MOL\n")==-1 && rxnfile.indexOf("END\n")!=-1) { // molfile
		this.reactants[0]=rxnfile;
		return;
	}
	var molfiles=rxnfile.split("$MOL\n");
	var header=molfiles.shift();
	for (var b=0,maxb=molfiles.length;b<maxb;b++) {
		molfiles[b]=unescape(molfiles[b]);
	}
	var header_lines=header.split("\n");
	var countsLine=unescape(header_lines[ header_lines.length-2 ]);
	var reactants_length=parseInt(countsLine.substr(0,3)),products_length=parseInt(countsLine.substr(3,3)),reagents_length=parseInt(countsLine.substr(6,3));
	if (reagents_length>0) {
		// reorder, add to reactants
		var reagent_molecules=molfiles.splice(reactants_length+products_length);
		molfiles.splice(reactants_length,0,reagent_molecules);
		
		reactants_length+=reagents_length;
	}
	var result,offsetX=0.0,reactionCenterY,aX,aY;
	for (var b=0,maxb=molfiles.length;b<maxb;b++) {
		// cleanly arrange without overlaps in x
		var lines=molfiles[b].split("\n");
		// determine min and max y value
		var minX=Number.MAX_VALUE,maxX=Number.MIN_VALUE,minY=Number.MAX_VALUE,maxY=Number.MIN_VALUE,centerY;
		for (var c=0,maxc=lines.length;c<maxc;c++) {
			if  (result=searchAtom.exec(lines[c])) {
				aX=parseFloat(trim(result[1]));
				aY=parseFloat(trim(result[2]));
				if (isNaN(aX) || isNaN(aY)) continue;
				minX=Math.min(minX,aX);
				minY=Math.min(minY,aY);
				maxX=Math.max(maxX,aX);
				maxY=Math.max(maxY,aY);
			}
		}
		centerY=0.5*(minY+maxY);
		if (reactionCenterY==undefined) {
			reactionCenterY=centerY;
		}
		if (b==reactants_length) {
			// add space for arrow
			offsetX+=40.0;
		}
		// reposition
		for (var c=0,maxc=lines.length;c<maxc;c++) {
			if  (result=searchAtom.exec(lines[c])) {
				var replacement=sp(parseFloat(trim(result[1]))-minX+offsetX,10)+sp(parseFloat(trim(result[2]))-centerY+reactionCenterY,10)+result[3];
				lines[c]=replacement;
			}
		}
		offsetX+=maxX-minX+15.0; // add width of molfiles[b]
		molfiles[b]=lines.join("\n");
	}
	this.reactants=molfiles.slice(0,reactants_length);
	this.products=molfiles.slice(reactants_length,reactants_length+products_length);
}

// little bit of OO

function createRxnfileFromReactionObj(clean) {
	return createRxnfile(this.reactants,this.products,clean);
}

function Reaction() {
	this.reactants=[];
	this.products=[];
	this.getRxnfile=createRxnfileFromReactionObj;
	this.setRxnfile=setReaction;
}


// applet related stuff

function getAppletMol(appletName,force) {
	if (force==undefined) {
		force=molApplet;
	}
	return getApplet(appletName,force);
}

function getAppletRxn(appletName,force) {
	if (force==undefined) {
		force=rxnApplet;
	}
	return getApplet(appletName,force);
}

function getApplet(appletName,force) {
	switch (force) {
	case "text":
		return $(appletName);
	break;
//	case "ketcher":
//	case "ketcher2":
//	case "MarvinJS":
//	case "ChemDoodle":
//	case "VectorMol":
	default:
		var editorFrame=document.getElementById(appletName);
		
		if ('contentDocument' in editorFrame) {
			return editorFrame.contentWindow;
		}
		else {// IE7
			return document.frames[appletName].window;
		}
	}
}


// pi ligands for VectorMol 2: the lab journal keeps V2000 as it always has (single bonds from the metal to each atom of a
// ligand, an olefin without bond) and the drawing in M  ZZE lines (lib_molfile_v3000.php); VectorMol 2 gets the drawing
// back as V3000 with multi-centre bonds. Without M  ZZE lines the text goes on unchanged.
var displayNonmetals=["H","D","T","He","B","C","N","O","F","Ne","Si","P","S","Cl","Ar","Ge","As","Se","Br","Kr","Sb","Te","I","Xe","At","Rn","A","Q","L","R#","*"];

function v30Lines(text) { // V30 lines longer than 80 characters continued with "-"
	var out=[],line="M  V30 "+text;
	while (line.length>80) {
		out.push(line.substr(0,79)+"-");
		line="M  V30 "+line.substr(79);
	}
	out.push(line);
	return out;
}

function displayCtabToV3000(molfile,always) { // one V2000 molfile with M  ZZE lines (or any, always) -> V3000 CTAB lines
	var lines=molfile.split("\n"),c=3;
	while (c<lines.length && !/V2000\s*$/.test(lines[c])) {
		c++;
	}
	if (c>=lines.length) {
		return null;
	}
	var nAtoms=parseInt(lines[c].substr(0,3)),nBonds=parseInt(lines[c].substr(3,3)),atoms=[],bonds=[],display=[],sups={},pos=c+1;
	for (var i=0;i<nAtoms;i++,pos++) {
		var l=lines[pos]||"",chg=parseInt(l.substr(36,3))||0;
		atoms.push({x:l.substr(0,10).trim(),y:l.substr(10,10).trim(),z:l.substr(20,10).trim(),sym:l.substr(31,3).trim(),chg:(chg?4-chg:0),rad:0,mass:0,map:parseInt(l.substr(60,3))||0});
	}
	for (var i=0;i<nBonds;i++,pos++) {
		var l=lines[pos]||"";
		bonds.push({a1:parseInt(l.substr(0,3))-1,a2:parseInt(l.substr(3,3))-1,type:parseInt(l.substr(6,3)),stereo:parseInt(l.substr(9,3))||0});
	}
	var chgSeen=false;
	for (;pos<lines.length;pos++) {
		var l=lines[pos],f=l.trim().split(/\s+/);
		if (l.substr(0,6)=="M  END") {
			break;
		}
		if (l.substr(0,3)=="A  ") { // alias: the label as atom
			var idx=parseInt(l.substr(3))-1,label=(lines[pos+1]||"").trim();
			pos++;
			if (atoms[idx] && /^[A-Za-z][\w*']{0,9}$/.test(label)) {
				atoms[idx].sym=label;
			}
			continue;
		}
		if (f[0]!="M") {
			continue;
		}
		if (f[1]=="ZZE") {
			display.push([parseInt(f[2])-1,parseInt(f[3])-1,parseFloat(f[4])]);
			continue;
		}
		if (f[1]=="STY") { // superatoms (residues such as Ph, OMe): as V3000 S-groups, so their labels come back
			for (var k=0,n=parseInt(f[2]);k<n;k++) {
				if ((f[4+2*k]||"").toUpperCase()=="SUP") {
					sups[f[3+2*k]]={atoms:[],label:""};
				}
			}
			continue;
		}
		if (f[1]=="SAL" && sups[f[2]]) {
			sups[f[2]].atoms=sups[f[2]].atoms.concat(f.slice(4).map(function (x) { return parseInt(x); }));
			continue;
		}
		if (f[1]=="SMT" && sups[f[2]]) {
			sups[f[2]].label=l.substr(11).trim().substr(0,30);
			continue;
		}
		var key={"CHG":"chg","RAD":"rad","ISO":"mass"}[f[1]];
		if (key) {
			if (key=="chg" && !chgSeen) { // M  CHG replaces the charges of the atom block
				chgSeen=true;
				for (var i=0;i<atoms.length;i++) {
					atoms[i].chg=0;
				}
			}
			for (var k=0,n=parseInt(f[2]);k<n;k++) {
				var a=atoms[parseInt(f[3+2*k])-1];
				if (a) {
					a[key]=parseInt(f[4+2*k]);
				}
			}
		}
	}
	if (!display.length && !always) {
		return null;
	}
	var isMetal=function (i) { return atoms[i] && displayNonmetals.indexOf(atoms[i].sym)==-1; };
	var bondIdx=function (a1,a2) {
		for (var k=0;k<bonds.length;k++) {
			if (bonds[k] && ((bonds[k].a1==a1 && bonds[k].a2==a2) || (bonds[k].a1==a2 && bonds[k].a2==a1))) {
				return k;
			}
		}
		return -1;
	};
	// the ligands: per metal the atoms bonded to it as drawn, split into ligands along the bonds between them
	var ends={},stars=[];
	for (var d=0;d<display.length;d++) {
		var a1=display[d][0],a2=display[d][1];
		if (display[d][2]!=0) {
			continue;
		}
		if (isMetal(a1)!=isMetal(a2)) {
			var m=isMetal(a1)?a1:a2,e=(m==a1)?a2:a1;
			(ends[m]=ends[m]||[]).push(e);
		}
		else if (bondIdx(a1,a2)==-1) { // hydrogen bond
			bonds.push({a1:a1,a2:a2,type:10,stereo:0});
		}
	}
	for (var m in ends) {
		m=parseInt(m);
		var left=ends[m].slice();
		while (left.length) {
			var group=[left.shift()];
			for (var g=0;g<group.length;g++) {
				for (var j=left.length-1;j>=0;j--) {
					if (bondIdx(group[g],left[j])!=-1) {
						group.push(left[j]);
						left.splice(j,1);
					}
				}
			}
			group.sort(function (p,q) { return ends[m].indexOf(p)-ends[m].indexOf(q); }); // as drawn (the order of the M  ZZE lines)
			stars.push({metal:m,atoms:group});
			for (var g=0;g<group.length;g++) { // no bond from the metal to the ligand's atoms
				var k=bondIdx(m,group[g]);
				if (k!=-1) {
					bonds[k]=null;
				}
			}
		}
	}
	for (var d=0;d<display.length;d++) { // the ligands' own bonds as drawn
		if (display[d][2]>0) {
			var k=bondIdx(display[d][0],display[d][1]);
			if (k!=-1) {
				bonds[k].type=(display[d][2]==1.5?4:display[d][2]);
				bonds[k].stereo=0;
			}
		}
	}
	bonds=bonds.filter(function (b) { return b; });
	var atomLines=[],bondLines=[];
	for (var i=0;i<atoms.length;i++) {
		var a=atoms[i],sym=a.sym,extra="";
		if (a.chg) extra+=" CHG="+a.chg;
		if (a.rad) extra+=" RAD="+a.rad;
		if (a.mass) extra+=" MASS="+a.mass;
		atomLines=atomLines.concat(v30Lines((i+1)+" "+sym+" "+a.x+" "+a.y+" "+a.z+" "+a.map+extra));
	}
	for (var s=0;s<stars.length;s++) {
		var x=0,y=0,grp=stars[s].atoms;
		for (var g=0;g<grp.length;g++) {
			x+=parseFloat(atoms[grp[g]].x);
			y+=parseFloat(atoms[grp[g]].y);
		}
		atomLines=atomLines.concat(v30Lines((atoms.length+s+1)+" * "+(x/grp.length).toFixed(4)+" "+(y/grp.length).toFixed(4)+" 0 0"));
	}
	for (var k=0;k<bonds.length;k++) {
		var b=bonds[k],type=b.type,cfg="";
		if (type==8 && isMetal(b.a1)!=isMetal(b.a2)) { // coordinative, as VectorMol 2 writes it in V3000
			type=9;
		}
		if (type==1) {
			cfg=({1:" CFG=1",6:" CFG=3",4:" CFG=2"})[b.stereo]||"";
		}
		else if (type==2 && b.stereo==3) {
			cfg=" CFG=2";
		}
		bondLines=bondLines.concat(v30Lines((k+1)+" "+type+" "+(b.a1+1)+" "+(b.a2+1)+cfg));
	}
	for (var s=0;s<stars.length;s++) {
		var grp=stars[s].atoms.map(function (i) { return i+1; });
		bondLines=bondLines.concat(v30Lines((bonds.length+s+1)+" 1 "+(stars[s].metal+1)+" "+(atoms.length+s+1)+" ENDPTS=("+grp.length+" "+grp.join(" ")+") ATTACH=ALL"));
	}
	var sgLines=[];
	for (var g in sups) {
		var ids=sups[g].atoms.filter(function (i) { return i>=1 && i<=atoms.length; });
		if (ids.length && sups[g].label) {
			sgLines=sgLines.concat(v30Lines((sgLines.length+1)+" SUP 0 ATOMS=("+ids.length+" "+ids.join(" ")+") LABEL=\""+sups[g].label.replace(/"/g,"")+"\""));
		}
	}
	var nSg=0;
	for (var s=0;s<sgLines.length;s++) {
		if (!/-$/.test(sgLines[s])) {
			nSg++;
		}
	}
	return [].concat(
		["M  V30 BEGIN CTAB","M  V30 COUNTS "+(atoms.length+stars.length)+" "+(bonds.length+stars.length)+" "+nSg+" 0 0","M  V30 BEGIN ATOM"],
		atomLines,
		["M  V30 END ATOM","M  V30 BEGIN BOND"],
		bondLines,
		["M  V30 END BOND"],
		nSg?["M  V30 BEGIN SGROUP"].concat(sgLines,["M  V30 END SGROUP"]):[],
		["M  V30 END CTAB"]
	);
}

function toVectorMol2(text) { // V2000 with M  ZZE lines -> V3000 (molfile or RXN), anything else unchanged
	text=removePipes(text);
	if (text.indexOf("M  ZZE")==-1) {
		return text;
	}
	if (text.substr(0,4)!="$RXN") {
		var ctab=displayCtabToV3000(text);
		if (!ctab) {
			return text;
		}
		var head=text.split("\n");
		return [head[0]||"",head[1]||"",head[2]||"","  0  0  0     0  0            999 V3000"].concat(ctab,["M  END",""]).join("\n");
	}
	var parts=text.split("$MOL\n"),header=parts.shift().replace(/\s+$/,"").split("\n"),counts=header[header.length-1]||"";
	var nR=parseInt(counts.substr(0,3))||0,nP=parseInt(counts.substr(3,3))||0,nA=parseInt(counts.substr(6,3))||0;
	var ctabs=[];
	for (var b=0;b<parts.length;b++) {
		var ctab=displayCtabToV3000(parts[b],true); // molecules without pi ligands as V3000 too
		if (!ctab) {
			return text;
		}
		ctabs.push(ctab);
	}
	var out=["$RXN V3000","",header[2]||"","","M  V30 COUNTS "+nR+" "+nP+(nA?" "+nA:"")];
	var blocks=[["REACTANT",0,nR],["PRODUCT",nR,nR+nP],["AGENT",nR+nP,nR+nP+nA]];
	for (var s=0;s<blocks.length;s++) {
		if (blocks[s][0]=="AGENT" && !nA) {
			continue;
		}
		out.push("M  V30 BEGIN "+blocks[s][0]);
		for (var b=blocks[s][1];b<blocks[s][2] && b<ctabs.length;b++) {
			out=out.concat(ctabs[b]);
		}
		out.push("M  V30 END "+blocks[s][0]);
	}
	out.push("M  END","");
	return out.join("\n");
}

function putMolfile(appletName,molfile,force) {
	if (force==undefined) {
		force=molApplet;
	}
	var obj=getAppletMol(appletName,force);
	if (obj) {
		switch (force) {
		case "MarvinJS":
			obj=(obj.marvin.sketcherInstance||obj.marvin.sketch);
			obj.importAsMol(removePipes(molfile));
		break;
		case "ketcher":
		case "ketcher2":
			molfile=molfile||emptyKetcher;
			obj.ketcher.setMolecule(removePipes(molfile));
		break;
		case "ChemDoodle":
			molfile=molfile||getEmptyMolfile();
			var molecule=obj.ChemDoodle.readMOL(removePipes(molfile));
			obj.sketcher.loadMolecule(molecule);
		break;
		case "text":
			obj.value=removePipes(molfile);
		break;
		case "VectorMol2": // reads real molfiles; the lab journal keeps them with "|" for line breaks; pi ligands as drawn
			obj.setMolRxnfile(toVectorMol2(molfile));
		break;
//		case "VectorMol":
		default:
			obj.setMolRxnfile(molfile);
		}
	}
}

function putRxnfile(appletName,molfile,force) {
	if (force==undefined) {
		force=rxnApplet;
	}
	var obj=getAppletRxn(appletName,force);
	if (obj) {
		switch (force) {
		case "ketcher":
		case "ketcher2":
			molfile=molfile||emptyKetcher;
			obj.ketcher.setMolecule(removePipes(cleanRxnfile(molfile)));
		break;
		case "ChemDoodle":
			molfile=molfile||getEmptyMolfile();
			var molShapeData=obj.ChemDoodle.readRXN(removePipes(molfile),1);
			obj.sketcher.loadContent(molShapeData.molecules,molShapeData.shapes);
		break;
		case "text":
			obj.value=removePipes(molfile);
		break;
		case "VectorMol2": // reads real rxnfiles; the lab journal keeps them with "|" for line breaks; pi ligands as drawn
			obj.setMolRxnfile(toVectorMol2(molfile));
		break;
//		case "VectorMol":
		default:
			obj.setMolRxnfile(molfile);
		}
	}
}

function getMolfile(appletName,force) {
	if (force==undefined) {
		force=molApplet;
	}
	var obj=getAppletMol(appletName,force),retval="";
	if (obj) {
		switch (force) {
		case "MarvinJS":
			obj=(obj.marvin.sketcherInstance||obj.marvin.sketch);
			retval=obj.exportAsMol();
		break;
		case "ketcher":
		case "ketcher2":
			retval=obj.ketcher.getMolfile();
		break;
		case "ChemDoodle":
			var molecules=obj.sketcher.getMolecules(),molecule=molecules[0];
			for (var i=1,iMax=molecules.length;i<iMax;i++) {+
				// combine all into one, what a crap
				Array.prototype.push.apply(molecule.atoms,molecules[i].atoms);
				Array.prototype.push.apply(molecule.bonds,molecules[i].bonds);
				Array.prototype.push.apply(molecule.rings,molecules[i].rings);
			}
			retval=obj.ChemDoodle.writeMOL(molecule)+"\n";
		break;
		case "text":
			retval=obj.value;
		break;
//		case "VectorMol":
		default:
			retval=obj.getMolRxnfile();
		}
		return fixMolfile(retval);
	}
}

function getRxnfile(appletName,force) {
	if (force==undefined) {
		force=rxnApplet;
	}
	var obj=getAppletRxn(appletName,force),retval="";
	if (obj) {
		switch (force) {
		case "ketcher":
		case "ketcher2":
			retval=obj.ketcher.getMolfile();
		break;
		case "ChemDoodle":
			retval=obj.ChemDoodle.writeRXN(obj.sketcher.getMolecules(),obj.sketcher.getShapes())+"\n";
		break;
		case "text":
			retval=obj.value;
		break;
		case "VectorMol":
		default:
			retval=obj.getMolRxnfile();
		}
		return fixMolfile(retval);
	}
}

function isAppletReady(appletName,mode,force) {
	if (force==undefined) {
		if (mode=="rxn") {
			force=rxnApplet;
		}
		else {
			force=molApplet;
		}
	}
	var obj=getApplet(appletName,force);
	if (obj) {
		switch (force) {
		case "ketcher":
			if (obj.ui) {
				return obj.ui.initialized;
			}
		break;
		case "ketcher2":
			return (obj && obj.ketcher && is_function(obj.ketcher.setMolecule));
		break;
		case "ChemDoodle":
			if (obj.ChemDoodle && obj.sketcher) {
				return is_function(obj.ChemDoodle.getVersion);
			}
		break;
		case "MarvinJS":
			if (obj.marvin && (obj=(obj.marvin.sketcherInstance||obj.marvin.sketch))) {
				return is_function(obj.exportAsMol);
			}
		break;
		case "text":
			return true;
		case "VectorMol":
		default:
			if (obj) {
				return obj.isReady;
			}
		}
	}
	return false;
}
