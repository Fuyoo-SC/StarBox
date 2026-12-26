# Builds the native StarBox Android APK (pure Java + Canvas) using only the Android SDK
# command line tools + JDK 17.  Usage:  powershell -ExecutionPolicy Bypass -File android\build.ps1
#
# Toolchain discovery (first match wins):
#   JDK  : $env:SC_JDK, $env:JAVA_HOME, D:\AndroidDev\jdk17\jdk-17.0.21.1+2
#   SDK  : $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, D:\AndroidDev\sdk, %LOCALAPPDATA%\Android\Sdk
#   Key  : $env:SC_KEYSTORE, D:\AndroidDev\scmfd-release.keystore, android\scmfd-release.keystore
# A missing keystore is generated on the fly with keytool (same throwaway password, local signing only).
$ErrorActionPreference = 'Stop'

$PROJ = Split-Path -Parent $MyInvocation.MyCommand.Path

$candJdk = @($env:SC_JDK, $env:JAVA_HOME, 'D:\AndroidDev\jdk17\jdk-17.0.21.1+2') | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\javac.exe')) }
$JDK = ($candJdk | Select-Object -First 1)
if (-not $JDK) { throw 'JDK 17 not found. Install JDK 17 and set JAVA_HOME (or SC_JDK) to its folder.' }

$candSdk = @($env:SC_SDK, $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, 'D:\AndroidDev\sdk', (Join-Path $env:LOCALAPPDATA 'Android\Sdk')) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
$SDK = $null; $ANDROID_JAR = $null; $BT = $null
foreach ($s in $candSdk) {
    # standard SDK layout (platforms\android-34 + build-tools\34.0.0) or a flattened portable layout
    $jar = @((Join-Path $s 'platforms\android-34\android.jar'), (Join-Path $s 'android-34\android.jar')) | Where-Object { Test-Path $_ } | Select-Object -First 1
    $bt = @((Join-Path $s 'build-tools\34.0.0'), (Join-Path $s 'build-tools-34')) | Where-Object { Test-Path (Join-Path $_ 'aapt2.exe') } | Select-Object -First 1
    if ($jar -and $bt) { $SDK = $s; $ANDROID_JAR = $jar; $BT = $bt; break }
}
if (-not $SDK) { throw 'Android SDK (platform-34 + build-tools 34) not found. Install "platforms;android-34" and "build-tools;34.0.0" via sdkmanager and set ANDROID_HOME (or ANDROID_SDK_ROOT / SC_SDK).' }

$BUILD = Join-Path $PROJ 'build'
$OUT = Join-Path $PROJ 'out'
$ASR_DIR = Join-Path $PROJ 'third_party\asr'
$ASR_JARS = @(Get-ChildItem $ASR_DIR -Filter *.jar -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
$NATIVE_DIR = Join-Path $ASR_DIR 'jniLibs'
$ASSETS_DIR = Join-Path $PROJ 'assets'
$localKs = Join-Path $PROJ 'starbox17-release.keystore'
$KS = if ($env:SC_KEYSTORE) { $env:SC_KEYSTORE } else { 'D:\AndroidDev\starbox17-release.keystore' }

if (Test-Path $BUILD) { Remove-Item $BUILD -Recurse -Force }
New-Item -ItemType Directory -Force -Path $BUILD, $OUT | Out-Null
$env:JAVA_HOME = $JDK
$env:PATH = "$JDK\bin;$BT;$env:PATH"

Write-Host '[1/7] aapt2 compile resources'
& "$BT\aapt2.exe" compile --dir "$PROJ\res" -o "$BUILD\res.zip"
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }

Write-Host '[2/7] aapt2 link'
& "$BT\aapt2.exe" link -o "$BUILD\base.apk" -I $ANDROID_JAR --manifest "$PROJ\AndroidManifest.xml" -R "$BUILD\res.zip" --java "$BUILD\gen" --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }

