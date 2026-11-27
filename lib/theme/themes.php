<?php
/*
Skins for open enventory. A skin is a set of CSS tokens used by lib/theme/oe-theme.css.
The skin is chosen in the top bar and stored per browser in the cookie "oe_theme".
"classic" switches the new look off completely (old stylesheet and old icons).
*/

define("OE_THEME_COOKIE", "oe_theme");
define("OE_THEME_DEFAULT", "vectormol");

function oeThemes() {
	$light = array( // Octet / VectorMol 2 light tokens
		"brand" => "#213C99", "brand-hover" => "#1A317F", "brand-mist" => "#DCE4F6", "link" => "#213C99",
		"canvas" => "#FFFFFF", "surface" => "#F8FAFC", "surface-raised" => "#FFFFFF", "surface-sunken" => "#EEF2F8",
		"row-hover" => "#F4F7FC", "hairline" => "#E2E8F0", "outline" => "#8190A5",
		"ink" => "#0F172A", "ink-muted" => "#475569", "ink-faint" => "#64748B", "on-brand" => "#FFFFFF",
		"select-blue" => "#5B83F1", "selection" => "rgba(63, 107, 255, 0.14)",
		"success" => "#22775B", "warning" => "#8B4E18", "error" => "#B42323",
		"shadow-float" => "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 24px rgba(15, 23, 42, 0.10)",
		"icon-filter" => "none",
	);
	$dark = array( // Octet / VectorMol 2 dark tokens
		"brand" => "#7299FF", "brand-hover" => "#89ABFF", "brand-mist" => "#24335A", "link" => "#7299FF",
		"canvas" => "#000B24", "surface" => "#0D1D40", "surface-raised" => "#142650", "surface-sunken" => "#000B24",
		"row-hover" => "#1A2E5C", "hairline" => "#24335A", "outline" => "#6073A0",
		"ink" => "#ECF0F8", "ink-muted" => "#AAB8D6", "ink-faint" => "#8494BD", "on-brand" => "#000E2F",
		"select-blue" => "#4064CE", "selection" => "rgba(63, 107, 255, 0.30)",
		"success" => "#46B993", "warning" => "#E6C5A8", "error" => "#EFA7A7",
		"shadow-float" => "0 1px 2px rgba(0, 0, 0, 0.40), 0 8px 24px rgba(0, 0, 0, 0.45)",
		"icon-filter" => "invert(1) hue-rotate(180deg) brightness(1.1)", // icons are drawn for light backgrounds
	);
	return array(
		"vectormol" => array("label" => "VectorMol", "mode" => "light", "tokens" => $light),
		"rub" => array("label" => "RUB", "mode" => "light", "tokens" => array_merge($light, array( // colours of orcagui's RUB theme
			"brand" => "#17365C", "brand-hover" => "#0F2742", "brand-mist" => "#E3EDC4", "link" => "#17365C",
			"surface" => "#E7E7E7", "surface-sunken" => "#DCDCDC", "row-hover" => "#F2F6E4",
			"hairline" => "#CFCFCF", "outline" => "#8DAE10",
			"ink" => "#17365C", "ink-muted" => "#4A5B70", "ink-faint" => "#6F6F6F",
			"select-blue" => "#8DAE10", "selection" => "rgba(141, 174, 16, 0.22)",
			"success" => "#6F8C0A", "warning" => "#ED7102", "error" => "#E6332A",
		))),
		"flatly" => array("label" => "Flatly", "mode" => "light", "tokens" => array_merge($light, array( // ttkbootstrap "flatly"
			"brand" => "#2C3E50", "brand-hover" => "#1E2B37", "brand-mist" => "#D1F2EB", "link" => "#18BC9C",
			"surface" => "#F4F6F7", "surface-sunken" => "#ECF0F1", "row-hover" => "#EEF8F6",
			"hairline" => "#DCE1E3", "outline" => "#95A5A6",
			"ink" => "#2C3E50", "ink-muted" => "#4F6273", "ink-faint" => "#7B8A8B",
			"select-blue" => "#18BC9C", "selection" => "rgba(24, 188, 156, 0.18)",
			"success" => "#18BC9C", "warning" => "#F39C12", "error" => "#E74C3C",
		))),
		"dark" => array("label" => "Dark", "mode" => "dark", "tokens" => $dark),
		// the server cannot know whether the system is dark, so structure images are inverted by CSS in dark mode
		"system" => array("label" => "System", "mode" => "auto", "tokens" => $light, "dark_tokens" => array_merge($dark, array("structure-filter" => "invert(1) hue-rotate(180deg)", "structure-ground" => "#FFFFFF"))),
		"classic" => array("label" => "Classic", "mode" => "classic", "tokens" => array()),
	);
}

