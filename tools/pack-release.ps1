# Собирает папку дистрибутива dist/LightBrowser-Setup/ из release-артефактов.
#
# Пример:
#   $env:CARGO_TARGET_DIR = "D:\light-browser-target"
#   .\tools\pack-release.ps1
#   .\tools\pack-release.ps1 -TargetDir "D:\light-browser-target\release"
[CmdletBinding()]
param(
    [string]$TargetDir = '',
    [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $TargetDir) {
    if ($env:CARGO_TARGET_DIR) {
        $TargetDir = Join-Path $env:CARGO_TARGET_DIR 'release'
    } else {
        $TargetDir = Join-Path $root 'target\release'
    }
}
if (-not $OutDir) {
    $OutDir = Join-Path $root 'dist\LightBrowser-Setup'
}

$exe = Join-Path $TargetDir 'light-browser.exe'
$loader = Join-Path $TargetDir 'WebView2Loader.dll'
if (-not (Test-Path -LiteralPath $loader)) {
    $found = Get-ChildItem -Path (Join-Path $TargetDir 'build') -Recurse -Filter 'WebView2Loader.dll' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } |
        Select-Object -First 1
    if ($found) { $loader = $found.FullName }
}
if (-not (Test-Path -LiteralPath $exe)) {
    throw "Нет $exe — сначала соберите release."
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Copy-Item -LiteralPath $exe -Destination (Join-Path $OutDir 'light-browser.exe') -Force
if (Test-Path -LiteralPath $loader) {
    Copy-Item -LiteralPath $loader -Destination (Join-Path $OutDir 'WebView2Loader.dll') -Force
    Copy-Item -LiteralPath $loader -Destination (Join-Path $TargetDir 'WebView2Loader.dll') -Force -ErrorAction SilentlyContinue
} else {
    Write-Warning "WebView2Loader.dll не найден ($TargetDir)"
}

$setupSrc = Join-Path $root 'packaging\windows\LightBrowser-Setup.ps1'
Copy-Item -LiteralPath $setupSrc -Destination (Join-Path $OutDir 'LightBrowser-Setup.ps1') -Force

@'
# Light Browser — пакет установки для Windows

Файлы:
  light-browser.exe       — браузер
  WebView2Loader.dll      — загрузчик WebView2 (рядом с exe)
  LightBrowser-Setup.ps1  — установщик

Установка (из этой папки):
  powershell -ExecutionPolicy Bypass -File .\LightBrowser-Setup.ps1 -ExePath .\light-browser.exe -LoaderPath .\WebView2Loader.dll

Тихая установка без запуска:
  powershell -ExecutionPolicy Bypass -File .\LightBrowser-Setup.ps1 -ExePath .\light-browser.exe -LoaderPath .\WebView2Loader.dll -Silent

Куда ставится: %LOCALAPPDATA%\Programs\Light Browser\
Требуется WebView2 Runtime (обычно уже есть в Windows 10/11).
'@ | Set-Content -LiteralPath (Join-Path $OutDir 'README.txt') -Encoding UTF8

Write-Host "Готово: $OutDir"
Get-ChildItem $OutDir | Format-Table Name, Length
