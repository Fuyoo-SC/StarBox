# StarBox Android build with v58 offline voice modules (Phase 1 rebase on Alpha 83).
# Modified copy of the official android/build.ps1:
#   - adds android/third_party/asr/*.jar (sherpa-onnx + kotlin-stdlib) to javac classpath and d8 inputs
#   - copies android/assets (manifest-test-public.pem + asr models) into the APK; RepackApk rewrites
#     all assets as STORED with forward-slash names (sherpa JNI reads them via AAsset_getBuffer)
#   - appends android/third_party/asr/jniLibs/<abi>/*.so as STORED lib/<abi>/*.so entries
#   - signs with the starbox release keystore (v1+v2+v3, v4 off, min-sdk 24) instead of a test identity
# Usage (with javac.exe on PATH, e.g. SC_JDK set and %SC_JDK%\bin prepended to PATH):
#   powershell -ExecutionPolicy Bypass -File android\build-voice.ps1 -WorkDir D:\sb83\work `
#       -Keystore <path-to-starbox17-release.keystore>
# Pure ASCII file. Requires Android platform 34, build-tools 36 or 34.0.0, JDK 17 or 21.
param(
    [string]$WorkDir,
    [switch]$CompileOnly,
    [switch]$UnsignedOnly,
    [switch]$AllowMissingLocations,
    [string]$Keystore = $env:SC_KEYSTORE,
    [string]$KeyAlias = 'starbox',
    [string]$StorePass = 'android',
    [string]$KeyPass = 'android'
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
if (!$SDK) { throw 'Set ANDROID_HOME to a SDK with platforms;android-34 and build-tools;36.0.0 or 34.0.0' }
if (!$CompileOnly -and !$UnsignedOnly -and !$Keystore) { throw 'Missing -Keystore (or set SC_KEYSTORE)' }
if (!$CompileOnly -and !$UnsignedOnly -and !(Test-Path -LiteralPath $Keystore)) { throw "Keystore not found: $Keystore" }
$BUILD = Join-Path $WorkDir ("build\"+[guid]::NewGuid().ToString("N"))
$OUT = Join-Path $WorkDir 'out'
New-Item -ItemType Directory -Force -Path "$BUILD\gen","$BUILD\assets","$BUILD\classes","$BUILD\dex","$BUILD\tools",$OUT | Out-Null
$utf8 = [System.Text.UTF8Encoding]::new($false)
$manifest = [IO.File]::ReadAllText("$PROJ\AndroidManifest.xml")
$meta = [IO.File]::ReadAllText("$PROJ\java\com\scmfd\app\BuildInfo.java")
$code = [int]([regex]::Match($manifest,'versionCode="(\d+)"').Groups[1].Value)
$version = [regex]::Match($manifest,'versionName="([^"]+)"').Groups[1].Value
if ($code -le 0 -or !$meta.Contains($version)) { throw 'Android version mismatch' }
if ($version -match '(\d{4}_\d+)$') {
    $detail = $Matches[1]
    if (!$meta.Contains(('BUILD_DETAIL = "'+$detail+'"'))) { throw 'Android detail version mismatch' }
}
[IO.File]::WriteAllText("$BUILD\AndroidManifest.xml",$manifest,$utf8)
[IO.File]::WriteAllText("$BUILD\gen\BuildInfo.java",$meta,$utf8)
# Voice assets: official pinned test key + generated locations.json + v58 assets/asr models.
$TestPublicKey = Join-Path $PROJ 'assets\manifest-test-public.pem'
if (!(Test-Path -LiteralPath $TestPublicKey)) { throw 'Missing pinned manifest test public key' }
Copy-Item -LiteralPath $TestPublicKey -Destination "$BUILD\assets\manifest-test-public.pem" -Force
$ASR_ASSETS = Join-Path $PROJ 'assets\asr'
if (!(Test-Path -LiteralPath (Join-Path $ASR_ASSETS 'zipformer14m\tokens.txt')) -or
    !(Test-Path -LiteralPath (Join-Path $ASR_ASSETS 'kws\keywords.txt')) -or
    !(Test-Path -LiteralPath (Join-Path $ASR_ASSETS 'smallctc\tokens.txt')) -or
    !(Test-Path -LiteralPath (Join-Path $ASR_ASSETS 'speaker'))) { throw 'Missing android/assets/asr models' }
Copy-Item -LiteralPath $ASR_ASSETS -Destination "$BUILD\assets\asr" -Recurse -Force
$locations = Join-Path (Split-Path -Parent $PROJ) 'app\public\locations.json'
if (Test-Path -LiteralPath $locations) { Copy-Item -LiteralPath $locations -Destination "$BUILD\assets\locations.json" -Force }
elseif (!$CompileOnly -and !$AllowMissingLocations) { throw 'Missing shared app/public/locations.json' }
# Third-party voice jars + native libs.
$ASR_DIR = Join-Path $PROJ 'third_party\asr'
$ASR_JARS = @(Get-ChildItem -LiteralPath $ASR_DIR -Filter '*.jar' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -ExpandProperty FullName)
if ($ASR_JARS.Count -eq 0) { throw 'Missing android/third_party/asr/*.jar' }
$JNI_DIR = Join-Path $ASR_DIR 'jniLibs'
foreach ($abi in @('arm64-v8a','armeabi-v7a')) {
    foreach ($so in @('libonnxruntime.so','libsherpa-onnx-jni.so')) {
        if (!(Test-Path -LiteralPath (Join-Path $JNI_DIR "$abi\$so"))) { throw "Missing third_party/asr/jniLibs/$abi/$so" }
    }
}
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
# 17.0.6 #17b: zxing core for QR pairing (prebuilt jar, dexed into the APK together with classes.jar)
$ZXING = Join-Path $PROJ 'libs\core-3.5.3.jar'
if (!(Test-Path -LiteralPath $ZXING)) { throw 'Missing android/libs/core-3.5.3.jar' }
$JAVAC_CP = (@($JAR, $ZXING) + $ASR_JARS) -join ';'
Invoke-AndroidBuildTool "$JDK\bin\javac.exe" (@('-J-Duser.language=en','-encoding','UTF-8','-source','8','-target','8','-nowarn','-Xlint:none','-bootclasspath',"$JAR;$BT\core-lambda-stubs.jar",'-classpath',$JAVAC_CP,'-d',"$BUILD\classes")+$srcs)
if ($CompileOnly) { Write-Output "Javac OK $BUILD"; return }
Invoke-AndroidBuildTool "$JDK\bin\jar.exe" @('cf',"$BUILD\classes.jar",'-C',"$BUILD\classes",'.')
$D8_IN = @("$BUILD\classes.jar", $ZXING) + $ASR_JARS
Invoke-AndroidBuildTool "$JDK\bin\java.exe" (@('-Xmx1024m','-cp',"$BT\lib\d8.jar",'com.android.tools.r8.D8','--release','--min-api','24','--lib',$JAR,'--output',"$BUILD\dex")+$D8_IN)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$BUILD\base.apk", 'Update')
try {
    foreach ($file in Get-ChildItem -LiteralPath "$BUILD\dex" -Filter 'classes*.dex') {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,$file.Name,'Optimal') | Out-Null
    }
} finally { $zip.Dispose() }
# RepackApk rewrites assets/ and lib/ as STORED with forward-slash names (avoids Windows aapt2 backslash bug).
Invoke-AndroidBuildTool "$JDK\bin\javac.exe" @('-J-Duser.language=en','-encoding','UTF-8','-d',"$BUILD\tools","$PROJ\tools\RepackApk.java")
$PACKED = "$BUILD\packed.apk"
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-Xmx1024m','-cp',"$BUILD\tools",'RepackApk',"$BUILD\base.apk",$PACKED,"$BUILD\assets",$JNI_DIR)
if (!(Test-Path -LiteralPath $PACKED)) { throw 'RepackApk did not produce packed.apk' }
Push-Location -LiteralPath $BUILD
try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-f','-p','4',"packed.apk","aligned.apk") } finally { Pop-Location }
if ($UnsignedOnly) {
    Push-Location -LiteralPath $BUILD
    try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-c','-p','4',"aligned.apk") } finally { Pop-Location }
    $unsigned = "$OUT\StarBox-unsigned.apk"
    Copy-Item -LiteralPath "$BUILD\aligned.apk" -Destination $unsigned -Force
    Write-Output "unsigned $version ($code) $unsigned"
    Get-FileHash -LiteralPath $unsigned -Algorithm SHA256
    return
}
# Release signing with the starbox keystore: same signer keeps the v58 upgrade path.
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-jar',"$BT\lib\apksigner.jar",'sign','--ks',$Keystore,'--ks-key-alias',$KeyAlias,'--ks-pass',("pass:"+$StorePass),'--key-pass',("pass:"+$KeyPass),'--v1-signing-enabled','true','--v2-signing-enabled','true','--v3-signing-enabled','true','--v4-signing-enabled','false','--min-sdk-version','24','--out',"$BUILD\StarBox.apk","$BUILD\aligned.apk")
Invoke-AndroidBuildTool "$JDK\bin\java.exe" @('-jar',"$BT\lib\apksigner.jar",'verify','--verbose','--print-certs',"$BUILD\StarBox.apk")
Push-Location -LiteralPath $BUILD
try { Invoke-AndroidBuildTool "$BT\zipalign.exe" @('-c','-p','4',"StarBox.apk") } finally { Pop-Location }
Copy-Item -LiteralPath "$BUILD\StarBox.apk" -Destination "$OUT\StarBox.apk" -Force
Copy-Item -LiteralPath "$BUILD\StarBox.apk" -Destination "$OUT\StarBox-$version.apk" -Force
Write-Output "signed $version ($code) $OUT\StarBox.apk"
Get-Item -LiteralPath "$OUT\StarBox.apk" | Select-Object FullName, @{n='MB';e={[math]::Round($_.Length/1MB,2)}}
Get-FileHash -LiteralPath "$OUT\StarBox.apk" -Algorithm SHA256
