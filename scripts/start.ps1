$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Test-Path .\.venv\Scripts\python.exe)) {
  throw "Missing .venv. Run .\scripts\install.ps1 first."
}
& .\.venv\Scripts\python.exe -m bridge.run