// ?skin=<id> on any page (e.g. index.php?skin=vectormol) sets the skin, a way back from any skin
if (isset($_GET["skin"]) && array_key_exists($_GET["skin"], oeThemes()) && !headers_sent()) {
	setcookie(OE_THEME_COOKIE, $_GET["skin"], array("expires" => time() + 31536000, "path" => "/", "samesite" => "Lax"));
	$_COOKIE[OE_THEME_COOKIE] = $_GET["skin"];
}

function oeCurrentTheme() {
	$themes = oeThemes();
	$id = $_COOKIE[OE_THEME_COOKIE] ?? OE_THEME_DEFAULT;
	return isset($themes[$id]) ? $id : OE_THEME_DEFAULT;
}

function oeThemeIsClassic() {
	return oeCurrentTheme() == "classic";
}

function oeTokenBlock($tokens) {
	$css = "";
	foreach ($tokens as $name => $value) {
		$css .= "  --".$name.": ".$value.";\n";
	}
	return $css;
}

// CSS for the current skin: tokens first, then the shared stylesheet(s).
function oeThemeCss($sidenav = false) {
	$themes = oeThemes();
	$theme = $themes[oeCurrentTheme()];
	if ($theme["mode"] == "classic") {
		return "";
	}
	$css = ":root {\n  color-scheme: ".($theme["mode"] == "auto" ? "light dark" : $theme["mode"]).";\n".oeTokenBlock($theme["tokens"])."}\n";
	if ($theme["mode"] == "auto") {
		$css .= "@media (prefers-color-scheme: dark) {\n:root {\n  color-scheme: dark;\n".oeTokenBlock($theme["dark_tokens"])."}\n}\n";
	}
	$css .= file_get_contents(__DIR__."/oe-theme.css");
	if ($sidenav) {
		$css .= file_get_contents(__DIR__."/oe-theme-sidenav.css");
	}
	return $css;
}

// <select> for the skin; changing it stores the cookie and reloads the whole frameset.
function oeThemeSelect($visibleLabel = false) {
	$current = oeCurrentTheme();
	$options = "";
	foreach (oeThemes() as $id => $theme) {
		$options .= "<option value=\"".$id."\"".($id == $current ? " selected" : "").">".htmlspecialchars($theme["label"])."</option>";
	}
	return "<label class=\"oe-theme-select\" title=\"Skin\">".($visibleLabel ? "<span class=\"oe-theme-label\" style=\"font-weight:600;margin-right:8px\">Skin</span>" : "<span class=\"oe-sr\">Skin</span>").
		"<select onchange=\"document.cookie='".OE_THEME_COOKIE."='+this.value+';path=/;max-age=31536000;SameSite=Lax';top.location.reload();\">".
		$options."</select></label>";
}

// the skin choice in the settings menus of the side bar (inventory and lab journal);
// inline styles: readable on the blue classic side bar as well
function oeThemeSideBlock() {
	return "<div class=\"oe-theme-side\" style=\"margin:8px 4px 10px;padding:6px 8px;background:#fff;color:#000;border-radius:6px;font-size:13px\">".
		oeThemeSelect(true)."</div>\n";
}

// "Edukt hinzufügen" / "Add reactant" -> "Edukt" / "reactant": the button shows a plus anyway (modern skins only)
function oeShortAddText($text) {
	if (oeThemeIsClassic() || $text === "") {
		return $text;
	}
	$short = preg_replace(array('/\s+hinzuf(ü|&uuml;)gen\s*$/iu', '/^\s*add\s+/i'), "", $text);
	return $short === "" ? $text : $short;
}

// Structure images for a dark skin: dark ground, light bonds and text, VectorMol 2's dark atom colours (src/tokens.css).
// Called by getGif.php after the light colours are in place.
function oeThemeIsDark() {
	$themes = oeThemes();
	return $themes[oeCurrentTheme()]["mode"] == "dark";
}

function oeDarkStructureSvg($svg) {
	$canvas = "#000B24"; // --canvas of the dark tokens: tables and the reaction field use it as ground
	$map = array(
		"#FFFFFF" => $canvas, // background and the boxes behind atom labels (they hide the bonds)
		"#000000" => "#ECF0F8", // bonds, arrow, plus, labels, identifiers
		"#213C99" => "#7299FF", "#C42B2B" => "#F28B8B", "#8A5A00" => "#E0B341", "#B4500F" => "#F2A464",
		"#22775B" => "#46B993", "#9A3B1C" => "#EE9A7E", "#940094" => "#E68AE6", "#B0475F" => "#F5A3B5",
		"#85622B" => "#E0BE8A", "#6B35B8" => "#C8B3E6",
	);
	$search = array();
	$replace = array();
	foreach ($map as $old => $new) { // one pass, so a new colour is never mapped again
		foreach (array("fill", "stroke") as $attr) {
			$search[] = $attr."=\"".strtolower($old)."\"";
			$replace[] = $attr."=\"".$new."\"";
			$search[] = $attr."=\"".strtoupper($old)."\"";
			$replace[] = $attr."=\"".$new."\"";
		}
	}
	return strtr($svg, array_combine($search, $replace));
}

