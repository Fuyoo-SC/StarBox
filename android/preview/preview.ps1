# Renders the real CockpitView drawing code on the desktop (Java2D shim) so the layout can be checked
# without a phone.  Usage:  & 'D:\StarCitizen\StarBox\android\preview\preview.ps1' [width] [outDir]
param([int]$Width = 2000, [string]$Out = 'D:\StarCitizen\StarBox\android\preview\out')

$ErrorActionPreference = 'Stop'
$JDK = 'D:\AndroidDev\jdk17\jdk-17.0.21.1+2'
$root = 'D:\StarCitizen\StarBox\android'
$pv = Join-Path $root 'preview'
$build = Join-Path $pv 'build'

if (Test-Path $build) { Remove-Item $build -Recurse -Force }
New-Item -ItemType Directory -Force -Path $build | Out-Null

$srcs = @(Get-ChildItem $pv -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$srcs += @(
    "$root\java\com\scmfd\app\CockpitView.java",
    "$root\java\com\scmfd\app\C.java",
    "$root\java\com\scmfd\app\Theme.java",
    "$root\java\com\scmfd\app\Snapshot.java",
    "$root\java\com\scmfd\app\Notif.java",
    "$root\java\com\scmfd\app\Lang.java"
)
$out = & "$JDK\bin\javac.exe" -encoding UTF-8 -nowarn -d $build @srcs 2>&1
if ($LASTEXITCODE -ne 0) { $out | Write-Host; throw 'javac failed' }
& "$JDK\bin\java.exe" -cp $build com.scmfd.app.Preview $Width $Out
Get-ChildItem $Out -Filter *.png | Select-Object Name, @{n = 'KB'; e = { [math]::Round($_.Length / 1KB, 1) } }
