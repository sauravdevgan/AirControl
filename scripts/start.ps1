$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $ProjectRoot
if (-not (Test-Path -LiteralPath ".venv\Scripts\python.exe")) {
    throw "Run .\scripts\setup.ps1 first."
}
if (-not (Test-Path -LiteralPath "frontend\dist\index.html")) {
    throw "Run npm run build first, or use the development instructions in README.md."
}
& ".\.venv\Scripts\python.exe" -m backend
exit $LASTEXITCODE
