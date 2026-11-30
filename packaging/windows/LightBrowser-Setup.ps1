# Установщик Light Browser для Windows (без прав администратора).
#
# Двойной клик: «Установить Light Browser.cmd» в этой же папке
# Или: powershell -ExecutionPolicy Bypass -File .\LightBrowser-Setup.ps1
#
# Параметры:
#   -ExePath .\light-browser.exe
#   -LoaderPath .\WebView2Loader.dll
#   -Silent          — без запуска после установки, меньше текста
#   -NoDesktop       — без ярлыка на рабочем столе
#   -SkipRegister    — только скопировать файлы
[CmdletBinding()]
param(
    [string]$ExePath = '',
    [string]$LoaderPath = '',
    [switch]$Silent,
    [switch]$NoDesktop,
    [switch]$SkipRegister
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\Light Browser'
$targetExe = Join-Path $installDir 'light-browser.exe'
$targetLoader = Join-Path $installDir 'WebView2Loader.dll'
$tmp = $null

function Write-Step($msg) {
    if (-not $Silent) { Write-Host $msg }
}

function Show-Info($msg, $title = 'Light Browser') {
    if ($Silent) { return }
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue | Out-Null
        [System.Windows.Forms.MessageBox]::Show($msg, $title, 'OK', 'Information') | Out-Null
    } catch {
        Write-Host $msg
    }
}

function Show-Error($msg, $title = 'Light Browser') {
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue | Out-Null
        [System.Windows.Forms.MessageBox]::Show($msg, $title, 'OK', 'Error') | Out-Null
    } catch {
        Write-Host $msg
    }
}

function Test-WebView2 {
    $keys = @(
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    )
    foreach ($k in $keys) {
        if (Test-Path $k) {
            $pv = (Get-ItemProperty $k -ErrorAction SilentlyContinue).pv
            if ($pv) { return $true }
        }
    }
    return $false
}

try {
    if (-not $ExePath) {
        $local = Join-Path $here 'light-browser.exe'
        if (Test-Path -LiteralPath $local) {
            $ExePath = $local
        } else {
            $tmp = Join-Path ([IO.Path]::GetTempPath()) ("light-browser-setup-" + [guid]::NewGuid())
            New-Item -ItemType Directory -Path $tmp | Out-Null
            $base = 'https://github.com/VyacheslavBulka/light-browser/releases/latest/download'
            $name = 'LightBrowser-windows-x64.exe'
            Write-Step 'Скачиваю Light Browser…'
            Invoke-WebRequest "$base/$name" -OutFile "$tmp\$name" -UseBasicParsing
            $sums = "$tmp\SHA256SUMS.txt"
            try {
                Invoke-WebRequest "$base/SHA256SUMS.txt" -OutFile $sums -UseBasicParsing
                $line = Get-Content $sums | Where-Object { $_ -match ("\s" + [regex]::Escape($name) + '$') }
                $expected = ("$line" -split '\s+')[0]
                $actual = (Get-FileHash "$tmp\$name" -Algorithm SHA256).Hash.ToLower()
                if (-not $expected -or $expected -ne $actual) {
                    throw 'Контрольная сумма не совпала: файл повреждён или подменён.'
                }
            } catch {
                if ($_.Exception.Message -match 'Контрольная') { throw }
                Write-Step 'SHA256SUMS недоступен — продолжаю без проверки.'
            }
            $ExePath = "$tmp\$name"
        }
    }

    if (-not (Test-Path -LiteralPath $ExePath)) {
        throw "Не найден exe: $ExePath"
    }

    if (-not (Test-WebView2)) {
        $msg = @"
Не найден WebView2 Runtime.

Light Browser использует компонент Microsoft Edge WebView2.
Установите его и повторите установку:

https://go.microsoft.com/fwlink/p/?LinkId=2124703
"@
        Show-Error $msg
        throw 'WebView2 Runtime не установлен'
    }

    # Закрыть запущенный браузер, чтобы файл не был занят
    Get-Process -Name 'light-browser' -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Step "Закрываю процесс $($_.Id)…"
        $_ | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 400

    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    Write-Step "Копирую в $installDir…"
    Copy-Item -LiteralPath $ExePath -Destination $targetExe -Force

    if (-not $LoaderPath) {
        $beside = Join-Path (Split-Path -Parent $ExePath) 'WebView2Loader.dll'
        $hereLoader = Join-Path $here 'WebView2Loader.dll'
        if (Test-Path -LiteralPath $beside) { $LoaderPath = $beside }
        elseif (Test-Path -LiteralPath $hereLoader) { $LoaderPath = $hereLoader }
    }
    if ($LoaderPath -and (Test-Path -LiteralPath $LoaderPath)) {
        Copy-Item -LiteralPath $LoaderPath -Destination $targetLoader -Force
    } else {
        Write-Step 'Предупреждение: WebView2Loader.dll не найден рядом — браузер может не запуститься.'
    }

    if (-not $SkipRegister) {
        Write-Step 'Регистрирую браузер…'
        $p = Start-Process -FilePath $targetExe -ArgumentList '--install' -Wait -PassThru
        if ($null -ne $p.ExitCode -and $p.ExitCode -ne 0) {
            throw "light-browser.exe --install завершился с кодом $($p.ExitCode)"
        }
    }

    if (-not $NoDesktop) {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $lnk = Join-Path $desktop 'Light Browser.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $s = $shell.CreateShortcut($lnk)
        $s.TargetPath = $targetExe
        $s.WorkingDirectory = $installDir
        $s.IconLocation = "$targetExe,0"
        $s.Description = 'Light Browser'
        $s.Save()
    }

    Write-Step "Готово: $targetExe"
    Show-Info "Light Browser установлен.`n`n$targetExe"
    if (-not $Silent) {
        Start-Process $targetExe
    }
}
catch {
    Show-Error "Ошибка установки:`n$($_.Exception.Message)"
    throw
}
finally {
    if ($tmp) {
        Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
}
