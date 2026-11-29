<#
Builds the Windows installer:  dist\open-enventory-setup-<version>.exe

  powershell -ExecutionPolicy Bypass -File tools\windows\build.ps1 [-Version 2026.11.27] [-StageOnly]

Needs Inno Setup 6 (ISCC.exe) and, for the first build, internet: the components are downloaded into
tools\windows\cache and checked against the SHA256 values below (the VC++ runtime installer, which Microsoft
updates in place, against its Microsoft signature). To update a component: change URL and SHA256 here.
The program folder is assembled in tools\windows\stage (see open-enventory.iss for what goes where).
#>
param(
	[string]$Version = (Get-Date -Format "yyyy.MM.dd"),
	[switch]$StageOnly
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue" # Invoke-WebRequest is very slow with the progress bar
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$AppSrc = $Root # the application is the repository's root (as in rudolphi/open_enventory)
$Cache = Join-Path $PSScriptRoot "cache"
$Stage = Join-Path $PSScriptRoot "stage"
$Dist = Join-Path $Root "dist"

$Components = @(
	@{ File = "php.zip"; Url = "https://downloads.php.net/~windows/releases/php-8.5.13-Win32-vs17-x64.zip";
	   Sha256 = "792fe1553895ee98f9bc3c9d50c539910f7d0066676a6523207ca91429d4d475" },
	@{ File = "httpd.zip"; Url = "https://www.apachelounge.com/download/VS18/binaries/httpd-2.4.71-261112-Win64-VS18.zip";
	   Sha256 = "44961a929dff16b767b3adbcea55760a942a00239b2891dc55806be34029e1fc" },
	@{ File = "mariadb.zip"; Url = "https://downloads.mariadb.org/rest-api/mariadb/11.8.10/mariadb-11.8.10-winx64.zip";
	   Sha256 = "05d04b46763ea3dc9111bfc82dc061e0a158c682a73d31ba34b13f2653c88d17" },
	@{ File = "pear-core-minimal.tar.gz"; Url = "https://codeload.github.com/pear/pear-core-minimal/tar.gz/refs/tags/v1.10.18";
	   Sha256 = "1796bf014359d0e53e056175b3d21631d36023487202454d502c5b8b78a965af" },
	@{ File = "console-getopt.tar.gz"; Url = "https://codeload.github.com/pear/Console_Getopt/tar.gz/refs/tags/v1.4.3";
	   Sha256 = "012261e6027a917a51c061a1ad1f9ba0b93519436e6c967ee6edadea4c566b9c" },
	@{ File = "pear-exception.tar.gz"; Url = "https://codeload.github.com/pear/PEAR_Exception/tar.gz/refs/tags/v1.0.2";
	   Sha256 = "e50bafbbdff41f2c9391e9f12cbe5606b4b4e126c1f78199b45a8b6be25151e6" },
	@{ File = "cacert.pem"; Url = "https://curl.se/ca/cacert-2026-11-05.pem";
	   Sha256 = "427c064216761a1e72a8b30f0d954d08cb6e4435a82091fb865afd20c8497285" },
	@{ File = "vc_redist.x64.exe"; Url = "https://aka.ms/vc14/vc_redist.x64.exe"; Signer = "CN=Microsoft Corporation" }
)

function Step([string]$text) { Write-Host "==> $text" }

# ---------------------------------------------------------------- download and check
if (-not (Test-Path $Cache)) { New-Item -ItemType Directory $Cache | Out-Null }
foreach ($c in $Components) {
	$path = Join-Path $Cache $c.File
	if (-not (Test-Path $path)) {
		Step "download $($c.Url)"
		Invoke-WebRequest -Uri $c.Url -OutFile $path -UseBasicParsing -UserAgent "Mozilla/5.0 (open enventory build)"
	}
	if ($c.ContainsKey("Sha256")) {
		$hash = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
		if ($hash -ne $c.Sha256) { Remove-Item $path; throw "$($c.File): SHA256 $hash does not match $($c.Sha256) - file removed, check the source" }
	} else {
		$sig = Get-AuthenticodeSignature $path
		if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notlike "$($c.Signer)*") { Remove-Item $path; throw "$($c.File): signature not valid - file removed" }
	}
}
Step "components checked"

