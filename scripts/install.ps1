$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
py -m venv .venv
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r bridge\requirements.txt
Write-Host ""
Write-Host "Installed. Start with: .\scripts\start.ps1"
