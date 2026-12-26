# Builds desktop/StarBoxBridge/runtime.zip — embedded app + voice runtime for the slim 7-file release zip.
# Usage: pwsh tools/make-bridge-runtime.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ("starbox-runtime-" + [guid]::NewGuid().ToString('N').Substring(0,8))
$core = Join-Path $stage 'core'
New-Item -ItemType Directory -Force -Path $core | Out-Null
try {
  Copy-Item -LiteralPath (Join-Path $root 'app') -Destination (Join-Path $core 'app') -Recurse
  Copy-Item -LiteralPath (Join-Path $root 'proto') -Destination (Join-Path $core 'proto') -Recurse
  Copy-Item -LiteralPath (Join-Path $root 'voice') -Destination (Join-Path $core 'voice') -Recurse
  Copy-Item -LiteralPath (Join-Path $root 'StarBox.apk') -Destination (Join-Path $core 'StarBox.apk')
  # voice-assistant optional module: unpack sherpa_onnx wheel for PC speaker embedding + copy speaker model
  $asstVendor = Join-Path $core 'app\voice-assistant\vendor'
  $asstWheel = Join-Path $root 'tools\wheels\sherpa_onnx-1.10.45-cp312-cp312-win_amd64.whl'
  if ((Test-Path -LiteralPath $asstWheel) -and -not (Test-Path -LiteralPath (Join-Path $asstVendor 'sherpa_onnx\__init__.py'))) {
    New-Item -ItemType Directory -Force -Path $asstVendor | Out-Null
    [IO.Compression.ZipFile]::ExtractToDirectory($asstWheel, $asstVendor)
  }
  $spkName = '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx'
  $spkSrc = Join-Path $root ('android\assets\asr\speaker\' + $spkName)
  $spkDst = Join-Path $core 'voice\models\speaker'
  if ((Test-Path -LiteralPath $spkSrc) -and -not (Test-Path -LiteralPath (Join-Path $spkDst $spkName))) {
    New-Item -ItemType Directory -Force -Path $spkDst | Out-Null
    Copy-Item -LiteralPath $spkSrc -Destination $spkDst -Force
  }
  # runtime leftovers / private state / caches
  $app = Join-Path $core 'app'
  foreach ($f in @('.pairing','.device-token','actions-cache.json','demo-frame.json','bridge.log')) {
    $p = Join-Path $app $f
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
  }
  $voice = Join-Path $core 'voice'
  foreach ($d in @('engine\tts_cache','engine\core\__pycache__','engine\proto\__pycache__','engine\proto\sc\__pycache__')) {
    $p = Join-Path $voice $d
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force }
  }
  foreach ($f in @('config.json','worker.log')) { $p = Join-Path $voice $f; if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force } }
  Get-ChildItem -LiteralPath $core -Recurse -Force -Directory -Filter '__pycache__' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  Get-ChildItem -LiteralPath $core -Recurse -Force -File -Include '*.pyc','*.log' | Remove-Item -Force -ErrorAction SilentlyContinue
  $appCache = Join-Path $app 'cache'
  if (Test-Path -LiteralPath $appCache) { Remove-Item -LiteralPath $appCache -Recurse -Force }
  # 17.0.6 修复：运行时指纹（版本号 + 关键文件内容指纹），桥接 exe 每次更新都据此重新解压，
  # 服务端 /api/status 也回传同一个指纹供桥接与桌面端校验 8787 上的运行时是否匹配。
  $ver = '17.0.6Beta'
  try { $vj = Get-Content -LiteralPath (Join-Path $root 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json; if ($vj.version) { $ver = [string]$vj.version } } catch {}
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $ms = New-Object System.IO.MemoryStream
  foreach ($rel in @('app\server.js','app\squad-room.js','app\squad-udp.js','app\squad-crypto.js','app\squad-cloud.js','app\public\cockpit.js','app\public\index.html','voice\starvoice_worker.py','app\voice-assistant\manager.js','app\voice-assistant\asr_worker.py','app\voice-assistant\speaker_worker.py','app\voice-assistant\llm_client.js','StarBox.apk')) {
    $fp = Join-Path $root $rel
    if (Test-Path -LiteralPath $fp) {
      $bytes = [System.IO.File]::ReadAllBytes($fp)
      $ms.Write($bytes, 0, $bytes.Length)
      $ms.WriteByte(0)
    }
  }
  $fpHash = ([System.BitConverter]::ToString($sha.ComputeHash($ms.ToArray())) -replace '-', '').Substring(0, 12).ToLowerInvariant()
  $ms.Dispose(); $sha.Dispose()
  $stamp = "$ver+$fpHash"
  [System.IO.File]::WriteAllText((Join-Path $core 'runtime.stamp'), $stamp, (New-Object System.Text.UTF8Encoding($false)))
  "runtime.stamp: $stamp"
  $out = Join-Path $root 'desktop\StarBoxBridge\runtime.zip'
  if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
  [IO.Compression.ZipFile]::CreateFromDirectory($core, $out, [IO.Compression.CompressionLevel]::Optimal, $false)
  "runtime.zip: {0:N0} bytes ({1:N1} MB)" -f (Get-Item -LiteralPath $out).Length, ((Get-Item -LiteralPath $out).Length / 1MB)
}
finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