Write-Host '[3/7] javac'
New-Item -ItemType Directory -Force -Path "$BUILD\classes" | Out-Null
$srcs = @(Get-ChildItem "$PROJ\java" -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$srcs += @(Get-ChildItem "$BUILD\gen" -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$LAMBDA_STUBS = Join-Path $BT 'core-lambda-stubs.jar'
$JAVAC_CP = (@($ANDROID_JAR) + $ASR_JARS) -join ';'
# javac writes deprecation notes to stderr; with $ErrorActionPreference = 'Stop' PowerShell turns
# them into a terminating error even though javac exits 0 - so collect the output and only fail on
# a non-zero exit code.
$ErrorActionPreference = 'Continue'
$javacOut = & "$JDK\bin\javac.exe" -encoding UTF-8 -source 8 -target 8 -nowarn -Xlint:none -bootclasspath "$ANDROID_JAR;$LAMBDA_STUBS" -classpath $JAVAC_CP -d "$BUILD\classes" @srcs 2>&1
$ErrorActionPreference = 'Stop'
if ($LASTEXITCODE -ne 0) { $javacOut | ForEach-Object { Write-Host $_ }; throw 'javac failed' }

Write-Host '[4/7] d8 (dex)'
New-Item -ItemType Directory -Force -Path "$BUILD\dex" | Out-Null
# pack app classes into a jar first: passing every .class file to d8.bat exceeds the Windows command line limit
& "$JDK\bin\jar.exe" cf "$BUILD\app-classes.jar" -C "$BUILD\classes" .
if ($LASTEXITCODE -ne 0) { throw 'jar failed' }
if (-not (Test-Path "$BUILD\app-classes.jar")) { throw "jar not created: $BUILD\app-classes.jar" }
$dexIn = @("$BUILD\app-classes.jar") + $ASR_JARS
& "$BT\d8.bat" --release --min-api 24 --lib $ANDROID_JAR --output "$BUILD\dex" @dexIn
if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$BUILD\dex\classes.dex")) { throw 'd8 failed' }

Write-Host '[5/7] package dex + assets + native libs into APK'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$BUILD\base.apk", 'Update')
try {
    # every classes*.dex produced by d8 (single dex today; multi-dex safe)
    foreach ($dex in Get-ChildItem "$BUILD\dex" -Filter *.dex) {
        $entry = $zip.GetEntry($dex.Name)
        if ($entry) { $entry.Delete() }
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dex.FullName, $dex.Name, 'Optimal') | Out-Null
    }
} finally { $zip.Dispose() }
# Assets + .so are added by RepackApk: model files must be STORED with forward-slash names (AAsset_getBuffer),
# and aapt2 -A on Windows writes backslashes into the local zip header which breaks AssetManager on device.
$toolsOut = Join-Path $BUILD 'tools'
New-Item -ItemType Directory -Force -Path $toolsOut | Out-Null
& "$JDK\bin\javac.exe" -encoding UTF-8 -d $toolsOut "$PROJ\tools\RepackApk.java"
if ($LASTEXITCODE -ne 0) { throw 'javac RepackApk failed' }
$PACKED = "$BUILD\packed.apk"
& "$JDK\bin\java.exe" -cp $toolsOut RepackApk "$BUILD\base.apk" $PACKED "$ASSETS_DIR" "$NATIVE_DIR"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $PACKED)) { throw 'RepackApk failed' }

Write-Host '[6/7] zipalign'
& "$BT\zipalign.exe" -f -p 4 $PACKED "$BUILD\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

Write-Host '[7/7] sign'
# Release key: the original scmfd-release.keystore certificate - keeping the same signer is what
# lets in-app / browser updates install over the existing app and keep all saved data. Explicit
# v1 + v2 + v3 signatures keep older and newer Android installers happy.
$KS_PASS = 'android'
if (-not (Test-Path $KS)) {
    & "$JDK\bin\keytool.exe" -genkeypair -v -keystore $KS -alias starbox -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname 'CN=FUYOO StarBox,O=StarBox,C=CN'
    if ($LASTEXITCODE -ne 0) { throw 'keytool failed' }
}
& "$BT\apksigner.bat" sign --ks $KS --ks-key-alias starbox --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --min-sdk-version 24 --out "$OUT\StarBox.apk" "$BUILD\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'apksigner sign failed' }
& "$BT\apksigner.bat" verify --verbose --print-certs "$OUT\StarBox.apk" | Select-Object -First 8

# The installable APK lives in the project root (StarBox\StarBox.apk) so it is one click away;
# the bridge serves that same file, so no restart is needed after a rebuild.
$ROOT_APK = Join-Path (Split-Path -Parent $PROJ) 'StarBox.apk'
Copy-Item "$OUT\StarBox.apk" $ROOT_APK -Force

Get-Item $ROOT_APK | Select-Object FullName, @{n = 'KB'; e = { [math]::Round($_.Length / 1KB, 1) } }, LastWriteTime