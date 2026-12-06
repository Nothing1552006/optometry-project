Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$env:UV_CACHE_DIR = Join-Path $Root ".uv-cache"
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Root ".uv-python"
$env:UV_LINK_MODE = "copy"
$env:PYTHONPATH = (Join-Path $Root "python") + ";" + $env:PYTHONPATH
$OutDir = Join-Path $Root "data\smoke"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$Config = Join-Path $OutDir "diagnostic-smoke.json"
$Result = Join-Path $OutDir "diagnostic-smoke-result.json"

uv run --python 3.11 python -m gabor_app.cli default-config diagnostic $Config
uv run --python 3.11 python -m gabor_app.cli run-session $Config $Result --simulate

Write-Host "Smoke-test result written to $Result" -ForegroundColor Green
Get-Content $Result -Raw
