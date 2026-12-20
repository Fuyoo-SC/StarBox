# Builds the native SC-MFD Android APK using only the Android SDK command line tools + JDK 17.
# Usage:  powershell -ExecutionPolicy Bypass -File D:\StarCitizen\Deck\android\build.ps1
$ErrorActionPreference = 'Stop'

$JDK = 'D:\AndroidDev\jdk17\jdk-17.0.21.1+2'
$SDK = 'D:\AndroidDev\sdk'
$BT = Join-Path $SDK 'build-tools-34'
$ANDROID_JAR = Join-Path $SDK 'android-34\android.jar'
$PROJ = Split-Path -Parent $MyInvocation.MyCommand.Path
$BUILD = Join-Path $PROJ 'build'
$OUT = Join-Path $PROJ 'out'
$KS = 'D:\AndroidDev\scmfd-release.keystore'

if (-not (Test-Path $ANDROID_JAR)) { throw "android.jar not found: $ANDROID_JAR" }
if (-not (Test-Path "$JDK\bin\javac.exe")) { throw "JDK not found: $JDK" }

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
# javac writes deprecation notes to stderr; with $ErrorActionPreference = 'Stop' PowerShell turns
# them into a terminating error even though javac exits 0 — so collect the output and only fail on
# a non-zero exit code.
$ErrorActionPreference = 'Continue'
$javacOut = & "$JDK\bin\javac.exe" -encoding UTF-8 -source 8 -target 8 -nowarn -Xlint:none -bootclasspath "$ANDROID_JAR;$LAMBDA_STUBS" -classpath $ANDROID_JAR -d "$BUILD\classes" @srcs 2>&1
$ErrorActionPreference = 'Stop'
if ($LASTEXITCODE -ne 0) { $javacOut | ForEach-Object { Write-Host $_ }; throw 'javac failed' }

Write-Host '[4/7] d8 (dex)'
New-Item -ItemType Directory -Force -Path "$BUILD\dex" | Out-Null
$classes = @(Get-ChildItem "$BUILD\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName })
& "$BT\d8.bat" --release --min-api 24 --lib $ANDROID_JAR --output "$BUILD\dex" @classes
if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$BUILD\dex\classes.dex")) { throw 'd8 failed' }

Write-Host '[5/7] package classes.dex into APK'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$BUILD\base.apk", 'Update')
try {
    $entry = $zip.GetEntry('classes.dex')
    if ($entry) { $entry.Delete() }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$BUILD\dex\classes.dex", 'classes.dex', 'Optimal') | Out-Null
} finally { $zip.Dispose() }

Write-Host '[6/7] zipalign'
& "$BT\zipalign.exe" -f -p 4 "$BUILD\base.apk" "$BUILD\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

Write-Host '[7/7] sign'
if (-not (Test-Path $KS)) {
    & "$JDK\bin\keytool.exe" -genkeypair -v -keystore $KS -alias scmfd -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname 'CN=SC-MFD,O=StarCitizen Deck,C=CN'
    if ($LASTEXITCODE -ne 0) { throw 'keytool failed' }
}
& "$BT\apksigner.bat" sign --ks $KS --ks-key-alias scmfd --ks-pass pass:android --key-pass pass:android --out "$OUT\StarBox.apk" "$BUILD\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw 'apksigner sign failed' }
& "$BT\apksigner.bat" verify --verbose --print-certs "$OUT\StarBox.apk" | Select-Object -First 8

# The installable APK lives in the project root (StarBox\StarBox.apk) so it is one click away;
# the bridge serves that same file, so no restart is needed after a rebuild.
$ROOT_APK = Join-Path (Split-Path -Parent $PROJ) 'StarBox.apk'
Copy-Item "$OUT\StarBox.apk" $ROOT_APK -Force

Get-Item $ROOT_APK | Select-Object FullName, @{n = 'KB'; e = { [math]::Round($_.Length / 1KB, 1) } }, LastWriteTime