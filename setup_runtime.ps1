# Rebuild Cortex's environment with a project-local CPython and locked packages.
# Supply an existing uv-managed Python 3.13 directory for the first installation.
param([string]$PythonHome, [switch]$Offline)
$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '.local\runtime'
$python = Join-Path $runtime 'python\python.exe'
$uv = Join-Path $runtime 'uv.exe'
$cache = Join-Path $PSScriptRoot '.uv-cache'
if (!(Test-Path -LiteralPath $python)) {
    if (!$PythonHome -or !(Test-Path -LiteralPath (Join-Path $PythonHome 'python313.dll'))) {
        throw 'Provide -PythonHome with the path to a standalone CPython 3.13 installation.'
    }
    $source = Get-Item -LiteralPath $PythonHome
    if ($source.LinkType) { $source = $source.ResolveLinkTarget($true) }
    $dest = Join-Path $runtime 'python'
    if ($dest.StartsWith($source.FullName + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Runtime must be outside the source interpreter.'
    }
    $scripts = Join-Path $source.FullName 'Scripts'
    robocopy.exe $source.FullName $dest /E /XJ /MT:6 /R:1 /W:1 /XD __pycache__ $scripts site-packages /NFL /NDL /NP
    if ($LASTEXITCODE -ge 8) { throw 'Python copy failed.' }
}
if (!(Test-Path -LiteralPath $uv)) {
    Copy-Item -LiteralPath (Get-Command uv.exe).Source -Destination $uv
}
$flags = @('--locked','--no-config','--no-python-downloads','--python',$python,'--cache-dir',$cache)
if ($Offline) { $flags += '--offline' }
Push-Location $PSScriptRoot
$previous = $env:UV_PROJECT_ENVIRONMENT
try {
    $env:UV_PROJECT_ENVIRONMENT = Join-Path $PSScriptRoot '.venv'
    & $uv sync @flags
    if ($LASTEXITCODE) { throw 'Locked environment sync failed.' }
    & .\.venv\Scripts\python.exe -I -c "import sys,pathlib; assert pathlib.Path(sys._base_executable).samefile(sys.argv[1]), 'Wrong interpreter'; print(sys._base_executable)" $python
    if ($LASTEXITCODE) { throw 'Cortex Python verification failed.' }
} finally {
    $env:UV_PROJECT_ENVIRONMENT = $previous
    Pop-Location
}
