<#
open enventory for Windows (portable: Apache, PHP, MariaDB in the program folder, no services, no admin rights)

  oe.ps1 start [-NoBrowser] [-Quiet]   start database and web server, open the browser
  oe.ps1 stop [-Quiet]                 stop both
  oe.ps1 status                        show whether it runs and where
  oe.ps1 backup                        database backup into Documents\open enventory Datensicherung
  oe.ps1 credentials                   show (and copy) the login for root

The Start menu entries call this script. Program files: the folder of this script.
Data (database, generated configuration, logs): %LOCALAPPDATA%\open-enventory, or <program>\data when that
path contains characters outside ASCII (Apache and MariaDB do not cope with them reliably).
The configuration is generated on every start, so moving or updating the installation needs nothing else.
#>
param(
	[ValidateSet("start", "stop", "restart", "status", "backup", "credentials")]
	[string]$Action = "start",
	[switch]$NoBrowser,
	[switch]$Quiet
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2

$App = $PSScriptRoot
function Test-Ascii([string]$s) { return ($s -notmatch '[^\x20-\x7E]') }
$DataRoot = Join-Path $env:LOCALAPPDATA "open-enventory"
if (-not (Test-Ascii $DataRoot)) { $DataRoot = Join-Path $App "data" }
$Db = Join-Path $DataRoot "db"
$Conf = Join-Path $DataRoot "conf"
$Logs = Join-Path $DataRoot "logs"
$Tmp = Join-Path $DataRoot "tmp"
$Run = Join-Path $DataRoot "run"
$SettingsFile = Join-Path $DataRoot "settings.ini"
$MariaBin = Join-Path $App "mariadb\bin"
$PhpDir = Join-Path $App "php"
$ApacheDir = Join-Path $App "apache"

function Get-Fwd([string]$p) { return $p.Replace("\", "/") } # forward slashes for Apache, PHP and MariaDB

# ---------------------------------------------------------------- messages and log
Add-Type -AssemblyName System.Windows.Forms
function Write-Log([string]$text) {
	try {
		if (-not (Test-Path $Logs)) { New-Item -ItemType Directory -Force $Logs | Out-Null }
		Add-Content -Path (Join-Path $Logs "oe.log") -Value ("{0:yyyy-MM-dd HH:mm:ss} {1} {2}" -f (Get-Date), $Action, $text) -Encoding UTF8
	} catch { }
}
function Show-Info([string]$text) {
	Write-Log $text
	if ($Quiet) { Write-Output $text } else { [void][System.Windows.Forms.MessageBox]::Show($text, "open enventory", "OK", "Information") }
}
function Show-Error([string]$text) {
	Write-Log ("ERROR " + $text)
	if ($Quiet) { Write-Error $text -ErrorAction Continue } else { [void][System.Windows.Forms.MessageBox]::Show($text, "open enventory", "OK", "Error") }
}

$script:Progress = $null
function Show-Progress([string]$text) {
	Write-Log $text
	if ($Quiet) { return }
	if ($null -eq $script:Progress) {
		$f = New-Object System.Windows.Forms.Form
		$f.Text = "open enventory"
		$f.Width = 420; $f.Height = 120
		$f.FormBorderStyle = "FixedDialog"; $f.MaximizeBox = $false; $f.MinimizeBox = $false
		$f.StartPosition = "CenterScreen"; $f.TopMost = $true
		$l = New-Object System.Windows.Forms.Label
		$l.Dock = "Fill"; $l.TextAlign = "MiddleCenter"
		$l.Font = New-Object System.Drawing.Font("Segoe UI", 10)
		$f.Controls.Add($l)
		$f.Show()
		$script:Progress = $f
	}
	$script:Progress.Controls[0].Text = $text
	[System.Windows.Forms.Application]::DoEvents()
}
function Close-Progress { if ($null -ne $script:Progress) { $script:Progress.Close(); $script:Progress = $null } }

# ---------------------------------------------------------------- settings (key=value)
function Read-Settings {
	$s = @{}
	if (Test-Path $SettingsFile) {
		foreach ($line in Get-Content $SettingsFile -Encoding UTF8) {
			if ($line -match '^\s*([A-Za-z0-9_]+)\s*=(.*)$') { $s[$Matches[1]] = $Matches[2].Trim() }
		}
	}
	return $s
}
function Save-Settings($s) {
	$lines = @("# open enventory settings (generated; RootPassword = database administrator root)")
	foreach ($k in ($s.Keys | Sort-Object)) { $lines += "$k=$($s[$k])" }
	Set-Content -Path $SettingsFile -Value $lines -Encoding UTF8
}
function New-Password {
	$bytes = New-Object byte[] 20
	$rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
	$rng.GetBytes($bytes)
	return (($bytes | ForEach-Object { $_.ToString("x2") }) -join "")
}

# ---------------------------------------------------------------- processes and ports
function Get-PidFromFile([string]$file) {
	if (-not (Test-Path $file)) { return $null }
	$t = (Get-Content $file -Raw -ErrorAction SilentlyContinue)
	if ($null -eq $t) { return $null }
	$t = $t.Trim()
	if ($t -notmatch '^\d+$') { return $null }
	return [int]$t
}
function Test-OurProcess([string]$pidFile, [string]$exeName) {
	$p = Get-PidFromFile $pidFile
	if ($null -eq $p) { return $false }
	$proc = Get-Process -Id $p -ErrorAction SilentlyContinue
	return ($null -ne $proc -and $proc.ProcessName -eq $exeName)
}
function Test-PortFree([int]$port) {
	try {
		$l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $port)
		$l.Start(); $l.Stop()
		return $true
	} catch { return $false }
}
function Find-Port($preferred, [int]$from, [int]$to) {
	if ($preferred -and (Test-PortFree ([int]$preferred))) { return [int]$preferred }
	for ($p = $from; $p -le $to; $p++) { if (Test-PortFree $p) { return $p } }
	throw "Kein freier Port zwischen $from und $to gefunden."
}
function Test-Http([int]$port) {
	try {
		$r = [System.Net.WebRequest]::Create("http://127.0.0.1:$port/index.php")
		$r.Timeout = 5000
		$resp = $r.GetResponse()
		$ok = ([int]$resp.StatusCode -eq 200)
		$resp.Close()
		return $ok
	} catch { return $false }
}
function Invoke-Tool([string]$exe, [string[]]$arguments, [switch]$Silent) {
	# console tools run in the (hidden) console of this script; output goes to the log.
	# Windows PowerShell 5.1 turns stderr lines of native programs into errors, which "Stop" would make fatal
	$ErrorActionPreference = "Continue"
	$out = & $exe @arguments 2>&1 | Out-String
	$code = $LASTEXITCODE
	if (-not $Silent -and $out.Trim()) { Write-Log ("{0}: {1}" -f (Split-Path $exe -Leaf), $out.Trim()) }
	return $code
}
function Get-MariaVersion {
	$v = (Get-Item (Join-Path $MariaBin "mariadbd.exe")).VersionInfo.ProductVersion
	if (-not $v) { $v = (Get-Item (Join-Path $MariaBin "mariadbd.exe")).LastWriteTimeUtc.Ticks.ToString() }
	return $v
}

# ---------------------------------------------------------------- configuration (generated on every start)
function Write-Config($s) {
	foreach ($d in @($DataRoot, $Db, $Conf, $Logs, $Tmp, $Run)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force $d | Out-Null } }
	$appF = Get-Fwd $App; $dbF = Get-Fwd $Db; $logsF = Get-Fwd $Logs; $tmpF = Get-Fwd $Tmp; $runF = Get-Fwd $Run; $confF = Get-Fwd $Conf
	$utf8 = New-Object System.Text.UTF8Encoding($false)

	# MariaDB: the same base settings as the Docker container, plus paths and port.
	# Both loopbacks: Windows resolves "localhost" (open enventory's db_server) to ::1 first; listening on IPv4 only,
	# every database connection waits 2 s for the fallback. ::1 only where IPv6 is available.
	$bind = "127.0.0.1"
	if ([System.Net.Sockets.Socket]::OSSupportsIPv6) { $bind = "127.0.0.1,::1" }
	$base = Get-Content (Join-Path $App "config\mariadb-base.cnf") -Raw
	$my = $base + @"

[mariadbd]
datadir="$dbF"
port=$($s.DbPort)
bind-address=$bind
pid-file="$runF/mariadb.pid"
log-error="$logsF/mariadb.err"
tmpdir="$tmpF"
# a laptop: less memory than the server default
innodb_buffer_pool_size=256M

[client]
port=$($s.DbPort)
host=127.0.0.1
"@
	[System.IO.File]::WriteAllText((Join-Path $Conf "my.ini"), $my, $utf8)
	# login for the maintenance tools (shutdown, backup, upgrade); the data folder belongs to this Windows user
	$client = "[client]`r`nuser=root`r`npassword=$($s.RootPassword)`r`nhost=127.0.0.1`r`nport=$($s.DbPort)`r`n"
	[System.IO.File]::WriteAllText((Join-Path $Conf "client.cnf"), $client, $utf8)

	# PHP: the same php.ini as the Docker container, plus Windows paths and extensions
	$php = (Get-Content (Join-Path $App "config\php-base.ini") -Raw) + @"

; ---- Windows (generated by oe.ps1)
extension_dir="$appF/php/ext"
extension=curl
extension=exif
extension=fileinfo
extension=ftp
extension=gd
extension=gettext
extension=intl
extension=mbstring
extension=mysqli
extension=openssl
extension=pdo_mysql
extension=sockets
extension=sodium
extension=xsl
extension=zip
include_path=".;$appF/pear"
sys_temp_dir="$tmpF"
upload_tmp_dir="$tmpF"
session.save_path="$tmpF"
error_log="$logsF/php-error.log"
mysqli.default_port=$($s.DbPort)
pdo_mysql.default_socket=
curl.cainfo="$appF/config/cacert.pem"
openssl.cafile="$appF/config/cacert.pem"
opcache.enable=1
"@
	[System.IO.File]::WriteAllText((Join-Path $Conf "php.ini"), $php, $utf8)

	# Apache: only from this computer, PHP as module, no .htaccess (as in the container)
	$httpd = @"
# generated by oe.ps1 on every start - changes here are overwritten
Define SRVROOT "$appF/apache"
ServerRoot "`${SRVROOT}"
Listen 127.0.0.1:$($s.HttpPort)
ServerName localhost:$($s.HttpPort)

LoadModule authz_core_module modules/mod_authz_core.so
LoadModule authz_host_module modules/mod_authz_host.so
LoadModule dir_module modules/mod_dir.so
LoadModule env_module modules/mod_env.so
LoadModule filter_module modules/mod_filter.so
LoadModule deflate_module modules/mod_deflate.so
LoadModule log_config_module modules/mod_log_config.so
LoadModule mime_module modules/mod_mime.so
LoadModule setenvif_module modules/mod_setenvif.so
LoadModule php_module "$appF/php/php8apache2_4.dll"
PHPIniDir "$confF"

PidFile "$runF/httpd.pid"
ErrorLog "$logsF/apache-error.log"
LogLevel warn
ThreadsPerChild 64
MaxConnectionsPerChild 0
Timeout 300
AcceptFilter http none
EnableSendfile Off
TypesConfig conf/mime.types
AddOutputFilterByType DEFLATE text/html text/plain text/css text/javascript application/javascript application/json image/svg+xml

<Directory />
	AllowOverride None
	Require all denied
</Directory>
DocumentRoot "$appF/htdocs"
<Directory "$appF/htdocs">
	AllowOverride None
	Require all granted
</Directory>
DirectoryIndex index.php index.html
<FilesMatch "\.php$">
	SetHandler application/x-httpd-php
</FilesMatch>
"@
	[System.IO.File]::WriteAllText((Join-Path $Conf "httpd.conf"), $httpd, $utf8)
}

# ---------------------------------------------------------------- actions
function Start-OE {
	$s = Read-Settings
	$dbRunning = Test-OurProcess (Join-Path $Run "mariadb.pid") "mariadbd"
	$webRunning = Test-OurProcess (Join-Path $Run "httpd.pid") "httpd"
	if ($dbRunning -and $webRunning -and $s.ContainsKey("HttpPort") -and (Test-Http ([int]$s.HttpPort))) {
		if (-not $NoBrowser) { Start-Process "http://localhost:$($s.HttpPort)/" }
		return
	}
	Show-Progress "open enventory wird gestartet ..."
	$firstRun = -not (Test-Path (Join-Path $Db "mysql"))
	if (-not $s.ContainsKey("RootPassword") -or -not $s.RootPassword) { $s.RootPassword = New-Password }
	if (-not $dbRunning) { $s.DbPort = Find-Port $s["DbPort"] 3307 3399 }
	if (-not $webRunning) { $s.HttpPort = Find-Port $s["HttpPort"] 8080 8099 }
	foreach ($d in @($DataRoot)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force $d | Out-Null } }
	Save-Settings $s
	Write-Config $s

	if ($firstRun) {
		Show-Progress "Datenbank wird eingerichtet (nur beim ersten Start) ..."
		# an interrupted earlier setup leaves files behind, mariadb-install-db wants an empty folder;
		# only cleared when there is neither a system database nor an InnoDB file, i.e. no data
		if ((Test-Path $Db) -and -not (Test-Path (Join-Path $Db "ibdata1"))) {
			Get-ChildItem $Db -Force | Remove-Item -Recurse -Force
		}
		$code = Invoke-Tool (Join-Path $MariaBin "mariadb-install-db.exe") @("--datadir=$Db", "--password=$($s.RootPassword)", "--port=$($s.DbPort)")
		if ($code -ne 0 -or -not (Test-Path (Join-Path $Db "mysql"))) { throw "Die Datenbank konnte nicht eingerichtet werden (siehe $Logs\oe.log)." }
	}

	if (-not $dbRunning) {
		Show-Progress "Datenbank startet ..."
		Start-Process -FilePath (Join-Path $MariaBin "mariadbd.exe") -ArgumentList "--defaults-file=`"$Conf\my.ini`"" -WindowStyle Hidden | Out-Null
	}
	$admin = Join-Path $MariaBin "mariadb-admin.exe"
	$ok = $false
	for ($i = 0; $i -lt 60; $i++) {
		if ((Invoke-Tool $admin @("--defaults-extra-file=$Conf\client.cnf", "--connect-timeout=2", "ping") -Silent) -eq 0) { $ok = $true; break }
		Start-Sleep -Milliseconds 500
	}
	if (-not $ok) { throw "Die Datenbank startet nicht (siehe $Logs\mariadb.err)." }

	# after an update of MariaDB: adapt the system tables once
	$ver = Get-MariaVersion
	if (-not $firstRun -and $s["DbVersion"] -ne $ver) {
		Show-Progress "Datenbank wird an die neue Version angepasst ..."
		Invoke-Tool (Join-Path $MariaBin "mariadb-upgrade.exe") @("--defaults-extra-file=$Conf\client.cnf", "--silent") | Out-Null
	}
	$s.DbVersion = $ver
	Save-Settings $s

	if (-not $webRunning) {
		Show-Progress "Webserver startet ..."
		# PHP's DLLs (OpenSSL, ICU, ...) are found through PATH; PHPRC: the worker processes of the
		# substructure search (php.exe) use the same php.ini
		$env:PATH = "$PhpDir;$env:PATH"
		$env:PHPRC = $Conf
		Start-Process -FilePath (Join-Path $ApacheDir "bin\httpd.exe") -ArgumentList "-f `"$Conf\httpd.conf`"" -WindowStyle Hidden | Out-Null
	}
	$ok = $false
	for ($i = 0; $i -lt 60; $i++) {
		if (Test-Http ([int]$s.HttpPort)) { $ok = $true; break }
		Start-Sleep -Milliseconds 500
	}
	if (-not $ok) { throw "Der Webserver antwortet nicht (siehe $Logs\apache-error.log)." }
	Close-Progress
	Write-Log "running: http://localhost:$($s.HttpPort)/ (database port $($s.DbPort))"
	if ($firstRun) { Show-Credentials $s $true }
	if (-not $NoBrowser) { Start-Process "http://localhost:$($s.HttpPort)/" }
}