# ---------------------------------------------------------------- stage
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory $Stage | Out-Null
$work = Join-Path $PSScriptRoot "work"
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory $work | Out-Null
function Expand-Zip([string]$zip, [string]$dest) { [System.IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $Cache $zip), $dest) }
function Copy-Tree([string]$from, [string]$to, [string[]]$skipDirs = @(), [string[]]$skipFiles = @()) {
	# robocopy: fast, long paths; exit codes below 8 mean success. skipDirs: full paths; skipFiles: names in $from.
	$xd = @(".svn") + $skipDirs
	$xf = @($skipFiles | ForEach-Object { Join-Path $from $_ })
	if ($xf.Count) { & robocopy.exe $from $to /E /NFL /NDL /NJH /NJS /NP /XD $xd /XF $xf | Out-Null }
	else { & robocopy.exe $from $to /E /NFL /NDL /NJH /NJS /NP /XD $xd | Out-Null }
	if ($LASTEXITCODE -ge 8) { throw "robocopy $from -> $to failed ($LASTEXITCODE)" }
}

Step "Apache"
Expand-Zip "httpd.zip" "$work\httpd"
$a = "$work\httpd\Apache24"
New-Item -ItemType Directory "$Stage\apache\conf" -Force | Out-Null
Copy-Tree "$a\bin" "$Stage\apache\bin"
Copy-Tree "$a\modules" "$Stage\apache\modules"
Copy-Item "$a\conf\mime.types" "$Stage\apache\conf\"
Get-ChildItem "$Stage\apache" -Recurse -Include *.pdb | Remove-Item

Step "PHP"
Expand-Zip "php.zip" "$Stage\php"
Remove-Item "$Stage\php\php.ini-*", "$Stage\php\phpdbg.exe", "$Stage\php\php-cgi.exe", "$Stage\php\deplister.exe" -ErrorAction SilentlyContinue
if (Test-Path "$Stage\php\dev") { Remove-Item -Recurse "$Stage\php\dev" }

Step "MariaDB"
Expand-Zip "mariadb.zip" "$work\mariadb"
$m = Get-ChildItem "$work\mariadb" -Directory | Select-Object -First 1
New-Item -ItemType Directory "$Stage\mariadb\bin" -Force | Out-Null
# server and the tools oe.ps1 uses; no debug symbols, test suite, headers or backup tools
$keep = @("mariadbd.exe", "mysqld.exe", "server.dll", "mariadb.exe", "mariadb-admin.exe", "mariadb-dump.exe", "mariadb-install-db.exe",
	"mariadb-upgrade.exe", "mariadb-check.exe")
