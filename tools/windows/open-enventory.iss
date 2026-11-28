; open enventory - Windows installer (Inno Setup 6), built by build.ps1:
;   ISCC /DAppVersion=... /DStageDir=...\stage /DRedistDir=...\stage-redist open-enventory.iss
;
; Installs for the current user only, without administrator rights:
;   program  %LOCALAPPDATA%\Programs\open-enventory  (Apache, PHP, MariaDB, open enventory, oe.ps1)
;   data     %LOCALAPPDATA%\open-enventory           (database, configuration, logs; kept on uninstall unless chosen)
; If the user profile path contains non-ASCII characters (Apache/MariaDB cannot cope), C:\open-enventory is used
; and the data go to its data subfolder (see oe.ps1).
; Only when the Microsoft VC++ runtime (14.50 or newer) is missing, its official installer runs - that one asks for
; administrator rights once.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef StageDir
  #define StageDir "stage"
#endif
#ifndef RedistDir
  #define RedistDir "stage-redist"
#endif
#define PS "{sys}\WindowsPowerShell\v1.0\powershell.exe"
; single quotes: the doubled "" must reach Inno unchanged (a quote inside a quoted [Icons] parameter)
#define OE(Action) '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\oe.ps1"" ' + Action

[Setup]
AppId={{3F39F673-B907-4921-B28D-6357CA2176B0}
AppName=open enventory
AppVersion={#AppVersion}
AppVerName=open enventory {#AppVersion}
AppPublisher=Felix Rudolphi und Lukas Gooßen
AppPublisherURL=https://sourceforge.net/projects/enventory/
AppCopyright=© Felix Rudolphi und Lukas Gooßen, GNU AGPL v3
DefaultDirName={code:DefaultAppDir}
DefaultGroupName=open enventory
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputBaseFilename=open-enventory-setup-{#AppVersion}
SetupIconFile={#StageDir}\open-enventory.ico
UninstallDisplayIcon={app}\open-enventory.ico
UninstallDisplayName=open enventory
LicenseFile={#StageDir}\licenses\open-enventory-AGPL-3.0.txt
Compression=lzma2/ultra64
SolidCompression=yes
LZMANumBlockThreads=4
WizardStyle=modern
CloseApplications=no
SetupLogging=yes

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
de.TaskDesktop=Verknüpfung auf dem Desktop
de.TaskAutostart=Beim Anmelden an Windows im Hintergrund starten
de.TaskSpzMacro=SPZ-Makro installieren (Spektren aus dem Laborjournal in MestReNova, Topspin, Chemstation usw. bearbeiten; Windows fragt nach Administratorrechten)
de.SpzMacroRun=SPZ-Makro wird installiert ...
de.Start=open enventory starten
de.Stop=open enventory beenden
de.ResetPassword=open enventory Passwort zurücksetzen
de.Backup=open enventory Datensicherung
de.Status=open enventory Status
de.RunNow=open enventory jetzt starten
de.VCRuntime=Microsoft Visual C++ Laufzeit wird installiert ...
de.VCRuntimeAsk=open enventory braucht die aktuelle Microsoft Visual C++ Laufzeit (14.50 oder neuer). Sie wird jetzt installiert; Windows fragt dafür einmal nach Administratorrechten.
de.VCRuntimeFailed=Die Microsoft Visual C++ Laufzeit wurde nicht installiert. open enventory startet ohne sie nicht. Sie können sie später von https://aka.ms/vc14/vc_redist.x64.exe installieren.
de.DeleteData=Sollen auch die Datenbank und die Einstellungen gelöscht werden?%n%n%1%n%nNein = die Daten bleiben erhalten und werden bei einer neuen Installation wieder verwendet. Datensicherungen in "Dokumente\open enventory Datensicherung" bleiben in jedem Fall erhalten.
en.TaskDesktop=Desktop shortcut
en.TaskAutostart=Start in the background when signing in to Windows
en.TaskSpzMacro=Install the SPZ macro (edit spectra from the lab journal in MestReNova, Topspin, Chemstation etc.; Windows asks for administrator rights)
en.SpzMacroRun=Installing the SPZ macro ...
en.Start=Start open enventory
en.Stop=Stop open enventory
en.ResetPassword=open enventory reset password
en.Backup=open enventory backup
en.Status=open enventory status
en.RunNow=Start open enventory now
en.VCRuntime=Installing the Microsoft Visual C++ runtime ...
en.VCRuntimeAsk=open enventory needs the current Microsoft Visual C++ runtime (14.50 or newer). It will be installed now; Windows asks once for administrator rights.
en.VCRuntimeFailed=The Microsoft Visual C++ runtime was not installed. open enventory does not start without it. You can install it later from https://aka.ms/vc14/vc_redist.x64.exe.
en.DeleteData=Also delete the database and settings?%n%n%1%n%nNo = the data are kept and used again by a new installation. Backups in "Documents\open enventory Datensicherung" are kept in any case.

[Tasks]
Name: "desktopicon"; Description: "{cm:TaskDesktop}"; Flags: unchecked
Name: "autostart"; Description: "{cm:TaskAutostart}"; Flags: unchecked
; used on this computer: spectra are edited here too, which needs the macro (its own installer, with .spz association)
Name: "spzmacro"; Description: "{cm:TaskSpzMacro}"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#RedistDir}\vc_redist.x64.exe"; Flags: dontcopy

[Icons]
Name: "{group}\{cm:Start}"; Filename: "{#PS}"; Parameters: "{#OE("start")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"
Name: "{group}\{cm:Stop}"; Filename: "{#PS}"; Parameters: "{#OE("stop")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"
Name: "{group}\{cm:ResetPassword}"; Filename: "{#PS}"; Parameters: "{#OE("reset-password")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"
Name: "{group}\{cm:Backup}"; Filename: "{#PS}"; Parameters: "{#OE("backup")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"
Name: "{group}\{cm:Status}"; Filename: "{#PS}"; Parameters: "{#OE("status")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"
Name: "{group}\{cm:UninstallProgram,open enventory}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\open enventory"; Filename: "{#PS}"; Parameters: "{#OE("start")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{userstartup}\open enventory"; Filename: "{#PS}"; Parameters: "{#OE("start -NoBrowser -Quiet")}"; IconFilename: "{app}\open-enventory.ico"; WorkingDir: "{app}"; Tasks: autostart

[Run]
; shellexec: the macro's installer asks for administrator rights itself (this setup runs without them)
Filename: "{app}\htdocs\macro_installer.exe"; StatusMsg: "{cm:SpzMacroRun}"; Tasks: spzmacro; Flags: shellexec waituntilterminated skipifdoesntexist
Filename: "{#PS}"; Parameters: "{#OE("start")}"; Description: "{cm:RunNow}"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{#PS}"; Parameters: "{#OE("stop -Quiet")}"; Flags: runhidden waituntilterminated; RunOnceId: "StopOE"

[Code]
function IsAsciiPath(const S: String): Boolean;
var
  I: Integer;
begin
  Result := True;
  for I := 1 to Length(S) do
    if (Ord(S[I]) < 32) or (Ord(S[I]) > 126) then
    begin
      Result := False;
      Exit;
    end;
end;

function DefaultAppDir(Param: String): String;
begin
  if IsAsciiPath(ExpandConstant('{localappdata}')) then
    Result := ExpandConstant('{localappdata}\Programs\open-enventory')
  else
    Result := 'C:\open-enventory';
end;

function DataDir(): String;
begin
  if IsAsciiPath(ExpandConstant('{localappdata}')) then
    Result := ExpandConstant('{localappdata}\open-enventory')
  else
    Result := ExpandConstant('{app}\data');
end;

{ VC++ runtime 14.50+ (Apache Lounge VS18 build) installed? }
function VCRuntimeOk(): Boolean;
var
  Installed, Major, Minor: Cardinal;
begin
  Result := False;
  if RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', Installed) and (Installed = 1) and
     RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Major', Major) and
     RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Minor', Minor) then
    Result := (Major > 14) or ((Major = 14) and (Minor >= 50));
end;

{ stop a running open enventory before files are replaced (update) }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\oe.ps1')) then
    Exec(ExpandConstant('{#PS}'), '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\oe.ps1') + '" stop -Quiet',
      '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if (CurStep = ssPostInstall) and not VCRuntimeOk() then
  begin
    if not WizardSilent() then
      MsgBox(CustomMessage('VCRuntimeAsk'), mbInformation, MB_OK);
    WizardForm.StatusLabel.Caption := CustomMessage('VCRuntime');
    ExtractTemporaryFile('vc_redist.x64.exe');
    if not ShellExec('runas', ExpandConstant('{tmp}\vc_redist.x64.exe'), '/install /quiet /norestart', '', SW_SHOW, ewWaitUntilTerminated, Code)
       or not VCRuntimeOk() then
      MsgBox(CustomMessage('VCRuntimeFailed'), mbError, MB_OK);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Dir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    Dir := DataDir();
    if DirExists(Dir) and not UninstallSilent() then
      if MsgBox(FmtMessage(CustomMessage('DeleteData'), [Dir]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(Dir, True, True, True);
  end;
end;
