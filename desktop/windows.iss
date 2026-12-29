; Run build-windows.ps1 with the packaged application in out/.
#ifndef BridgeVersion
  #error Missing BridgeVersion
#endif

[Setup]
AppId=de.tmp-networks.api-bridge
AppName=TMP API Bridge
AppVersion={#BridgeVersion}
VersionInfoVersion={#BridgeVersion}.0
AppSupportURL=https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DefaultDirName={localappdata}\Programs\TMP API Bridge
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\TMP-API-Bridge.exe
OutputDir=release
OutputBaseFilename=TMP-API-Bridge-Setup-{#BridgeVersion}-win32-x64
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "out\TMP-API-Bridge-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\TMP API Bridge"; Filename: "{app}\TMP-API-Bridge.exe"
Name: "{userdesktop}\TMP API Bridge"; Filename: "{app}\TMP-API-Bridge.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\TMP-API-Bridge.exe"; Description: "{cm:LaunchProgram,TMP API Bridge}"; Flags: nowait postinstall skipifsilent
