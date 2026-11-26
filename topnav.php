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
/*
Menü oben
*/
require_once "lib_global_funcs.php";
require_once "lib_global_settings.php";
require_once "lib_simple_forms.php";
require_once "lib_navigation.php";
require_once "lib/theme/themes.php";
pageHeader();
$color="blue";

if (!oeThemeIsClassic()) {
	showModernTopnav();
	completeDoc();
	exit();
}

// One slim toolbar (VectorMol 2 style). Same links, permissions and selection counter as the classic bar below.
function showModernTopnav() {
	global $permissions,$g_settings,$db_user,$db_server,$db_name,$other_db_data;

	$link=function ($url,$icon,$text,$target,$extra="") {
		return "<a class=\"oe-nav\" href=\"".$url."\" target=\"".$target."\"".$extra.">".oeInlineIcon($icon)."<span>".$text."</span></a>";
	};

	if (($_REQUEST["mode"]??null)=="lj") { // lab journal (lj_main.php): the links of its side panel
		$params=getSelfRef(array("~script~","table","mode","no_cache","cached_query"));
		$items=$link("sidenav.php?desired_action=lab_journal&table=reaction&".$params,"search",s("search_menu"),"sidenav");
		if ($permissions & _chemical_read) {
			$items.=$link("main.php?".$params,"chemical_storage_sm",s("change_to_inventory_menu"),"_top");
		}
		$items.=$link("list.php?table=lab_journal&dbs=-1&".$params,"lab_journal_sm",s("edit_lab_journals"),"mainpage");
		$items.=$link("list.php?table=project&dbs=-1&".$params,"project_sm",s("edit_projects"),"mainpage");
		$items.=$link("list.php?table=data_publication&dbs=-1&".$params,"data_publication_sm",s("edit_data_publications"),"mainpage");
		$items.=$link("lj_main.php?desired_action=search&table=literature&".$params,"literature_sm",s("edit_literature"),"_top");
		$items.=$link("sidenav.php?desired_action=settings_lj&".$params,"list_options_sm",s("settings_menu"),"sidenav");
	}
	else { // inventory (main.php)
		$items=$link("sidenav.php?desired_action=search&table=chemical_storage&".getSelfRef(array("~script~","table")),"search",s("search_menu"),"sidenav");
		if ($permissions & (_lj_read+_lj_read_all)) {
			$items.=$link("lj_main.php?".getSelfRef(array("~script~","ref_cache_id")),"lab_journal_sm",s("change_to_lj_menu"),"_top");
		}
		$items.=$link("sidenav.php?desired_action=settings&".getSelfRef(array("~script~")),"list_options_sm",s("settings_menu"),"sidenav");
		if ($permissions & (_order_accept + _order_approve + _admin)) {
			$order_action=(($g_settings["order_system"]??null)=="mpi_kofo")?"mpi_order":"order";
			$items.=$link("sidenav.php?desired_action=".$order_action."&".getSelfRef(array("~script~","table")),"chemical_order_sm",s("order_system"),"sidenav");
		}
		$items.="<a class=\"oe-nav oe-selection\" href=\"list.php?table=chemical_storage&query=&filter_disabled=1&selected_only=1&per_page=-1&buttons=print_labels&".getSelfRef(array("~script~"))."\" target=\"mainpage\">".
			oeInlineIcon("select_sm")."<span id=\"selectInfo\"></span></a>";
	}

	// databases: shown as a tooltip on the user chip, they rarely change
	$other_db_names=array();
	$disabled_db_names=array();
	for ($a=0;$a<arrCount($other_db_data);$a++) {
		if (in_array($other_db_data[$a]["other_db_id"],$_SESSION["other_db_disabled"])) {
			$disabled_db_names[]=$other_db_data[$a]["db_beauty_name"];
		}
		else {
			$other_db_names[]=$other_db_data[$a]["db_beauty_name"];
		}
	}
	$db_info=s("more_databases").": ".(count($other_db_names)?join(", ",$other_db_names):s("no_databases")).
		(count($disabled_db_names)?" · ".s("disabled_databases").": ".join(", ",$disabled_db_names):"");

	echo "<link href=\"style.css.php\" rel=\"stylesheet\" type=\"text/css\">
</head>
<body class=\"oe-topnav\">
<nav class=\"oe-bar\">".$items."
<span class=\"oe-fill\"></span>
<span class=\"oe-user\" title=\"".htmlspecialchars(strip_tags(s("you_are_logged_in_as")." ".$db_user." ".s("you_are_logged_in_on")." ".$db_server."/".$db_name)." · ".strip_tags($db_info))."\">".
	oeInlineIcon("person_sm",16)."<b>".htmlspecialchars($db_user)."</b><span class=\"oe-db\">".htmlspecialchars($db_name)."</span></span>
".oeThemeSelect()."
<a class=\"oe-nav oe-logout\" title=\"".htmlspecialchars(strip_tags(s("logout")))."\" href=\"index.php?desired_action=logout&".getSelfRef(array("~script~"))."\" target=\"_top\">".oeInlineIcon("exit_sm")."<span>".s("logout")."</span></a>
</nav>".
	script.getTopnavSelectionJS()._script."
</body>
</html>";
}

