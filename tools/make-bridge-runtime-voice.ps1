# Build StarBridge's custom (voice-enabled) runtime.zip for the 17.0.6-Alpha1261231_4 build.
# No official APK signature check: embeds the self-signed StarBox.apk from --apk.
# The official starbox-update.json(.sig) pair is kept only as required placeholder files.
param(
    [string]$Packages = (Join-Path (Split-Path -Parent $PSScriptRoot) 'packages'),
    [string]$Apk = 'D:\sb83\work\out',
    [string]$Out = 'D:\sb83\exe',
    [string]$OfficialRuntimeZip = '',
    [string]$Python = '',
    [string]$DotNet = 'dotnet',
    [switch]$Publish,
    [string]$PublishOut = ''
)
$ErrorActionPreference = 'Stop'
$source = Split-Path -Parent $PSScriptRoot
if (-not $Python) {
    $candidates = @((Join-Path $source 'voice\runtime\python\python.exe'), 'D:\sbtrain\python\python.exe', 'python')
    foreach ($c in $candidates) {
        if ($c -eq 'python') { $Python = 'python'; break }
        if (Test-Path -LiteralPath $c) { $Python = $c; break }
    }
}
if (-not $OfficialRuntimeZip) {
    $defaultZip = Join-Path $env:USERPROFILE 'AppData\Roaming\com.qodercn.app.stable\remote-control\sessions\15edb4d56a28ddf7814f228e3f41087d\a679746afde42112dec79f0d\_work\new_bridge\runtime.zip'
    if (Test-Path -LiteralPath $defaultZip) { $OfficialRuntimeZip = $defaultZip }
}
$bundleArgs = @('-B', '-X', 'utf8', (Join-Path $PSScriptRoot 'bundle_voice.py'), '--packages', $Packages, '--apk', $Apk, '--out', $Out)
if ($OfficialRuntimeZip) { $bundleArgs += @('--official-runtime-zip', $OfficialRuntimeZip) }
& $Python @bundleArgs
if ($LASTEXITCODE -ne 0) { throw 'Custom runtime packaging failed.' }
$zip = Join-Path $Out 'runtime.zip'
Get-FileHash -LiteralPath $zip -Algorithm SHA256
if ($Publish) {
    if (-not $PublishOut) { $PublishOut = Join-Path $Out 'publish' }
    & $DotNet publish (Join-Path $source 'desktop\StarBoxBridge\StarBoxBridge.csproj') -c Release -o $PublishOut -p:NuGetAudit=false --ignore-failed-sources -p:UseSharedCompilation=false
    if ($LASTEXITCODE -ne 0) { throw 'StarBridge publish failed.' }
    Copy-Item -LiteralPath (Join-Path $PublishOut 'StarBridge.exe') -Destination (Join-Path $Out 'StarBridge.exe') -Force
    Get-FileHash -LiteralPath (Join-Path $Out 'StarBridge.exe') -Algorithm SHA256
}
