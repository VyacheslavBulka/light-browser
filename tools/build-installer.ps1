# Собирает Windows-установщик LightBrowser-Setup.exe (Inno Setup).
#
# Требуется:
#   - light-browser.exe + WebView2Loader.dll (release)
#   - Inno Setup 6 (winget install JRSoftware.InnoSetup)
#
# Пример:
#   .\tools\build-installer.ps1
#   .\tools\build-installer.ps1 -SkipBuild
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [string]$TargetDir = '',
    [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Find-ISCC {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "${env:ProgramFiles}\Inno Setup 6\ISCC.exe",
        "${env:LOCALAPPDATA}\Programs\Inno Setup 6\ISCC.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { return $c }
    }
    $cmd = Get-Command iscc -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

if (-not $TargetDir) {
    if ($env:CARGO_TARGET_DIR) {
        $TargetDir = Join-Path $env:CARGO_TARGET_DIR 'release'
    } elseif (Test-Path (Join-Path $root 'light-browser.exe')) {
        $TargetDir = $root
    } else {
        $TargetDir = Join-Path $root 'target\release'
    }
}

$exe = Join-Path $TargetDir 'light-browser.exe'
if (-not (Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath (Join-Path $root 'light-browser.exe'))) {
    $TargetDir = $root
    $exe = Join-Path $root 'light-browser.exe'
}

if (-not $SkipBuild -and -not (Test-Path -LiteralPath $exe)) {
    Write-Host 'Release exe не найден — сначала соберите: cargo build --release'
    throw "Нет $exe"
}

# Подтянуть WebView2Loader из артефактов сборки
$loader = Join-Path $TargetDir 'WebView2Loader.dll'
if (-not (Test-Path -LiteralPath $loader)) {
    $loaderRoot = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'target' }
    $found = Get-ChildItem -Path $loaderRoot -Recurse -Filter 'WebView2Loader.dll' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } |
        Select-Object -First 1
    if ($found) { $loader = $found.FullName }
}
if (-not (Test-Path -LiteralPath $loader) -and (Test-Path -LiteralPath (Join-Path $root 'WebView2Loader.dll'))) {
    $loader = Join-Path $root 'WebView2Loader.dll'
}
if (-not (Test-Path -LiteralPath $exe)) { throw "Нет light-browser.exe ($TargetDir)" }
if (-not (Test-Path -LiteralPath $loader)) { throw "Нет WebView2Loader.dll — положите рядом с exe" }

# Версия из Cargo.toml, если не задали
if (-not $Version) {
    $toml = Get-Content (Join-Path $root 'Cargo.toml') -Raw
    if ($toml -match 'version\s*=\s*"([^"]+)"') { $Version = $Matches[1] } else { $Version = '0.6.0' }
}

$stage = Join-Path $root 'dist\LightBrowser-Setup'
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item -LiteralPath $exe -Destination (Join-Path $stage 'light-browser.exe') -Force
Copy-Item -LiteralPath $loader -Destination (Join-Path $stage 'WebView2Loader.dll') -Force

# Двойной клик без PowerShell-политики
@'
@echo off
chcp 65001 >nul
title Light Browser — установка
cd /d "%~dp0"
echo Устанавливаю Light Browser...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0LightBrowser-Setup.ps1" -ExePath "%~dp0light-browser.exe" -LoaderPath "%~dp0WebView2Loader.dll"
if errorlevel 1 (
  echo.
  echo Не удалось установить. Запустите от имени пользователя или см. README.txt
  pause
)
'@ | Set-Content -LiteralPath (Join-Path $stage 'Установить Light Browser.cmd') -Encoding OEM

Copy-Item -LiteralPath (Join-Path $root 'packaging\windows\LightBrowser-Setup.ps1') `
    -Destination (Join-Path $stage 'LightBrowser-Setup.ps1') -Force

@'
Light Browser для Windows
=========================

Быстрая установка:
  1) Дважды щёлкните «Установить Light Browser.cmd»
  2) Или запустите LightBrowser-Setup.exe (если есть)

Куда ставится:  %LOCALAPPDATA%\Programs\Light Browser\
Нужен:          WebView2 Runtime (есть в Windows 10/11)

Удаление: Параметры Windows → Приложения → Light Browser
  или ярлык в меню «Пуск» → Удалить Light Browser
'@ | Set-Content -LiteralPath (Join-Path $stage 'README.txt') -Encoding UTF8

$iscc = Find-ISCC
if (-not $iscc) {
    Write-Warning 'Inno Setup не найден. Папка dist\LightBrowser-Setup готова (CMD-установщик).'
    Write-Warning 'Установите: winget install JRSoftware.InnoSetup'
    Get-ChildItem $stage | Format-Table Name, Length
    exit 0
}

$iss = Join-Path $root 'packaging\windows\light-browser.iss'
$outDir = Join-Path $root 'dist'
# Подставляем версию в iss через define
$defines = @(
    "/DMyAppVersion=$Version",
    "/DSourceDir=$stage",
    "/DOutputDir=$outDir",
    "/DOutputBase=LightBrowser-Setup"
)

Write-Host "ISCC: $iscc"
Write-Host "Версия: $Version"
& $iscc @defines $iss
if ($LASTEXITCODE -ne 0) { throw "ISCC завершился с кодом $LASTEXITCODE" }

$setup = Join-Path $outDir 'LightBrowser-Setup.exe'
if (-not (Test-Path -LiteralPath $setup)) { throw "Не создан $setup" }

# SHA256 рядом
$hash = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLower()
"$((Get-Item $setup).Name)  $hash" | Set-Content -LiteralPath (Join-Path $outDir 'SHA256SUMS-setup.txt') -Encoding ASCII

Write-Host ""
Write-Host "Готово:"
Write-Host "  $setup"
Write-Host "  SHA256: $hash"
Write-Host "  Также: $stage (портативный пакет + CMD)"
Get-Item $setup | Format-List FullName, Length, LastWriteTime
