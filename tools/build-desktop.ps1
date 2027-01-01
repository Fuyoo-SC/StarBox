# Build the Windows panel using the verified signed Web tree.
param(
    [string]$DotNet = 'dotnet',
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) 'desktop\publish')
)
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
& python -B -X utf8 (Join-Path $PSScriptRoot 'bundle.py') --out $Out --only web
if ($LASTEXITCODE -ne 0) { throw 'Web verification or packaging failed.' }
& $DotNet publish (Join-Path $source 'desktop\StarBoxDesktop\StarBoxDesktop.csproj') -c Release -o $Out -p:NuGetAudit=false --ignore-failed-sources -p:UseSharedCompilation=false
if ($LASTEXITCODE -ne 0) { throw 'Desktop publish failed.' }
Get-FileHash -LiteralPath (Join-Path $Out 'StarBox.exe') -Algorithm SHA256
