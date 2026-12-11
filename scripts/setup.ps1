param([string]$Python = "python")
$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $ProjectRoot

& $Python -c "import sys; assert sys.version_info >= (3, 10), 'Python 3.10 or newer is required'; assert sys.maxsize > 2**32, 'Use 64-bit Python'"
if ($LASTEXITCODE -ne 0) { throw "Install 64-bit Python 3.12 or 3.13 and rerun setup." }
if (-not (Test-Path -LiteralPath ".venv\Scripts\python.exe")) {
    & $Python -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw "Unable to create the local Python environment." }
}
& ".\.venv\Scripts\python.exe" -m pip install -r requirements-dev.txt
if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }
& ".\.venv\Scripts\python.exe" scripts/download_model.py
if ($LASTEXITCODE -ne 0) { throw "Hand model download failed." }
& npm.cmd install
if ($LASTEXITCODE -ne 0) { throw "Frontend dependency installation failed. Install Node.js 22 LTS or newer." }
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
Write-Host "AirControl is ready. Run .\scripts\start.ps1, then open http://127.0.0.1:8000."