function getTopnavSelectionJS() {
	return "
var numberSelected=".intval(getSelectionCount("chemical_storage")).";
function updateNumberSelected() {
	if (!document.getElementById(\"selectInfo\")) { // lab journal bar has no selection counter
		return;
	}
	if (numberSelected>0) {
		setiHTML(\"selectInfo\",\"".s("selected").": \"+numberSelected);
	}
	else {
		setiHTML(\"selectInfo\",".fixStr(s("nothing_selected")).");
	}
}
function changeTotalSelect(changeBy) {
	numberSelected+=changeBy;
	updateNumberSelected()
}
function resetTotalSelect() {
	top.comm.location.href=\"manageSelect.php?desired_action=reset&table=chemical_storage\";
	numberSelected=0;
	updateNumberSelected()
}
updateNumberSelected();
";
}

echo style."
body {font-family:Arial,Verdana,Helvetica,sans-serif;background-image:url(lib/top_blue.png)}
a {font-size:9pt;line-height:100%;color:#ffffff;text-align:center;text-decoration:none}
a:link,a:visited,a:active {}
a:hover,a:focus {font-weight:bold}
a.graybg {font-weight:bold;color:#132F90}
a.graybg:hover {color:#FF0000}
#nav {table-layout:fixed;position:absolute;left:0px;top:82px;width:100%;vertical-align:middle;border-collapse:collapse}
#header {position:absolute;left:0px;top:5px;width:100%;vertical-align:middle;border-collapse:collapse}
#path {text-align:center;position:absolute;left:0px;top:127px;width:100%;height:16px;font-weight:bold;color:black;font-size:9pt;line-height:100%}
td {font-size:9pt;line-height:100%;font-family:Arial;padding:0px;margin:0px;height:20px }
#middle, #middle a {border-width:0px;text-align:center;font-size:11pt;font-family:Arial;color:#132F90 }
td.spacer {width:8px}
td.link {text-align:center}
td.info {font-size:9pt;line-height:100%;color:#ffffff;padding-left:10px}

a.btn_logout { color:red;font-weight:bold }
a.btn_logout:hover,a.btn_logout:focus { font-weight:bolder }"
._style."
</head>
<body>
<table id=\"header\" width=\"100%\"><tr><td id=\"middle\">
<img src=\"lib/open_env_logo.png\" border=\"0\" height=\"58\" width=\"454\"><br/>".
s("list_of_chemicals_title").
s("copy_short").
"</td><td style=\"width:200px\">".
getImageLink($g_settings["links_in_topnav"]["fb_logo"]).
"</td></tr></table><table id=\"nav\" cellspacing=\"0\" cellpadding=\"0\"><tr>";

showTopLink(array("url" => "sidenav.php?desired_action=search&table=chemical_storage&".getSelfRef(array("~script~","table")), "text" => s("search_menu"), "target" => "sidenav"));
showSpacer();

if ($permissions & (_lj_read+_lj_read_all)) {
	showTopLink(array("url" => "lj_main.php?".getSelfRef(array("~script~","ref_cache_id")), "text" => s("change_to_lj_menu"), "width" => "230", "target" => "_top"));
}
else {
	showTopLink(array());
}

showSpacer();

//~ if ($permissions & _storage_modify+_chemical_create+_chemical_edit+_chemical_edit_own+_chemical_borrow+_chemical_inventarise+_lj_admin+_lj_project+_lj_edit+_lj_edit_own) { // Einstellungen-Menü, dort auch Password-Änderung
showTopLink(array("url" => "sidenav.php?desired_action=settings&".getSelfRef(array("~script~")), "text" => s("settings_menu"), "target" => "sidenav"));
//~ }
//~ else { // Password-Änderung direkt oben im Menü
	//~ showTopLink(array("url" => "change_pw.php?".getSelfRef(array("~script~")), "text" => s("change_pw"), "target" => "\"mainpage\""));
//~ }

showSpacer();

showTopLink(array("class" => "btn_logout", "url" => "index.php?desired_action=logout&".getSelfRef(array("~script~")), "text" => s("logout"), "target" => "_top", ));

echo "</tr><tr>
<td class=\"info\" colspan=\"3\">".s("you_are_logged_in_as")." <b>".$db_user."</b> ".s("you_are_logged_in_on")." <b>".$db_server."/".$db_name."</b>.</td>\n";

showSpacer();

// Bestellsystem
if ($permissions & (_order_accept + _order_approve + _admin)) {
	switch ($g_settings["order_system"]??null) {
	case "mpi_kofo":
		showTopLink(array("url" => "sidenav.php?desired_action=mpi_order&".getSelfRef(array("~script~","table")), "text" => s("order_system"), "target" => "sidenav"));
	break;
	default:
		showTopLink(array("url" => "sidenav.php?desired_action=order&".getSelfRef(array("~script~","table")), "text" => s("order_system"), "target" => "sidenav"));
	}
}
else {
	showTopLink(array());
}

showSpacer();

showTopLink(array("url" => "list.php?table=chemical_storage&query=&filter_disabled=1&selected_only=1&per_page=-1&buttons=print_labels&".getSelfRef(array("~script~")), "id" => "selectInfo", "target" => "mainpage"));

echo "</tr></table><div id=\"path\">".s("more_databases").": ";

$other_db_names=array();
$disabled_db_names=array();
for ($a=0;$a<arrCount($other_db_data);$a++) { // Anzeige der verfügbaren Fremddatenbanken
	if (in_array($other_db_data[$a]["other_db_id"],$_SESSION["other_db_disabled"])) {
		$disabled_db_names[]=$other_db_data[$a]["db_beauty_name"];
	}
	else {
		$other_db_names[]=$other_db_data[$a]["db_beauty_name"];
	}
}

if (count($other_db_names)) {
	echo join(",",$other_db_names);
}
else {
	echo s("no_databases");
}
if (count($disabled_db_names)) {
	echo s("disabled_databases").": ".join(",",$disabled_db_names);
}

echo " &nbsp; ".oeThemeSelect()."</div>".
script."
var numberSelected=".intval(getSelectionCount("chemical_storage")).";
function updateNumberSelected() {
	if (numberSelected>0) {
		setiHTML(\"selectInfo\",\"".s("selected").": \"+numberSelected);
	}
	else {
		setiHTML(\"selectInfo\",".fixStr(s("nothing_selected")).");
	}
}
function changeTotalSelect(changeBy) {
	numberSelected+=changeBy;
	updateNumberSelected()
}
function resetTotalSelect() {
	top.comm.location.href=\"manageSelect.php?desired_action=reset&table=chemical_storage\";
	numberSelected=0;
	updateNumberSelected()
}
updateNumberSelected();
"._script."
</body>
</html>";

completeDoc();
?>