function Stop-OE {
	$httpdPid = Get-PidFromFile (Join-Path $Run "httpd.pid")
	if ($null -ne $httpdPid -and (Test-OurProcess (Join-Path $Run "httpd.pid") "httpd")) {
		Invoke-Tool "taskkill.exe" @("/PID", "$httpdPid", "/T", "/F") -Silent | Out-Null # Apache without a service: parent and child process
	}
	Remove-Item (Join-Path $Run "httpd.pid") -ErrorAction SilentlyContinue
	$dbPidFile = Join-Path $Run "mariadb.pid"
	if (Test-OurProcess $dbPidFile "mariadbd") {
		$dbPid = Get-PidFromFile $dbPidFile
		Invoke-Tool (Join-Path $MariaBin "mariadb-admin.exe") @("--defaults-extra-file=$Conf\client.cnf", "shutdown") | Out-Null
		for ($i = 0; $i -lt 60; $i++) {
			if (-not (Get-Process -Id $dbPid -ErrorAction SilentlyContinue)) { break }
			Start-Sleep -Milliseconds 500
		}
		if (Get-Process -Id $dbPid -ErrorAction SilentlyContinue) {
			Write-Log "MariaDB did not stop within 30 s, terminating it"
			Stop-Process -Id $dbPid -Force
		}
	}
	Write-Log "stopped"
}

