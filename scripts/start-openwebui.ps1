$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not $env:BRIDGE_HOST) { $env:BRIDGE_HOST = "0.0.0.0" }
if (-not $env:BRIDGE_TOKEN) {
    Write-Warning "BRIDGE_TOKEN is empty while BRIDGE_HOST=$($env:BRIDGE_HOST). Set a token before exposing the bridge beyond loopback."
} else {
    Write-Host "BRIDGE_TOKEN is enabled."
    Write-Host "Firefox extension: Settings -> Bridge token must contain the same token."
}
& "$PSScriptRoot\start.ps1"
