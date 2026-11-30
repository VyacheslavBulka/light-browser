# Установка Light Browser на Windows одной командой (PowerShell):
#   irm https://raw.githubusercontent.com/VyacheslavBulka/light-browser/release/install.ps1 | iex
#
# Скачивает последний релиз, проверяет SHA256, ставит в
# %LOCALAPPDATA%\Programs\Light Browser (без прав администратора) и запускает браузер.
#
# Бета-версии отключены: LIGHT_BROWSER_BETA и --beta игнорируются.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($env:LIGHT_BROWSER_BETA -and $env:LIGHT_BROWSER_BETA -notin @('0', 'no', 'false')) {
    Write-Host 'Бета-версии Light Browser отключены — ставлю обычный выпуск.'
}

$base = 'https://github.com/VyacheslavBulka/light-browser/releases/latest/download'
$name = 'LightBrowser-windows-x64.exe'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("light-browser-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null

try {
    Write-Host 'Скачиваю Light Browser...'
    function Get-File($url, $out) {
        try { Invoke-WebRequest $url -OutFile $out -UseBasicParsing }
        catch {
            $code = [int]$_.Exception.Response.StatusCode
            if ($code -eq 404) { throw "Файл не найден на GitHub: $url" }
            throw "Не удалось скачать $url — проверьте интернет или прокси. ($($_.Exception.Message))"
        }
    }
    Get-File "$base/$name" "$tmp\$name"
    Get-File "$base/SHA256SUMS.txt" "$tmp\SHA256SUMS.txt"

    $line = Get-Content "$tmp\SHA256SUMS.txt" | Where-Object { $_ -match ("\s" + [regex]::Escape($name) + '$') }
    $expected = ("$line" -split '\s+')[0]
    $actual = (Get-FileHash "$tmp\$name" -Algorithm SHA256).Hash.ToLower()
    if (-not $expected -or $expected -ne $actual) {
        throw 'Контрольная сумма не совпала: файл повреждён или подменён.'
    }

    Write-Host 'Устанавливаю...'
    Start-Process -FilePath "$tmp\$name" -ArgumentList '--install' -Wait
    $exe = Join-Path $env:LOCALAPPDATA 'Programs\Light Browser\light-browser.exe'
    if (-not (Test-Path $exe) -or (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower() -ne $actual) {
        throw 'Не удалось заменить light-browser.exe. Закройте Light Browser и запустите установку ещё раз.'
    }
    Write-Host "Готово: $exe"
    Start-Process $exe
}
finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