function Show-Credentials($s, [bool]$first) {
	if (-not $s.ContainsKey("RootPassword")) { Show-Info "open enventory wurde noch nicht gestartet."; return }
	try { Set-Clipboard -Value $s.RootPassword } catch { }
	$port = $s["HttpPort"]
	$intro = ""
	if ($first) { $intro = "open enventory ist eingerichtet.`r`n`r`n" }
	$text = $intro + "Anmeldung als Administrator:`r`n`r`n" +
		"   Datenbank:  storage`r`n   Benutzer:     root`r`n   Passwort:     $($s.RootPassword)`r`n`r`n" +
		"Das Passwort ist in der Zwischenablage. Als root legen Sie Benutzer und Laborjournale an.`r`n" +
		"Diese Angaben zeigt auch der Startmenü-Eintrag ""open enventory Zugangsdaten"".`r`n`r`n" +
		"Adresse: http://localhost:$port/"
	if ($Quiet) { Write-Output $text } else { [void][System.Windows.Forms.MessageBox]::Show($text, "open enventory", "OK", "Information") }
}

function Backup-OE {
	$s = Read-Settings
	if (-not (Test-OurProcess (Join-Path $Run "mariadb.pid") "mariadbd")) {
		$script:NoBrowser = $true
		Start-OE
		$s = Read-Settings
	}
	Show-Progress "Datensicherung läuft ..."
	$target = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "open enventory Datensicherung"
	if (-not (Test-Path $target)) { New-Item -ItemType Directory -Force $target | Out-Null }
	$name = "open-enventory-{0:yyyy-MM-dd_HHmmss}.sql" -f (Get-Date)
	$raw = Join-Path $Tmp $name
	$p = Start-Process -FilePath (Join-Path $MariaBin "mariadb-dump.exe") -ArgumentList @("--defaults-extra-file=`"$Conf\client.cnf`"", "--all-databases", "--single-transaction", "--routines", "--events") -RedirectStandardOutput $raw -RedirectStandardError (Join-Path $Logs "backup-error.log") -WindowStyle Hidden -Wait -PassThru
	$tail = ""
	if (Test-Path $raw) { $tail = (Get-Content $raw -Tail 1) }
	if ($p.ExitCode -ne 0 -or $tail -notmatch "Dump completed") {
		Remove-Item $raw -ErrorAction SilentlyContinue
		throw "Die Datensicherung ist unvollständig (siehe $Logs\backup-error.log)."
	}
	# compress (.sql.gz, the same format as tools/backup.sh on Linux)
	$gz = Join-Path $target ($name + ".gz")
	$in = [System.IO.File]::OpenRead($raw)
	$out = [System.IO.File]::Create($gz)
	$zip = New-Object System.IO.Compression.GZipStream($out, [System.IO.Compression.CompressionMode]::Compress)
	$in.CopyTo($zip)
	$zip.Close(); $out.Close(); $in.Close()
	Remove-Item $raw
	Close-Progress
	$size = "{0:N1} MB" -f ((Get-Item $gz).Length / 1MB)
	Show-Info "Datensicherung gespeichert:`r`n$gz ($size)"
}

function Show-Status {
	$s = Read-Settings
	$db = Test-OurProcess (Join-Path $Run "mariadb.pid") "mariadbd"
	$web = Test-OurProcess (Join-Path $Run "httpd.pid") "httpd"
	$http = $false
	if ($web -and $s.ContainsKey("HttpPort")) { $http = Test-Http ([int]$s.HttpPort) }
	$text = "Datenbank:  " + $(if ($db) { "läuft (Port $($s.DbPort))" } else { "aus" }) + "`r`n" +
		"Webserver:  " + $(if ($http) { "läuft, http://localhost:$($s.HttpPort)/" } elseif ($web) { "gestartet, antwortet aber nicht" } else { "aus" }) + "`r`n" +
		"Daten:      $DataRoot"
	Show-Info $text
	if (-not ($db -and $http)) { exit 1 }
}

# ---------------------------------------------------------------- main
$mutex = New-Object System.Threading.Mutex($false, "Local\open-enventory-oe")
$owned = $false
try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true } # an earlier run was killed
if (-not $owned) {
	if ($Action -eq "start" -and -not $NoBrowser) {
		$s = Read-Settings
		if ($s.ContainsKey("HttpPort")) { Start-Process "http://localhost:$($s.HttpPort)/" }
	}
	exit 0
}
try {
	switch ($Action) {
		"start" { Start-OE }
		"stop" { Stop-OE; if (-not $Quiet) { Show-Info "open enventory ist beendet." } }
		"restart" { Stop-OE; Start-OE }
		"status" { Show-Status }
		"backup" { Backup-OE }
		"credentials" { Show-Credentials (Read-Settings) $false }
	}
} catch {
	Close-Progress
	Show-Error ($_.Exception.Message)
	exit 1
} finally {
	$mutex.ReleaseMutex()
}
