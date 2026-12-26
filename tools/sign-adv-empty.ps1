# Signs the ADV application-verification "empty APK" with the StarBox release key.
#
# ADV 应用验证要求：用与正式 StarBox.apk 相同的签名密钥，给平台提供的“空包”签名后上传，
# 再关联包名 com.fuyoo.starbox。vivo 官方说明使用 jarsigner（v1 JAR 签名），本脚本按该方式
# 签名并用 keytool 校验签名证书 SHA-256 必须与星盒发布证书一致。只做本地签名与校验，不上传任何内容。
#
# 用法： powershell -ExecutionPolicy Bypass -File tools\sign-adv-empty.ps1 -InputApk "D:\下载\vivo_unsign.apk"
param(
    [Parameter(Mandatory = $true)][string]$InputApk,
    [string]$OutApk
)
$ErrorActionPreference = 'Stop'

$PROJ = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$candJdk = @($env:SC_JDK, $env:JAVA_HOME, 'D:\AndroidDev\jdk17\jdk-17.0.21.1+2') | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\jarsigner.exe')) }
$JDK = ($candJdk | Select-Object -First 1)
if (-not $JDK) { throw 'JDK 17 not found.' }

$KS = if ($env:SC_KEYSTORE) { $env:SC_KEYSTORE } else { 'D:\AndroidDev\starbox17-release.keystore' }
if (-not (Test-Path $KS)) { throw "StarBox release keystore not found: $KS" }
if (-not (Test-Path -LiteralPath $InputApk)) { throw "Empty APK not found: $InputApk" }
if (-not $OutApk) {
    $outDir = Join-Path $PROJ 'android\out'
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    $OutApk = Join-Path $outDir 'adv-empty-signed.apk'
}

$env:JAVA_HOME = $JDK

# 与 android\build.ps1 相同的密钥、别名、口令；jarsigner 生成 v1 JAR 签名（vivo 空包校验所要求的方式）。
& "$JDK\bin\jarsigner.exe" -keystore $KS -storepass 'android' -keypass 'android' -signedjar $OutApk $InputApk starbox
if ($LASTEXITCODE -ne 0) { throw 'jarsigner sign failed' }

$jarsignerVerify = & "$JDK\bin\jarsigner.exe" -verify $OutApk 2>&1
if ($LASTEXITCODE -ne 0) { throw "jarsigner verify failed: $($jarsignerVerify -join ' ')" }

$certOut = (& "$JDK\bin\keytool.exe" -printcert -jarfile $OutApk 2>&1) -join "`n"
$expected = '1f51e23334e23ae673f2ecb5ee51b0d53827882be4f677c69b341940c5910f8b'
$m = [regex]::Match($certOut, 'SHA256:\s*([0-9A-F:]{95})')
if (-not $m.Success) { throw 'Could not read certificate SHA-256.' }
$actual = ($m.Groups[1].Value -replace ':', '').ToLowerInvariant()
if ($actual -ne $expected) { throw "Signed empty APK certificate mismatch: $actual (expected $expected)" }
Write-Host "OK: $OutApk  (cert SHA-256 matches StarBox.apk)"
Write-Host 'Now upload this file in vivo 开放平台 → 管理中心 → 应用验证 → 新增验证, and bind package name com.fuyoo.starbox.'