foreach ($f in $keep) { Copy-Item (Join-Path $m.FullName "bin\$f") "$Stage\mariadb\bin\" }
Get-ChildItem (Join-Path $m.FullName "bin") -Filter *.dll | Copy-Item -Destination "$Stage\mariadb\bin\"
Copy-Tree (Join-Path $m.FullName "share") "$Stage\mariadb\share"
# client part of the login through the Windows identity (gssapi): oe.ps1 starts, stops and backs up without password
New-Item -ItemType Directory "$Stage\mariadb\lib\plugin" -Force | Out-Null
Copy-Item (Join-Path $m.FullName "lib\plugin\auth_gssapi_client.dll") "$Stage\mariadb\lib\plugin\"
foreach ($f in @("COPYING", "README.md", "THIRDPARTY")) { if (Test-Path (Join-Path $m.FullName $f)) { Copy-Item (Join-Path $m.FullName $f) "$Stage\mariadb\" } }

Step "PEAR base classes (PEAR.php, PEAR/Exception.php, System.php, Console/Getopt.php; on Linux: php-pear)"
foreach ($t in @("pear-core-minimal.tar.gz", "console-getopt.tar.gz", "pear-exception.tar.gz")) { & tar.exe -xzf (Join-Path $Cache $t) -C $work }
$pear = Get-ChildItem $work -Directory -Filter "pear-core-minimal-*" | Select-Object -First 1
$getopt = Get-ChildItem $work -Directory -Filter "Console_Getopt-*" | Select-Object -First 1
$pearEx = Get-ChildItem $work -Directory -Filter "PEAR_Exception-*" | Select-Object -First 1
Copy-Tree (Join-Path $pear.FullName "src") "$Stage\pear"
Copy-Tree (Join-Path $getopt.FullName "Console") "$Stage\pear\Console"
Copy-Item (Join-Path $pearEx.FullName "PEAR\Exception.php") "$Stage\pear\PEAR\"
Copy-Item (Join-Path $pear.FullName "LICENSE*") "$Stage\pear\" -ErrorAction SilentlyContinue

Step "open enventory"
# the application without the repository's own folders and files (Docker, installers, tools, VectorMol 2 source)
$notApp = @(".git", "docker", "tools", "vectormol2", "dist", "backups") | ForEach-Object { Join-Path $Root $_ }
Copy-Tree $AppSrc "$Stage\htdocs" $notApp @("compose.yaml", "install-docker-linux.sh", "install-native-linux.sh", "README.md", "OFFENE-PUNKTE.md", "CHANGELOG.txt", ".dockerignore", ".gitignore", ".gitattributes")
# next to htdocs, as in the container (/var/www/tools): import/export, sample database, redrawing of images
New-Item -ItemType Directory "$Stage\tools\migrate" -Force | Out-Null
Copy-Item (Join-Path $Root "tools\regenerate_reaction_images.php") "$Stage\tools\"
Copy-Item (Join-Path $Root "tools\migrate\*") "$Stage\tools\migrate\"

Step "runtime and configuration"
New-Item -ItemType Directory "$Stage\config" -Force | Out-Null
Copy-Item (Join-Path $Root "docker\php.ini") "$Stage\config\php-base.ini"
Copy-Item (Join-Path $Root "docker\mariadb.cnf") "$Stage\config\mariadb-base.cnf"
Copy-Item (Join-Path $Cache "cacert.pem") "$Stage\config\cacert.pem"
# Windows PowerShell 5.1 reads scripts without BOM as ANSI: write them as UTF-8 with BOM (umlauts in messages)
foreach ($ps in Get-ChildItem (Join-Path $PSScriptRoot "runtime") -Filter *.ps1) {
	$text = [System.IO.File]::ReadAllText($ps.FullName, [System.Text.Encoding]::UTF8)
	[System.IO.File]::WriteAllText((Join-Path $Stage $ps.Name), $text, (New-Object System.Text.UTF8Encoding($true)))
}
Copy-Item (Join-Path $AppSrc "favicon.ico") "$Stage\open-enventory.ico"
New-Item -ItemType Directory "$Stage\licenses" -Force | Out-Null
Copy-Item (Join-Path $AppSrc "COPYING") "$Stage\licenses\open-enventory-AGPL-3.0.txt"
Copy-Item "$a\LICENSE.txt" "$Stage\licenses\apache-httpd-LICENSE.txt"
Copy-Item "$a\NOTICE.txt" "$Stage\licenses\apache-httpd-NOTICE.txt"
if (Test-Path "$Stage\php\license.txt") { Copy-Item "$Stage\php\license.txt" "$Stage\licenses\php-LICENSE.txt" }
Copy-Item (Join-Path $m.FullName "COPYING") "$Stage\licenses\mariadb-COPYING.txt"
Set-Content "$Stage\licenses\cacert-README.txt" "config\cacert.pem: Mozilla CA certificate bundle as extracted by curl (https://curl.se/docs/caextract.html), MPL 2.0." -Encoding ASCII

# the VC++ runtime installer is not installed into the program folder, only run by setup when needed
New-Item -ItemType Directory "$Stage-redist" -Force | Out-Null
Copy-Item (Join-Path $Cache "vc_redist.x64.exe") "$Stage-redist\"

Remove-Item -Recurse -Force $work
$size = (Get-ChildItem $Stage -Recurse | Measure-Object Length -Sum).Sum / 1MB
Step ("stage ready: {0:N0} MB in {1}" -f $size, $Stage)
if ($StageOnly) { return }

# ---------------------------------------------------------------- installer
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
	Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 not found (https://jrsoftware.org/isdl.php)" }
if (-not (Test-Path $Dist)) { New-Item -ItemType Directory $Dist | Out-Null }
Step "Inno Setup"
# Inno Setup reads scripts without BOM as ANSI: pass a copy with BOM (umlauts in the messages)
$iss = Join-Path $PSScriptRoot "open-enventory.iss"
$issBom = Join-Path $PSScriptRoot "work-open-enventory.iss"
[System.IO.File]::WriteAllText($issBom, [System.IO.File]::ReadAllText($iss, [System.Text.Encoding]::UTF8), (New-Object System.Text.UTF8Encoding($true)))
& $iscc /Q "/DAppVersion=$Version" "/DStageDir=$Stage" "/DRedistDir=$Stage-redist" "/O$Dist" $issBom
Remove-Item $issBom
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }
$exe = Join-Path $Dist "open-enventory-setup-$Version.exe"
Step ("installer: {0} ({1:N0} MB)" -f $exe, ((Get-Item $exe).Length / 1MB))
