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

// metadata of a DOI from its registration agency (Crossref, DataCite, mEDRA, …) via DOI content negotiation,
// see https://citation.crosscite.org/docs.html; works for every publisher without parsing its web page
function getDataFromDOIRegistry($doi) {
	global $default_http_options;

	$my_http_options=$default_http_options;
	$my_http_options["redirect"]=5;
	$my_http_options["header"]=array("Accept" => "application/vnd.citationstyles.csl+json");
	$response=oe_http_get(doi.str_replace(array("%2F","%2f"),"/",urlencode($doi)),$my_http_options);
	if (!$response || $response->getStatus()!=200) {
		return array();
	}
	$csl=json_decode($response->getBody(),true);
	if (!is_array($csl) || empty($csl["title"])) {
		return array();
	}
	return cslToLiterature($csl,$doi);
}

// CSL JSON → fields of the literature table
function cslToLiterature($csl,$doi) {
	$text=function ($value) { // titles may be lists and contain HTML (<sup>, <i>) or entities
		if (is_array($value)) {
			$value=reset($value);
		}
		return trim(html_entity_decode(strip_tags($value??""),ENT_QUOTES,"UTF-8"));
	};

	$authors=array();
	foreach ($csl["author"]??array() as $author) {
		$authors[]=trim(($author["given"]??"")." ".($author["family"]??$author["literal"]??$author["name"]??""));
	}
	$pages=preg_split("/\s*[-‐–—]\s*/u",$text($csl["page"]??""),2);
	$dateParts=$csl["issued"]["date-parts"][0]??$csl["published-print"]["date-parts"][0]??$csl["published-online"]["date-parts"][0]??array();

	$retval=array(
		"doi" => $doi, // as typed: the registry may change the case
		"literature_title" => $text($csl["title"]),
		"authors" => implode("; ",$authors),
		"sci_journal_name" => $text($csl["container-title"]??""),
		"sci_journal_abbrev" => $text($csl["container-title-short"]??$csl["journalAbbreviation"]??""),
		"literature_year" => $dateParts[0]??"",
		"literature_volume" => $text($csl["volume"]??""),
		"issue" => $text($csl["issue"]??""),
		"page_low" => $pages[0]??"",
		"page_high" => $pages[1]??"",
	);
	return array_filter($retval,function ($value) { return $value!==""; }); // empty fields stay empty, as with the page parsers
}

// self-check: php -r 'define("doi","");require "app/literature/doi_registry.php";cslToLiteratureSelfCheck();'
function cslToLiteratureSelfCheck() {
	$lit=cslToLiterature(array(
		"DOI" => "10.1021/ol901129v",
		"title" => "A Novel Iron-Catalyzed Decarboxylative Csp<sup>3</sup>−Csp<sup>2</sup> Coupling",
		"author" => array(array("given" => "Hong-Ping", "family" => "Bi"), array("family" => "Chen")),
		"container-title" => "Organic Letters",
		"container-title-short" => "Org. Lett.",
		"issued" => array("date-parts" => array(array(2009, 7, 22))),
		"volume" => "11", "issue" => "15", "page" => "3246–3249",
	),"");
	assert($lit["literature_title"]=="A Novel Iron-Catalyzed Decarboxylative Csp3−Csp2 Coupling");
	assert($lit["authors"]=="Hong-Ping Bi; Chen");
	assert($lit["sci_journal_abbrev"]=="Org. Lett." && $lit["literature_year"]==2009);
	assert($lit["page_low"]=="3246" && $lit["page_high"]=="3249" && $lit["issue"]=="15");
	echo "ok\n";
}
?>