// Inline line icon that follows the text colour (for toolbars); $name is an icon in lib/theme/icons.
function oeInlineIcon($name, $size = 18) {
	$file = __DIR__."/icons/".basename($name).".svg";
	if (!is_file($file)) {
		return "";
	}
	$svg = file_get_contents($file);
	$svg = preg_replace('/ width="\d+" height="\d+"/', ' width="'.$size.'" height="'.$size.'" aria-hidden="true" class="oe-icon"', $svg, 1);
	return preg_replace('/ stroke="#[0-9A-Fa-f]{6}"/', ' stroke="currentColor"', $svg, 1);
}

// Output filter: serve the new line icons (lib/theme/icons/<name>.svg) instead of lib/<name>.png|gif.
function oeIconFilter($html) {
	static $map = null;
	foreach (headers_list() as $header) { // only touch HTML/JS/CSS, never images, PDFs or downloads
		if (stripos($header, "content-type:") === 0 && !preg_match("/text\/|javascript|json/i", $header)) {
			return $html;
		}
	}
	static $names = null;
	$classic = oeThemeIsClassic();
	if (!$classic && $map === null) {
		$map = array();
		$names = array();
		foreach (glob(__DIR__."/icons/*.svg") as $file) {
			$name = basename($file, ".svg");
			$names[] = $name;
			$map["lib/".$name.".png"] = "lib/theme/icons/".$name.".svg";
			$map["lib/".$name.".gif"] = "lib/theme/icons/".$name.".svg";
		}
		// same images without their old gradient backgrounds
		$map["lib/sciformation_eln.png"] = "lib/theme/sciformation_eln.png";
	}
	// VectorMol 2's setting "coloured atoms" (browser storage, same server) -> cookie for getGif.php, before any image loads
	$headScript = "<script>try{var oeVm2=JSON.parse(localStorage.getItem(\"vectormol2.settings\")||\"{}\");".
		"document.cookie=\"oe_atom_colours=\"+(oeVm2.colourAtoms===false?0:1)+\";path=/;max-age=31536000;SameSite=Lax\";}catch(e){}</script>";
	if (!$classic) {
		$headScript .= oeIconWatcherScript($names);
	}
	$pos = stripos($html, "</head>");
	if ($pos !== false) {
		$html = substr_replace($html, $headScript, $pos, 0);
	}
	if ($classic) {
		return $html;
	}
	return strtr($html, $map);
}

// Images that JavaScript sets later (lib/*.js: paging arrows switching to *_deac, buttons built as HTML strings)
// never pass the output filter; this watches the page and points them to the line icons as well.
function oeIconWatcherScript($names) {
	return "<script>(function(){var n=".json_encode(array_values($names)).",s={},i;for(i=0;i<n.length;i++){s[n[i]]=1;}".
		"var re=/(^|\\/)(lib|wyzzicons)\\/([a-z0-9_]+)\\.(png|gif)(\\?.*)?$/i;". // wyzzicons: toolbar of the procedure editor (wyzz.js)
		"function fix(img){var src=img.getAttribute(\"src\");if(!src){return;}var m=re.exec(src);if(!m){return;}".
		"var key=(m[2].toLowerCase()==\"wyzzicons\"?\"wyzz_\":\"\")+m[3];".
		"if(s[key]){img.setAttribute(\"src\",src.slice(0,src.length-m[0].length)+m[1]+\"lib/theme/icons/\"+key+\".svg\");}}".
		"function scan(node){if(node.nodeType!==1){return;}if(node.tagName===\"IMG\"){fix(node);}".
		"if(node.getElementsByTagName){var l=node.getElementsByTagName(\"img\");for(var k=0;k<l.length;k++){fix(l[k]);}}}".
		"if(!window.MutationObserver){return;}".
		"new MutationObserver(function(ms){for(var a=0;a<ms.length;a++){var m=ms[a];".
		"if(m.type===\"attributes\"){fix(m.target);}else{for(var b=0;b<m.addedNodes.length;b++){scan(m.addedNodes[b]);}}}})".
		".observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:[\"src\"]});})();</script>";
}
?>
