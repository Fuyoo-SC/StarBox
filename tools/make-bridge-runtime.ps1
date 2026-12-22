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
  $out = Join-Path $root 'desktop\StarBoxBridge\runtime.zip'
  if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
  [IO.Compression.ZipFile]::CreateFromDirectory($core, $out, [IO.Compression.CompressionLevel]::Optimal, $false)
  "runtime.zip: {0:N0} bytes ({1:N1} MB)" -f (Get-Item -LiteralPath $out).Length, ((Get-Item -LiteralPath $out).Length / 1MB)
}
finally { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
