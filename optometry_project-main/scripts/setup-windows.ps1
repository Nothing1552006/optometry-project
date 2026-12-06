Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

# Keep uv's cache and managed Python installs project-local. This avoids broken
# or permission-restricted global uv state under %APPDATA%/%LOCALAPPDATA% and
# makes desktop-to-Lenovo setup more predictable.
$env:UV_CACHE_DIR = Join-Path $Root ".uv-cache"
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Root ".uv-python"
$env:UV_LINK_MODE = "copy"

Write-Host "== Gabor Therapy App setup ==" -ForegroundColor Cyan
Write-Host "Project: $Root"

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  throw "uv is not installed or not on PATH. Install uv on this Windows machine, then rerun this script."
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is not installed or not on PATH. Install Node 22 LTS/current, then rerun this script."
}

Write-Host "Syncing Python env with uv..." -ForegroundColor Cyan
uv sync --extra dev --python 3.11

Write-Host "Installing Node/Electron dependencies..." -ForegroundColor Cyan
if (Test-Path "package-lock.json") {
  npm ci
} else {
  npm install
}

Write-Host "Initializing local database..." -ForegroundColor Cyan
uv run --python 3.11 python -m gabor_app.cli init-db

Write-Host "Setup complete. Run scripts\\run-dev.ps1 next." -ForegroundColor Green
