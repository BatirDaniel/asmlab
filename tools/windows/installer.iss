; Inno Setup script: a per-user installer for the folder built by PyInstaller (run through build.ps1).
#ifndef Version
  #define Version "0.0.0"
#endif

[Setup]
AppId=io.github.asmlab.ide
AppName=AsmLab
AppVersion={#Version}
AppPublisher=AsmLab contributors
DefaultDirName={localappdata}\Programs\AsmLab
DefaultGroupName=AsmLab
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LicenseFile=..\..\LICENSE
OutputDir=..\..\dist
OutputBaseFilename=AsmLab-{#Version}-setup
UninstallDisplayIcon={app}\AsmLab.exe
WizardStyle=modern

[Files]
Source: "..\..\dist\AsmLab\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"

[Icons]
Name: "{group}\AsmLab"; Filename: "{app}\AsmLab.exe"
Name: "{userdesktop}\AsmLab"; Filename: "{app}\AsmLab.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\AsmLab.exe"; Description: "Open AsmLab"; Flags: nowait postinstall skipifsilent
