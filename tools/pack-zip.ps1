# Assemble a validated portable bundle. The final ZIP gets its own detached signature outside this step.
param(
    [string]$Binaries = (Join-Path (Split-Path -Parent $PSScriptRoot) 'desktop\publish'),
    [string]$Packages = (Join-Path (Split-Path -Parent $PSScriptRoot) 'packages'),
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) 'StarBox.zip')
)
$ErrorActionPreference = 'Stop'
& python -B -X utf8 (Join-Path $PSScriptRoot 'release.py') portable --binaries $Binaries --packages $Packages --out $Out
if ($LASTEXITCODE -ne 0) { throw 'Portable release validation failed.' }
Get-FileHash -LiteralPath $Out -Algorithm SHA256


