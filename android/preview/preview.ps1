# Renders the real CockpitView drawing code on the desktop (Java2D shim) so the layout can be checked
# without a phone.  Usage:  powershell -ExecutionPolicy Bypass -File android\preview\preview.ps1 [-Width 2000] [-Out <dir>]
param([int]$Width = 2000, [string]$Out = '')

$ErrorActionPreference = 'Stop'
$pv = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $pv
if (-not $Out) { $Out = Join-Path $pv 'out' }
$build = Join-Path $pv 'build'
$candJdk = @($env:SC_JDK, $env:JAVA_HOME, 'D:\AndroidDev\jdk17\jdk-17.0.21.1+2') | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\javac.exe')) }
$JDK = ($candJdk | Select-Object -First 1)
if (-not $JDK) { throw 'JDK 17 not found. Set JAVA_HOME or SC_JDK.' }

if (Test-Path $build) { Remove-Item $build -Recurse -Force }
New-Item -ItemType Directory -Force -Path $build | Out-Null

$srcs = @(Get-ChildItem $pv -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$srcs += @(
    "$root\java\com\scmfd\app\CockpitView.java",
    "$root\java\com\scmfd\app\C.java",
    "$root\java\com\scmfd\app\Theme.java",
    "$root\java\com\scmfd\app\Snapshot.java",
    "$root\java\com\scmfd\app\Notif.java",
    "$root\java\com\scmfd\app\Lang.java",
    "$root\java\com\scmfd\app\BuildInfo.java"
)
$out = & "$JDK\bin\javac.exe" -encoding UTF-8 -nowarn -d $build @srcs 2>&1
if ($LASTEXITCODE -ne 0) { $out | Write-Host; throw 'javac failed' }
& "$JDK\bin\java.exe" -cp $build com.scmfd.app.Preview $Width $Out
Get-ChildItem $Out -Filter *.png | Select-Object Name, @{n = 'KB'; e = { [math]::Round($_.Length / 1KB, 1) } }
