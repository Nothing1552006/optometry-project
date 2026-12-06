Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$env:UV_CACHE_DIR = Join-Path $Root ".uv-cache"
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Root ".uv-python"
$env:UV_LINK_MODE = "copy"
$env:PYTHONPATH = (Join-Path $Root "python") + ";" + $env:PYTHONPATH
npm run dev
