# Native Canvas APK. Requires Android platform 34, build-tools 36 and JDK 17 or 21. Test identity only.
# powershell -ExecutionPolicy Bypass -File android\build.ps1 -WorkDir C:\isolated\android
# No signing material is ever read from the user's ordinary Android profile.
param(
    [string]$WorkDir,
    [switch]$CompileOnly,
    [switch]$UnsignedOnly,
    [switch]$AllowMissingLocations,
    [string]$TestPublicKey,
    [ValidateSet('candidate','old','failure','repair','wrongSigner','wrongPackage')]
    [string]$Fixture = 'candidate'
)
$ErrorActionPreference = 'Stop'
$PROJ = $PSScriptRoot
if (!$WorkDir) { $WorkDir = Join-Path (Split-Path -Parent (Split-Path -Parent $PROJ)) 'work\android' }
$WorkDir = [IO.Path]::GetFullPath($WorkDir)
$JDK = @($env:SC_JDK, $env:JAVA_HOME, (Split-Path -Parent (Split-Path -Parent (Get-Command javac.exe).Source))) |
    Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'bin\javac.exe')) } | Select-Object -First 1
if (!$JDK) { throw 'Set JAVA_HOME to JDK 17 or 21' }
$SDK = $null
foreach ($s in @((Join-Path $WorkDir 'sdk'), $env:SC_SDK, $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk")) {
    if (!$s) { continue }
    $JAR = @("$s\platforms\android-34\android.jar","$s\android-34-ext12\android.jar","$s\android-34\android.jar") |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    $BT = @("$s\build-tools\36.0.0","$s\build-tools\android-16","$s\build-tools\34.0.0","$s\build-tools\android-14","$s\build-tools-34") |
        Where-Object { Test-Path -LiteralPath "$_\aapt2.exe" } | Select-Object -First 1
    if ($JAR -and $BT) { $SDK = $s; break }
}
if (!$SDK) { throw 'Set ANDROID_HOME to a SDK with platforms;android-34 and build-tools;36.0.0' }
if (!$TestPublicKey) { $TestPublicKey = Join-Path $PROJ 'assets\manifest-test-public.pem' }
if (!(Test-Path -LiteralPath $TestPublicKey)) { throw 'Missing pinned manifest test public key' }
$BUILD = Join-Path $WorkDir ("build\"+[guid]::NewGuid().ToString("N"))
$OUT = Join-Path $WorkDir 'out'
if ($Fixture -ne 'candidate') { $OUT = Join-Path $WorkDir ("fixtures\"+$Fixture) }
$KEYDIR = Join-Path $WorkDir 'private-test-signing'
New-Item -ItemType Directory -Force -Path "$BUILD\gen","$BUILD\assets","$BUILD\classes","$BUILD\dex",$OUT,$KEYDIR | Out-Null
$utf8 = [System.Text.UTF8Encoding]::new($false)
$manifest = [IO.File]::ReadAllText("$PROJ\AndroidManifest.xml")
$meta = [IO.File]::ReadAllText("$PROJ\java\com\scmfd\app\BuildInfo.java")
$baseCode = [int]([regex]::Match($manifest,'versionCode="(\d+)"').Groups[1].Value)
$baseVersion = [regex]::Match($manifest,'versionName="([^"]+)"').Groups[1].Value
if ($baseCode -le 0 -or !$meta.Contains($baseVersion)) { throw 'Android version mismatch' }
$adjust = @{candidate=0;old=-1;failure=1;repair=2;wrongSigner=1;wrongPackage=1}[$Fixture]
$code = $baseCode + $adjust
$version = $baseVersion -replace '_\d+$', ('_'+([int]($baseVersion.Split('_')[-1])+$adjust))
if ($Fixture -eq 'wrongPackage') { $manifest = $manifest.Replace('package="com.fuyoo.starbox"','package="com.fuyoo.starbox.invalid"').Replace('android:name=".MainActivity"','android:name="com.fuyoo.starbox.MainActivity"') }
if ($Fixture -eq 'failure') {
    # Isolated negative fixture. Missing launch component prevents startup without running any code.
    $manifest = $manifest.Replace('android:name=".MainActivity"','android:name=".MissingFixtureActivity"')
}
$manifest = $manifest.Replace(('versionCode="'+$baseCode+'"'),('versionCode="'+$code+'"')).Replace($baseVersion,$version)
$meta = $meta.Replace($baseVersion,$version)
if ($baseVersion -match '(\d{4}_\d+)$') {
    $detail = $Matches[1]
    if (!$meta.Contains(('BUILD_DETAIL = "'+$detail+'"'))) { throw 'Android detail version mismatch' }
    $nextDetail = [regex]::Match($version,'(\d{4}_\d+)$').Groups[1].Value
    $meta = $meta.Replace(('BUILD_DETAIL = "'+$detail+'"'),('BUILD_DETAIL = "'+$nextDetail+'"'))
}
[IO.File]::WriteAllText("$BUILD\AndroidManifest.xml",$manifest,$utf8)
[IO.File]::WriteAllText("$BUILD\gen\BuildInfo.java",$meta,$utf8)
Copy-Item -LiteralPath $TestPublicKey -Destination "$BUILD\assets\manifest-test-public.pem"
$locations = Join-Path (Split-Path -Parent $PROJ) 'app\public\locations.json'
if (Test-Path -LiteralPath $locations) { Copy-Item -LiteralPath $locations -Destination "$BUILD\assets\locations.json" }
elseif (!$CompileOnly -and !$AllowMissingLocations) { throw 'Missing shared app/public/locations.json' }
function Invoke-AndroidBuildTool {
    param([string]$Tool, [string[]]$Arguments)
    $ErrorActionPreference = 'Continue'
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Failed native build tool $Tool ($LASTEXITCODE)" }
}
# Windows aapt2 / zipalign do not accept some non-ASCII absolute paths.
Copy-Item -LiteralPath "$PROJ\res" -Destination "$BUILD\res" -Recurse
Copy-Item -LiteralPath $JAR -Destination "$BUILD\android.jar"
Push-Location -LiteralPath $BUILD
try {
    Invoke-AndroidBuildTool "$BT\aapt2.exe" @('compile','--dir','res','-o','res.zip')
    Invoke-AndroidBuildTool "$BT\aapt2.exe" @('link','-o','base.apk','-I','android.jar','--manifest','AndroidManifest.xml','-R','res.zip','-A','assets','--java','gen','--auto-add-overlay')
} finally { Pop-Location }
$srcs = @(Get-ChildItem -LiteralPath "$PROJ\java" -Recurse -Filter *.java | Where-Object { $_.Name -ne 'BuildInfo.java' } | Select-Object -ExpandProperty FullName)
$srcs += @(Get-ChildItem -LiteralPath "$BUILD\gen" -Recurse -Filter *.java | Select-Object -ExpandProperty FullName)
# 17.0.6 #17b：扫码连接所需的 zxing core（预编译 jar，随 classes.jar 一起 dex 进 APK）
$ZXING = Join-Path $PROJ 'libs\core-3.5.3.jar'
if (!(Test-Path -LiteralPath $ZXING)) { throw 'Missing android/libs/core-3.5.3.jar' }
Invoke-AndroidBuildTool "$JDK\bin\javac.exe" (@('-J-Duser.language=en','-encoding','UTF-8','-source','8','-target','8','-nowarn','-Xlint:none','-bootclasspath',"$JAR;$BT\core-lambda-stubs.jar",'-classpath',"$JAR;$ZXING",'-d',"$BUILD\classes")+$srcs)
if ($CompileOnly) { Write-Output "Javac OK $BUILD"; return }
Invoke-AndroidBuildTool "$JDK\bin\jar.exe" @('cf',"$BUILD\classes.jar",'-C',"$BUILD\classes",'.')
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-Xmx256m','-cp',"$BT\lib\d8.jar",'com.android.tools.r8.D8','--release','--min-api','24','--lib',$JAR,'--output',"$BUILD\dex","$BUILD\classes.jar",$ZXING)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$BUILD\base.apk", 'Update')
try {
    foreach ($file in Get-ChildItem -LiteralPath "$BUILD\dex" -Filter 'classes*.dex') {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,$file.Name,'Optimal') | Out-Null
    }
} finally { $zip.Dispose() }
Push-Location -LiteralPath $BUILD
try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-f','-p','4',"base.apk","aligned.apk") } finally { Pop-Location }
# Release signing is owned by the signing pipeline. -UnsignedOnly stops after alignment and
# never reads or generates a signing identity; the returned APK is for that pipeline to sign.
if ($UnsignedOnly) {
    Push-Location -LiteralPath $BUILD
    try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-c','-p','4',"aligned.apk") } finally { Pop-Location }
    $unsigned = "$OUT\StarBox-unsigned.apk"
    Copy-Item -LiteralPath "$BUILD\aligned.apk" -Destination $unsigned -Force
    Write-Output "unsigned $version ($code) $unsigned"
    Get-FileHash -LiteralPath $unsigned -Algorithm SHA256
    return
}
$aliasName = if ($Fixture -eq 'wrongSigner') { 'starbox-negative' } else { 'starbox-test' }
$KS = "$KEYDIR\$aliasName.p12"
$passwordFile = "$KEYDIR\$aliasName.local"
if (!(Test-Path -LiteralPath $KS)) {
    $rnd = [byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rnd)
    [IO.File]::WriteAllText($passwordFile,[Convert]::ToBase64String($rnd),$utf8)
    Invoke-AndroidBuildTool "$JDK\bin\keytool.exe" @('-genkeypair','-keystore',$KS,'-storetype','PKCS12','-alias',$aliasName,'-keyalg','RSA','-keysize','3072','-validity','3650','-storepass:file',$passwordFile,'-dname',"CN=$aliasName,O=Local test only")
}
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-jar',"$BT\lib\apksigner.jar",'sign','--ks',$KS,'--ks-key-alias',$aliasName,'--ks-pass',"file:$passwordFile",'--v1-signing-enabled','true','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--min-sdk-version','24','--out',"$BUILD\StarBox.apk","$BUILD\aligned.apk")
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-jar',"$BT\lib\apksigner.jar",'verify','--verbose','--print-certs',"$BUILD\StarBox.apk")
Push-Location -LiteralPath $BUILD
try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-c','-p','4',"StarBox.apk") } finally { Pop-Location }
Copy-Item -LiteralPath "$BUILD\StarBox.apk" -Destination "$OUT\StarBox.apk" -Force
Write-Output "$Fixture $version ($code) $OUT\StarBox.apk"
Get-FileHash -LiteralPath "$OUT\StarBox.apk" -Algorithm SHA256
