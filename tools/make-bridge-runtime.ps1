# Build StarBridge's runtime only after verifying the panel, APK and locked Node binary.
param(
    [string]$Packages = (Join-Path (Split-Path -Parent $PSScriptRoot) 'packages'),
    [string]$Apk = (Join-Path (Split-Path -Parent $PSScriptRoot) 'android\out'),
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) 'desktop\publish')
)
$ErrorActionPreference = 'Stop'
& python -B -X utf8 (Join-Path $PSScriptRoot 'bundle.py') --packages $Packages --apk $Apk --out $Out --only runtime
if ($LASTEXITCODE -ne 0) { throw 'Runtime verification or packaging failed.' }
Get-FileHash -LiteralPath (Join-Path $Out 'runtime.zip') -Algorithm SHA256
