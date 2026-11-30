; Inno Setup — установщик Light Browser для Windows
; Сборка: tools\build-installer.ps1  (нужен ISCC.exe)

#define MyAppName "Light Browser"
#define MyAppVersion "0.7.1"
#define MyAppPublisher "Light Browser"
#define MyAppURL "https://github.com/mylifeitsbest/light-browser"
#define MyAppExeName "light-browser.exe"

#ifndef SourceDir
  #define SourceDir "..\..\dist\LightBrowser-Setup"
#endif

#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif

#ifndef OutputBase
  #define OutputBase "LightBrowser-Setup"
#endif

[Setup]
AppId={{A7C3E2F1-9B4D-4E8A-8F2C-1D6B5A0E9C77}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\Light Browser
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Без прав администратора — в профиль пользователя
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBase}
SetupIconFile=..\..\assets\light-browser.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#MyAppVersion}.0
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription={#MyAppName} Setup
VersionInfoProductName={#MyAppName}
; Русский + английский
ShowLanguageDialog=auto
DisableWelcomePage=no
WizardImageStretch=yes

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "registerbrowser"; Description: "Зарегистрировать как браузер (меню «Пуск», протоколы http/https)"; GroupDescription: "Параметры:"; Flags: checkedonce

[Files]
Source: "{#SourceDir}\light-browser.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
; На случай отсутствия DLL в SourceDir — не роняем сборку, если файла нет
; (ISCC требует файл; pack-скрипт обязан положить DLL)

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Удалить {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
; Регистрация ярлыков/ассоциаций через встроенный --install
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install"; StatusMsg: "Регистрация браузера…"; Tasks: registerbrowser; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyAppExeName}"; Description: "Запустить {#MyAppName}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; Снимаем регистрацию (профиль и закладки не трогаем)
Filename: "{app}\{#MyAppExeName}"; Parameters: "--uninstall"; RunOnceId: "UnregisterLightBrowser"; Flags: runhidden waituntilterminated

[Code]
function InitializeSetup(): Boolean;
begin
  Result := True;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
end;
