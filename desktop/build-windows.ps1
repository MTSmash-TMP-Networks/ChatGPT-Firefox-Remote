[CmdletBinding()]
param([switch]$SmokeTest)

$ErrorActionPreference = 'Stop'
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric package version.' }
$compiler = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = (Get-Command ISCC.exe -CommandType Application -ErrorAction Stop).Source
}
$package = Join-Path $PSScriptRoot 'out\TMP-API-Bridge-win32-x64'
foreach ($file in 'TMP-API-Bridge.exe', 'resources\app.asar') {
    if (-not (Test-Path -LiteralPath (Join-Path $package $file))) { throw 'Run npm run pack on Windows x64 first.' }
}
$setup = Join-Path $PSScriptRoot "release\TMP-API-Bridge-Setup-$version-win32-x64.exe"
& $compiler "/DBridgeVersion=$version" (Join-Path $PSScriptRoot 'windows.iss')
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $setup)) { throw 'Inno Setup failed.' }
if (-not $SmokeTest) { return }

# The installation test uses a disposable account on the Windows runner.
if (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\de.tmp-networks.api-bridge_is1') {
    throw 'Smoke test requires a user profile without an existing TMP API Bridge installation.'
}
function Invoke-BridgeProcess([string]$File, [string[]]$Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "$File exited with code $($process.ExitCode)" }
}
$root = Join-Path ([IO.Path]::GetTempPath()) ('tmp-bridge-' + [Guid]::NewGuid().ToString('N'))
$install = Join-Path $root 'Application Folder'
$app = Join-Path $install 'TMP-API-Bridge.exe'
$uninstall = Join-Path $install 'unins000.exe'
$silent = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
New-Item -ItemType Directory -Path $root | Out-Null
try {
    Invoke-BridgeProcess $setup ($silent + @('/SP-', ('/DIR="' + $install + '"')))
    if (-not (Test-Path -LiteralPath $uninstall)) { throw 'Uninstaller is missing.' }
    Invoke-BridgeProcess $app @('--bridge-smoke-test', ('--user-data-dir="' + $root + '\Profile"'))
    Write-Host 'Installed TMP API Bridge started, changed mode and exited successfully.'
} finally {
    if (Test-Path -LiteralPath $uninstall) {
        Invoke-BridgeProcess $uninstall $silent
        if (Test-Path -LiteralPath $app) { throw 'Uninstall left the installed application behind.' }
        Write-Host 'Uninstalled TMP API Bridge.'
    }
    Remove-Item -LiteralPath $root -Recurse -Force
}
