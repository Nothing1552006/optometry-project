Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$env:UV_CACHE_DIR = Join-Path $Root ".uv-cache"
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Root ".uv-python"
$env:UV_LINK_MODE = "copy"
$env:PYTHONPATH = (Join-Path $Root "python") + ";" + $env:PYTHONPATH
$OutDir = Join-Path $Root "data\real-stimulus-test"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$Config = Join-Path $OutDir "diagnostic-real.json"
$Result = Join-Path $OutDir "diagnostic-real-result.json"

uv run --python 3.11 python -m gabor_app.cli default-config diagnostic $Config

Write-Host "A PsychoPy stimulus window will open. Arrow keys respond; Escape aborts." -ForegroundColor Yellow
uv run --python 3.11 python -m gabor_app.cli run-session $Config $Result

Write-Host "Real stimulus result written to $Result" -ForegroundColor Green
